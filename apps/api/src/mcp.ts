import { hasScope, isAgentGrantable } from "@chute/core/api-keys"
import { MAX_IMPORT_BODY_BYTES } from "@chute/core/contacts"
import { PRODUCT_NAME } from "@chute/core/product"
import { findApiKeyByToken } from "@chute/database/api-keys"
import { redactQueryError } from "@chute/database/errors"
import {
  type AuthInfo,
  type CallToolResult,
  createMcpHandler,
  fromJsonSchema,
  type jsonSchemaValidator,
  McpServer,
  type ToolAnnotations,
} from "@modelcontextprotocol/server"
import { type AnyProcedure, type AnyRouter, call, isProcedure, ORPCError } from "@orpc/server"
import { SCHEMA_CONVERTER } from "./orpc/openapi"
import type { Caller, ExtendTimeout, ProcedureMeta } from "./orpc/procedures"
import { appRouter } from "./orpc/router"

/**
 * The MCP server: the API's operations as tools, for an agent holding an API key. A tool call
 * runs its procedure in process with the caller's key, through the same middleware as `/v1`, so
 * the key's workspace and scopes apply exactly as they do over HTTP.
 */

type ApiKey = Extract<Caller, { kind: "apiKey" }>["apiKey"]

interface McpTool {
  name: string
  title?: string
  description?: string
  inputSchema: Record<string, unknown>
  procedure: AnyProcedure
  meta: ProcedureMeta
  /** Whether the procedure answers `{ status, body }` to set its own HTTP status. */
  detailed: boolean
}

/** What a tool call needs from the request it came in on. */
interface McpCaller {
  token: string
  apiKey: ApiKey
  extendTimeout?: ExtendTimeout
}

/**
 * The largest MCP request body: the largest a tool's arguments reach, an import's CSV. The body
 * is read only after the API key checks out.
 */
const MAX_BODY_BYTES = MAX_IMPORT_BODY_BYTES

const INSTRUCTIONS = [
  `${PRODUCT_NAME} sends email for a set of workspaces. A tool's annotations say whether it changes anything.`,
  "This key belongs to one workspace: listWorkspaces names it, and every `workspace` argument takes its id or slug.",
  "A failure starts with its code. FORBIDDEN means the key lacks the scope the tool needs.",
].join("\n")

// The procedure validates every argument and answers its own error codes, so the tool passes
// its input through instead of failing a second, differently worded check.
const PASS_THROUGH: jsonSchemaValidator = {
  getValidator: () => input => ({ valid: true, data: input as never, errorMessage: undefined }),
}

function collectProcedures(router: AnyRouter): AnyProcedure[] {
  if (isProcedure(router)) return [router]
  return Object.values(router).flatMap(child => collectProcedures(child as AnyRouter))
}

// What a client may assume of a tool before it runs one. Every hint is stated, because a client
// reads a missing `destructiveHint` as true. A write is assumed destructive and not idempotent
// until a procedure says otherwise.
const READ_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

const WRITE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
}

function getAnnotations({ readOnly, idempotent }: ProcedureMeta): ToolAnnotations {
  if (readOnly) return READ_ANNOTATIONS
  return idempotent ? { ...WRITE_ANNOTATIONS, idempotentHint: true } : WRITE_ANNOTATIONS
}

/** Whether an API key could ever call the procedure, which a tool needs. */
function isAgentCallable({ personOnly, scope }: ProcedureMeta) {
  return !personOnly && (!scope || isAgentGrantable(scope))
}

/**
 * The tools, one per procedure named by its `operationId`. A procedure becomes a tool unless it
 * is person-only, needs a scope only a person may hold, or opts out with `mcp: false`.
 */
export function getMcpTools(): McpTool[] {
  return collectProcedures(appRouter).flatMap(procedure => {
    const { route, meta, inputSchema } = procedure["~orpc"]
    if (!route.operationId || meta.mcp === false || !isAgentCallable(meta)) return []

    // A procedure without input takes no arguments.
    const schema = inputSchema
      ? SCHEMA_CONVERTER.convert(inputSchema, { strategy: "input" })[1]
      : { properties: {} }

    return [
      {
        name: route.operationId,
        title: route.summary,
        description: route.description ?? route.summary,
        inputSchema: { type: "object", ...schema },
        procedure,
        meta,
        detailed: route.outputStructure === "detailed",
      },
    ]
  })
}

function getToolError(code: string, message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: `${code}: ${message}` }] }
}

/** Runs one tool's procedure as the caller, and answers its output or its refusal as text. */
async function callTool(
  tool: McpTool,
  args: unknown,
  { token, extendTimeout }: McpCaller,
): Promise<CallToolResult> {
  const headers = new Headers({ authorization: `Bearer ${token}` })

  try {
    const output: unknown = await call(tool.procedure, args, {
      context: { headers, acceptsSession: false, extendTimeout },
    })
    // A procedure that picks its own HTTP status answers `{ status, body }`. The tool answers the
    // body alone, the same document `/v1` sends.
    const result = tool.detailed ? (output as { body: unknown }).body : output
    return { content: [{ type: "text", text: JSON.stringify(result) }] }
  } catch (error) {
    if (!(error instanceof ORPCError)) throw redactQueryError(error)
    return getToolError(String(error.code), error.message)
  }
}

function createServer(caller: McpCaller) {
  const server = new McpServer(
    { name: PRODUCT_NAME, version: "1.0.0" },
    { instructions: INSTRUCTIONS },
  )

  // A key lists only the tools its scopes allow. A call to another finds no tool.
  const tools = getMcpTools().filter(
    tool => !tool.meta.scope || hasScope(caller.apiKey.scopes, tool.meta.scope),
  )

  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: fromJsonSchema<Record<string, unknown>>(tool.inputSchema, PASS_THROUGH),
        annotations: getAnnotations(tool.meta),
      },
      args => callTool(tool, args, caller),
    )
  }

  return server
}

// The caller of each request being served, keyed by the auth info handed to the SDK: the server
// factory gets that object back for either protocol era, and nothing else of ours.
const callers = new WeakMap<AuthInfo, McpCaller>()

// One stateless handler: each request gets a server of its own from the factory.
const handler = createMcpHandler(
  context => {
    const caller = context.authInfo && callers.get(context.authInfo)
    if (!caller) throw new Error("An MCP request reached the server without its caller")
    return createServer(caller)
  },
  {
    legacy: "stateless",
    maxRequestBodySize: MAX_BODY_BYTES,
    onerror: error => console.error("MCP request failed", redactQueryError(error)),
  },
)

/** A refusal in the JSON-RPC shape an MCP client reads. */
function getUnauthorizedResponse(message: string) {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32_000, message }, id: null },
    { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="mcp"' } },
  )
}

/** Answers one MCP request. The caller authenticates with an API key as a bearer token. */
export async function serveMcp(
  request: Request,
  token: string | undefined,
  extendTimeout?: ExtendTimeout,
) {
  if (!token) return getUnauthorizedResponse("Send `Authorization: Bearer <API key>`.")

  const apiKey = await findApiKeyByToken(token)
  if (!apiKey) return getUnauthorizedResponse("This API key is not valid. Send a current one.")

  const authInfo: AuthInfo = { token, clientId: apiKey.id, scopes: apiKey.scopes }
  callers.set(authInfo, { token, apiKey, extendTimeout })

  return await handler.fetch(request, { authInfo })
}
