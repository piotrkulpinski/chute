// The scheduled jobs no route imports, declared before the runner starts.
import "./jobs/check-rate-alerts"
import "./jobs/delete-pending-contacts"
import "./jobs/send-broadcast"
import "./jobs/sync-ses-accounts"
import { app } from "./app"
import { env } from "./env"
import { enqueueWorkspaceFavicons } from "./jobs/fill-workspace-favicons"
import { fillDisposableDomainsWhenEmpty } from "./jobs/refresh-disposable-domains"
import { startEventConsumer } from "./lib/event-consumer"
import { getEventQueues } from "./lib/event-queue"
import { startJobs, stopJobs } from "./lib/jobs"

await startJobs()
await fillDisposableDomainsWhenEmpty()
await enqueueWorkspaceFavicons()
const eventConsumer = startEventConsumer(getEventQueues())

const server = Bun.serve({ port: env.API_PORT, fetch: app.fetch })

console.info(`API listening on ${server.url}`)

let isDraining = false

/** Stops taking requests, then lets the jobs and event batches in flight finish before exiting. */
async function drain(signal: string) {
  if (isDraining) return
  isDraining = true

  console.info(`Received ${signal}, draining`)
  await server.stop()
  await Promise.all([eventConsumer.stop(), stopJobs()])
  process.exit(0)
}

process.on("SIGTERM", () => void drain("SIGTERM"))
process.on("SIGINT", () => void drain("SIGINT"))
