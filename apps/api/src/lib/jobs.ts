import { type fromPrisma, PgBoss, type QueuePolicy, type SendOptions } from "pg-boss"
import type { z } from "zod"
import { env } from "../env"

/**
 * pg-boss inside the API process, on the Postgres the app already uses. Jobs are declared at
 * module load with `defineJob`, and `startJobs` creates their queues and starts one worker each.
 */

/** A Prisma transaction pg-boss can write a job in, through `fromPrisma`. */
export type QueueTransaction = Parameters<typeof fromPrisma>[0]

export interface JobRun {
  /** The pg-boss job id. */
  jobId: string
  attempt: number
  /** True when a throw from this run fails the job for good instead of retrying it. */
  isFinalAttempt: boolean
}

/** How pg-boss retries a job whose run throws. Fixed per queue, so every job shares it. */
interface JobRetryOptions {
  retryLimit: number
  /** Seconds before the first retry. With `retryBackoff`, each later one doubles, with jitter. */
  retryDelay: number
  retryBackoff: boolean
  /** Seconds a run may stay active before it is reclaimed and retried. */
  expireInSeconds: number
}

/**
 * Runs when the final attempt throws, before pg-boss fails the job for good. It gets the raw
 * payload, since the throw may come from parsing it, and settles whatever row the job served, so
 * nothing waits on a job that will never run again.
 */
type FinalFailureHook = (data: unknown, error: unknown) => Promise<void>

export interface JobDefinition<TInput> {
  name: string
  input: z.ZodType<TInput>
  retry: JobRetryOptions
  handler: (input: TInput, run: JobRun) => Promise<void>
  onFinalFailure?: FinalFailureHook
  /**
   * A cron expression, in UTC, that runs the job on a schedule with an empty payload. pg-boss
   * keeps one schedule per queue across every API process, so a job runs once per tick.
   */
  schedule?: string
  /**
   * pg-boss's queue policy, set when the queue is created and never changed after. `stately`
   * keeps at most one job per state (created, retry, active) for each `singletonKey`, so a job
   * that must never run twice at once enqueues with a key. `startJobs` refuses to start when an
   * existing queue has another policy.
   */
  policy?: QueuePolicy
}

/** A definition with its payload type erased, which is what the registry holds. */
interface RegisteredJob {
  name: string
  input: { parse: (data: unknown) => unknown }
  retry: JobRetryOptions
  handler: (input: never, run: JobRun) => Promise<void>
  onFinalFailure?: FinalFailureHook
  schedule?: string
  policy?: QueuePolicy
}

export interface StartJobsOptions {
  /** Postgres schema for pg-boss's own tables. Defaults to `pgboss`. Tests use a throwaway. */
  schema?: string
  /** Whether scheduled jobs run on their cron. Tests turn it off and call the handlers. */
  schedules?: boolean
}

// Below pg-boss's default of 2 seconds, so a queued email waits at most a second for a worker.
const POLLING_INTERVAL_SECONDS = 1

// Its own pool, never Prisma's: a burst of API requests that exhausts Prisma's pool would
// otherwise stall every job.
const POOL_SIZE = 5

const REGISTRY = new Map<string, RegisteredJob>()

let boss: PgBoss | undefined

let isStopping = false

/** The started runner. Throws before `startJobs` resolves. */
function getBoss() {
  if (!boss) throw new Error("The job runner is not started: call startJobs() before enqueueing")

  return boss
}

/** Declares a queue and its handler. Call at module load: `startJobs` creates the queue. */
export function defineJob<TInput>(definition: JobDefinition<TInput>) {
  if (REGISTRY.has(definition.name)) throw new Error(`Duplicate job name "${definition.name}"`)

  REGISTRY.set(definition.name, definition)
  return definition
}

/**
 * Puts one job on its queue. A bad payload fails here, at the caller. Pass `db` to write the job
 * inside the caller's transaction, and `singletonKey` to queue it only when no job with that key
 * is waiting.
 */
export async function enqueue<TInput>(
  job: JobDefinition<TInput>,
  input: TInput,
  options: SendOptions = {},
) {
  return await getBoss().send(job.name, job.input.parse(input) as object, options)
}

/**
 * Throws when the queue exists with another policy than the definition names. `createQueue`
 * leaves an existing queue as it is and pg-boss never changes a policy, so a queue created before
 * its policy was set would otherwise run without it.
 */
async function assertQueuePolicy(instance: PgBoss, definition: RegisteredJob) {
  if (definition.policy === undefined) return

  const queue = await instance.getQueue(definition.name)
  if (queue?.policy !== definition.policy) {
    throw new Error(
      `The queue ${definition.name} has the policy ${queue?.policy ?? "none"}, not ${definition.policy}. Delete the queue so it is created again.`,
    )
  }
}

/** Runs the hook, logging its own failure so the job's error is the one pg-boss records. */
async function runFinalFailureHook(definition: RegisteredJob, data: unknown, error: unknown) {
  try {
    await definition.onFinalFailure?.(data, error)
  } catch (hookError) {
    console.error(`The final failure hook of ${definition.name} failed`, hookError)
  }
}

/**
 * Creates every declared queue with its retry options, puts the scheduled ones on their cron and
 * starts one worker for each.
 */
export async function startJobs(options: StartJobsOptions = {}) {
  if (boss) return boss

  const instance = new PgBoss({
    connectionString: env.DATABASE_URL,
    schema: options.schema ?? "pgboss",
    max: POOL_SIZE,
    application_name: "chute-jobs",
  })

  // An EventEmitter with no `error` listener throws out of the process.
  instance.on("error", error => console.error("Job runner error", error))

  await instance.start()
  boss = instance

  for (const definition of REGISTRY.values()) {
    await instance.createQueue(definition.name, { ...definition.retry, policy: definition.policy })
    await assertQueuePolicy(instance, definition)
    // `createQueue` leaves an existing queue untouched, so a changed retry policy needs the update.
    await instance.updateQueue(definition.name, definition.retry)

    if (definition.schedule !== undefined && options.schedules !== false) {
      await instance.schedule(definition.name, definition.schedule, {}, { tz: "UTC" })
    }

    await instance.work(
      definition.name,
      { batchSize: 1, includeMetadata: true, pollingIntervalSeconds: POLLING_INTERVAL_SECONDS },
      async ([job]) => {
        if (!job) return

        const run = {
          jobId: job.id,
          attempt: job.retryCount + 1,
          isFinalAttempt: job.retryCount >= job.retryLimit,
        }

        try {
          await definition.handler(definition.input.parse(job.data) as never, run)
        } catch (error) {
          console.error(`Job ${definition.name} ${job.id} failed on attempt ${run.attempt}`, error)
          if (run.isFinalAttempt) await runFinalFailureHook(definition, job.data, error)
          throw error
        }
      },
    )
  }

  console.info(`Job runner started: ${REGISTRY.size} queues`)

  return instance
}

/**
 * Whether the runner is draining. A long run checks it between units of work and ends early, so
 * it finishes inside the drain's 30 seconds.
 */
export function isStoppingJobs() {
  return isStopping
}

/** Drains the workers, giving a run in flight 30 seconds, and closes the pool. */
export async function stopJobs() {
  if (!boss) return

  isStopping = true
  try {
    await boss.stop({ graceful: true, timeout: 30_000 })
  } finally {
    boss = undefined
    isStopping = false
  }
}
