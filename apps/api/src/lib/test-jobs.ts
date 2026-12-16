import { db } from "@chute/database"
import { sql } from "drizzle-orm"
import { startJobs, stopJobs } from "./jobs"

// A pg-boss schema of the run's own, so a suite never queues into a dev server's jobs, and the
// worktrees sharing one database never take each other's.
const SCHEMA = `pgboss_test_${crypto.randomUUID().replaceAll("-", "")}`

/** Starts the job runner for a suite whose code enqueues, on a throwaway schema. */
export async function startTestJobs() {
  return await startJobs({ schema: SCHEMA, schedules: false })
}

/** Stops the runner `startTestJobs` started and drops its schema. */
export async function stopTestJobs() {
  await stopJobs()
  await db.execute(sql`DROP SCHEMA IF EXISTS ${sql.identifier(SCHEMA)} CASCADE`)
}
