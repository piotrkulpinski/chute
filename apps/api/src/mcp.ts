import { type ApiKeyScope, hasScope, isAgentGrantable } from "@chute/core/api-keys"
import { PRODUCT_NAME } from "@chute/core/product"
import { findApiKeyByToken } from "@chute/database/api-keys"
import { redactQueryError } from "@chute/database/errors"
import { traverseContractProcedures } from "@orpc/server"
import { createMcpEndpoint, formatToolError, type McpTool, refuse } from "@underpin/mcp"
import { createOpenApiTools, type OpenApiTool, type ToolExposure } from "@underpin/mcp/openapi"
import { getOpenApiSpec, OPENAPI_PREFIX } from "./orpc/openapi"
import type { ProcedureMeta } from "./orpc/procedures"
import { appRouter } from "./orpc/router"
import { IMPORT_TIMEOUT_SECONDS } from "./orpc/routers/contacts"

/**
 * The MCP server: the API's operations as grouped tools, for an agent holding an API key. A tool
 * call is a request to `/v1` with the caller's key, sent through the app in process, so the key's
 * workspace, scopes and body limits apply exactly as they do over HTTP.
 */

interface McpSession {
  token: string
  scopes: ApiKeyScope[]
  workspaceId: string
  fetchApi: (request: Request) => Promise<Response>
}

// The app answers the tools' requests in process, so the host only has to be a private one.
const BASE_URL = `http://localhost${OPENAPI_PREFIX}`

const INSTRUCTIONS = [
  `${PRODUCT_NAME} sends email for a set of workspaces. Each tool takes an \`action\`: a \`_read\` tool only reads, and a \`_write\` tool may change data.`,
  "This key belongs to one workspace, and every tool works in it: leave out `workspace`.",
  "A failure starts with its code. FORBIDDEN means the key lacks the scope the action needs.",
  "An address the checks refuse answers ADDRESS_REJECTED with the reason: do not retry it.",
].join("\n")

const OPERATIONS: { operationId: string; meta: ProcedureMeta }[] = []
traverseContractProcedures({ router: appRouter, path: [] }, ({ contract }) => {
  const { route, meta } = contract["~orpc"]
  if (route.operationId) OPERATIONS.push({ operationId: route.operationId, meta })
})

const DOCUMENT = getOpenApiSpec()

function getExposure({ personOnly, mcp, scope }: ProcedureMeta, scopes: ApiKeyScope[]) {
  if (personOnly) return { hidden: "Only a signed-in person may call it." }
  if (mcp === false) return { hidden: "Its procedure opts out with `mcp: false`." }
  if (scope && !(isAgentGrantable(scope) && hasScope(scopes, scope))) {
    return { hidden: `The key lacks the \`${scope}\` scope.` }
  }
  return "tool"
}

/**
 * Which operations the key's tools hold. A procedure is an action unless it is person-only,
 * needs a scope the key lacks or only a person may hold, or opts out with `mcp: false`.
 */
function getMcpExposure(scopes: ApiKeyScope[]): Record<string, ToolExposure> {
  return Object.fromEntries(
    OPERATIONS.map(({ operationId, meta }) => [operationId, getExposure(meta, scopes)]),
  )
}

/**
 * Two fixes to the package's tools until it makes them: a write is not marked safe to repeat, as
 * Chute takes no `Idempotency-Key`, and a `.` or `..` path argument is refused, since a URL would
 * resolve it to a shorter path, such as an operation kept off the server.
 */
function guardTool(tool: OpenApiTool): McpTool {
  const { annotations } = tool
  return {
    ...tool,
    annotations: annotations.readOnlyHint ? annotations : { ...annotations, idempotentHint: false },
    call: async (args, ...rest) =>
      tool.findRoute(args)?.pathParams.some(name => args[name] === "." || args[name] === "..")
        ? formatToolError("BAD_REQUEST", "An argument may not be `.` or `..`.")
        : await tool.call(args, ...rest),
  }
}

export const mcpEndpoint = createMcpEndpoint<McpSession>({
  info: { name: PRODUCT_NAME, version: "1.0.0" },
  instructions: () => INSTRUCTIONS,
  tools: async ({ token, scopes, workspaceId, fetchApi }) =>
    createOpenApiTools({
      document: await DOCUMENT,
      exposure: getMcpExposure(scopes),
      pathDefaults: { workspace: workspaceId },
      sharedParameters: ["workspace"],
      // A key lists only the actions its scopes allow, and the instructions describe a refused
      // address once.
      descriptionCuts: [
        / ?Needs the `[^`]+` scope\./g,
        /: a refused address answers 422 with the code `ADDRESS_REJECTED` and `data\.reason`/g,
      ],
      fetchApi,
      baseUrl: BASE_URL,
      token,
      // An import or a copy may run this long. Every other call ends well within it.
      deadlineMs: IMPORT_TIMEOUT_SECONDS * 1000,
    }).map(guardTool),
  onError: error => console.error("MCP request failed", redactQueryError(error)),
})

/** Answers one MCP request. The caller authenticates with an API key as a bearer token. */
export async function serveMcp(
  request: Request,
  token: string | undefined,
  fetchApi: McpSession["fetchApi"],
) {
  const challenge = { headers: { "WWW-Authenticate": 'Bearer realm="mcp"' } }
  if (!token) return refuse("Send `Authorization: Bearer <API key>`.", challenge)

  const apiKey = await findApiKeyByToken(token)
  if (!apiKey) return refuse("This API key is not valid. Send a current one.", challenge)

  return await mcpEndpoint(request, {
    token,
    scopes: apiKey.scopes,
    workspaceId: apiKey.workspaceId,
    fetchApi,
  })
}
