import { env } from "../env"

/**
 * How a request's host decides between the private app and a workspace's public pages. A
 * request to a workspace's public or marketing domain reaches only the public routes, and a
 * public route on any other host answers 404, so the private API, the MCP server and the web app
 * never answer on a recipient-facing domain. A host that is neither private nor a workspace's
 * domain gets only `/healthz`.
 */

/** The hosts a request from this machine names, which `getRequestHost` returns for each. */
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"]

/** The host of the web app, the one private host that faces the internet. */
const APP_HOST = new URL(env.BETTER_AUTH_URL).hostname

/**
 * The hosts of the web app and the API: the host of `BETTER_AUTH_URL`, loopback, and the extra
 * `PRIVATE_HOSTS`. None of them may be a workspace's public or marketing domain.
 */
const PRIVATE_HOSTS: ReadonlySet<string> = new Set([
  APP_HOST,
  ...LOOPBACK_HOSTS,
  ...(env.PRIVATE_HOSTS ?? []),
])

/** The paths a host that is neither private nor a public domain still answers. */
const UNGATED_PATH = /^\/healthz$/

/** The first path segments the public routes own on a workspace's domain. */
const PUBLIC_PATH = /^\/(?:confirm|unsubscribe|preferences|view)(?:\/|$)/

/** Whether a path belongs to the public pages of a workspace's domain. */
export function isPublicPath(path: string) {
  return PUBLIC_PATH.test(path)
}

/**
 * The host a request was sent to, lowercase and without a port or a trailing dot. Bun builds the
 * request URL from the `Host` header, which the proxy in front passes through.
 */
export function getRequestHost(url: string) {
  return new URL(url).hostname.replace(/\.$/, "")
}

/** Whether a host serves the private app: the API, the MCP server and the web app. */
export function isPrivateHost(host: string) {
  return PRIVATE_HOSTS.has(host)
}

/** Whether a path answers on any host, for the container's health check. */
export function isUngatedPath(path: string) {
  return UNGATED_PATH.test(path)
}

interface MetricsHostOptions {
  appHost?: string
  privateHosts?: string[]
}

/**
 * Whether a host may serve `/metrics`: loopback and the names in `PRIVATE_HOSTS`, never the web
 * app's own host, which faces the internet. Prometheus reads the metrics through a proxy inside
 * the server's network, by one of those names.
 */
export function isMetricsHost(
  host: string,
  { appHost = APP_HOST, privateHosts = env.PRIVATE_HOSTS ?? [] }: MetricsHostOptions = {},
) {
  if (LOOPBACK_HOSTS.includes(host)) return true
  return host !== appHost && privateHosts.includes(host)
}
