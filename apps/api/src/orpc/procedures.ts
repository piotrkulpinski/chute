import { type ApiKeyScope, hasScope } from "@chute/core/api-keys"
import { findApiKeyByToken } from "@chute/database/api-keys"
import { findWorkspace } from "@chute/database/workspaces"
import { ORPCError, os } from "@orpc/server"
import { auth } from "../lib/auth"

/** Raises the idle timeout of the request being served to this many seconds. */
export type ExtendTimeout = (seconds: number) => void

/** What every procedure gets from the handler that serves it. */
export interface ProcedureContext {
  headers: Headers
  /**
   * Whether a session cookie may stand for the caller. Only the web app's `/rpc` sets it, behind
   * its CSRF check. `/v1` and `/mcp` take an API key alone.
   */
  acceptsSession: boolean
  /**
   * Raises the idle timeout of the request being served, for a procedure that runs longer than
   * the server allows by default. Left out where no server stands behind the call, as in tests.
   */
  extendTimeout?: ExtendTimeout
}

/** What a procedure declares about itself with `.meta()`, for the middleware to read. */
export interface ProcedureMeta {
  /** The scope an API key needs to call the procedure. A signed-in person holds every scope. */
  scope?: ApiKeyScope
  /** Set by `personProcedure`: no API key may call it. */
  personOnly?: boolean
  /** Whether the procedure only reads. The MCP server marks its tool read-only by it. */
  readOnly?: boolean
  /** Whether repeating a call with the same input changes nothing more. Marks the MCP tool. */
  idempotent?: boolean
  /**
   * False keeps the procedure off the MCP server, with a comment saying why. Every other
   * procedure an API key may call is a tool.
   */
  mcp?: boolean
}

type ApiKey = NonNullable<Awaited<ReturnType<typeof findApiKeyByToken>>>

/**
 * Who is calling: a signed-in person, who works in every workspace, or an API key, which
 * belongs to one workspace and holds only its scopes.
 */
export type Caller =
  | { kind: "person"; userId: string }
  | { kind: "apiKey"; apiKey: Pick<ApiKey, "id" | "workspaceId" | "scopes"> }

/** The token of an `Authorization: Bearer <token>` header, or undefined. */
export function findBearerToken(authorization: string | null) {
  const match = authorization?.match(/^Bearer\s+(\S+)\s*$/i)
  return match?.[1]
}

async function findCaller({
  headers,
  acceptsSession,
}: ProcedureContext): Promise<Caller | undefined> {
  const authorization = headers.get("authorization")

  // A request that sends a key is judged by the key alone, never by a cookie riding along.
  if (authorization !== null) {
    const token = findBearerToken(authorization)
    const apiKey = token === undefined ? undefined : await findApiKeyByToken(token)
    if (!apiKey) return

    return { kind: "apiKey", apiKey }
  }

  if (!acceptsSession) return

  const session = await auth.api.getSession({ headers })
  if (!session) return

  // Two-factor sign-in is required: a person who has not set it up holds a session from a password
  // alone, which serves only to set it up, through Better Auth's own routes.
  if (!session.user.twoFactorEnabled) {
    throw new ORPCError("FORBIDDEN", { message: "Set up two-factor sign-in first." })
  }

  return { kind: "person", userId: session.user.id }
}

/**
 * The base of every procedure. Input is validated before any middleware, so a middleware reads
 * parsed values and a malformed request answers 400 before authentication runs.
 */
const publicProcedure = os
  .$context<ProcedureContext>()
  .$meta<ProcedureMeta>({})
  .$config({ initialInputValidationIndex: Number.NEGATIVE_INFINITY })

/**
 * A procedure for an authenticated caller. A missing or unknown key answers 401, and a key
 * without the scope the procedure's meta names answers 403.
 */
export const authedProcedure = publicProcedure.use(async ({ context, next, procedure }) => {
  const caller = await findCaller(context)

  if (!caller) {
    throw new ORPCError("UNAUTHORIZED", {
      message: context.acceptsSession
        ? "Sign in, or send `Authorization: Bearer <API key>`."
        : "Send a current API key as `Authorization: Bearer <API key>`.",
    })
  }

  const { scope } = procedure["~orpc"].meta
  if (scope && caller.kind === "apiKey" && !hasScope(caller.apiKey.scopes, scope)) {
    throw new ORPCError("FORBIDDEN", { message: `This API key needs the "${scope}" scope.` })
  }

  return next({ context: { caller } })
})

/** A procedure that needs the `admin` scope, which a signed-in person always holds. */
export const adminProcedure = authedProcedure.meta({ scope: "admin" })

/** A procedure only a signed-in person may call, such as creating a workspace. */
export const personProcedure = authedProcedure
  .meta({ personOnly: true })
  .use(({ context, next }) => {
    if (context.caller.kind !== "person") {
      throw new ORPCError("FORBIDDEN", { message: "Only a signed-in person may do this." })
    }

    return next({ context: { userId: context.caller.userId } })
  })

/**
 * Resolves the `workspace` input, an id or a slug, to a workspace the caller reaches, and puts it
 * on `context.workspace`. A key reaches only its own workspace, and any other answers the same
 * 404 as one that does not exist, so a key learns nothing of the others. Applied after `.input()`.
 */
export const workspaceMiddleware = os
  .$context<{ caller: Caller }>()
  .middleware(async ({ context, next }, input: { workspace: string }) => {
    const workspace = await findWorkspace(input.workspace)
    const isReachable =
      workspace &&
      (context.caller.kind === "person" || context.caller.apiKey.workspaceId === workspace.id)

    if (!isReachable) {
      throw new ORPCError("NOT_FOUND", {
        message: `No workspace "${input.workspace}" is reachable by this caller.`,
      })
    }

    return next({ context: { workspace } })
  })
