/**
 * The process's metrics in the Prometheus text format, for `/metrics`. Counted in memory per
 * process: a restart starts them at zero, which Prometheus reads as a counter reset.
 */

const START_TIME_SECONDS = Math.floor(Date.now() / 1000)

// Requests by method and status. The path stays out: an id in it would make a series per row.
const requestCounts = new Map<string, number>()

// The methods counted by name. A client may send any token as a method, so the rest count as
// `OTHER`, or each would add a series for as long as the process runs.
const KNOWN_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])

/** Counts one answered request. */
export function recordRequest(method: string, status: number) {
  const label = KNOWN_METHODS.has(method) ? method : "OTHER"
  const key = `method="${label}",status="${status}"`
  requestCounts.set(key, (requestCounts.get(key) ?? 0) + 1)
}

/** What handling one SES event queue message did. */
export type SesEventOutcomeLabel =
  | "recorded"
  | "duplicate"
  | "unknown-message"
  | "ignored"
  | "malformed"
  | "poison"
  | "error"

// SES event queue messages by outcome.
const sesEventCounts = new Map<SesEventOutcomeLabel, number>()

/** Counts one handled SES event queue message. */
export function recordSesEventOutcome(outcome: SesEventOutcomeLabel) {
  sesEventCounts.set(outcome, (sesEventCounts.get(outcome) ?? 0) + 1)
}

/** Every metric, as the body of a `/metrics` response. */
export function formatMetrics() {
  const requestLines = [...requestCounts].map(
    ([labels, count]) => `chute_http_requests_total{${labels}} ${count}`,
  )

  return [
    "# HELP chute_http_requests_total HTTP requests answered, by method and status.",
    "# TYPE chute_http_requests_total counter",
    ...requestLines,
    "# HELP chute_ses_events_total SES event queue messages handled, by outcome.",
    "# TYPE chute_ses_events_total counter",
    ...[...sesEventCounts].map(
      ([outcome, count]) => `chute_ses_events_total{outcome="${outcome}"} ${count}`,
    ),
    "# HELP chute_process_start_time_seconds When the process started, in Unix seconds.",
    "# TYPE chute_process_start_time_seconds gauge",
    `chute_process_start_time_seconds ${START_TIME_SECONDS}`,
    "# HELP chute_process_resident_memory_bytes Resident memory of the process.",
    "# TYPE chute_process_resident_memory_bytes gauge",
    `chute_process_resident_memory_bytes ${process.memoryUsage().rss}`,
    "",
  ].join("\n")
}
