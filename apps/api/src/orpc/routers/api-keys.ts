import { type ApiKeyScope, hasScope, isAgentGrantable, isApiKeyScope } from "@chute/core/api-keys"
import { createApiKey, findApiKey, listApiKeys, revokeApiKey } from "@chute/database/api-keys"
import { ORPCError } from "@orpc/server"
import { z } from "zod"
import { adminProcedure, type Caller, workspaceMiddleware } from "../procedures"
import { apiKeyOutput, apiKeyScope, workspaceInput } from "../schemas"

/**
 * The scopes the caller may put on a new key. A person may grant any. A key may grant only the
 * scopes it holds, so it cannot mint a stronger key than itself, and never one only a person may
 * hold.
 */
function findUngrantableScope(caller: Caller, scopes: readonly ApiKeyScope[]) {
  if (caller.kind === "person") return

  return scopes.find(scope => !isAgentGrantable(scope) || !hasScope(caller.apiKey.scopes, scope))
}

/**
 * Whether the caller may revoke a key holding these scopes. A person may revoke any. A key may
 * revoke only a key whose scopes it holds itself, so a narrow key cannot cut off a stronger one.
 */
function isRevocableBy(caller: Caller, scopes: readonly string[]) {
  if (caller.kind === "person") return true

  return scopes.every(scope => isApiKeyScope(scope) && hasScope(caller.apiKey.scopes, scope))
}

function getMissingKeyError(id: string) {
  return new ORPCError("NOT_FOUND", { message: `No API key "${id}".` })
}

export const apiKeysRouter = {
  list: adminProcedure
    .meta({ readOnly: true })
    .route({
      method: "GET",
      path: "/workspaces/{workspace}/api-keys",
      operationId: "listApiKeys",
      summary: "List a workspace's API keys",
      description: "Revoked keys included, newest first. Needs the `admin` scope.",
    })
    .input(workspaceInput)
    .use(workspaceMiddleware)
    .output(z.object({ data: z.array(apiKeyOutput) }))
    .handler(async ({ context }) => ({ data: await listApiKeys(context.workspace.id) })),

  // Off the MCP server: the answer carries a token, which an agent would hold in its context.
  create: adminProcedure
    .meta({ mcp: false })
    .route({
      method: "POST",
      path: "/workspaces/{workspace}/api-keys",
      successStatus: 201,
      operationId: "createApiKey",
      summary: "Create an API key",
      description: [
        "Answers the token once: only its hash is stored. Needs the `admin` scope.",
        "An API key may grant only scopes it holds, and never `broadcasts:approve`.",
      ].join(" "),
    })
    .input(
      workspaceInput.extend({
        name: z.string().trim().min(1).max(100),
        scopes: z.array(apiKeyScope).min(1),
      }),
    )
    .use(workspaceMiddleware)
    .output(z.object({ apiKey: apiKeyOutput, token: z.string() }))
    .handler(async ({ input, context }) => {
      const ungrantable = findUngrantableScope(context.caller, input.scopes)
      if (ungrantable) {
        throw new ORPCError("FORBIDDEN", {
          message: `This API key may not grant the "${ungrantable}" scope.`,
        })
      }

      return await createApiKey({
        workspaceId: context.workspace.id,
        name: input.name,
        scopes: input.scopes,
        createdById: context.caller.kind === "person" ? context.caller.userId : undefined,
      })
    }),

  // Off the MCP server: ending a credential is a change a person makes on purpose, through the
  // web app or a direct API call, never a side step of an agent's task.
  revoke: adminProcedure
    .meta({ mcp: false })
    .route({
      method: "DELETE",
      path: "/workspaces/{workspace}/api-keys/{id}",
      operationId: "revokeApiKey",
      summary: "Revoke an API key",
      description: [
        "The key stays listed with its revocation time. Needs the `admin` scope.",
        "An API key may revoke only keys whose scopes it holds itself.",
      ].join(" "),
    })
    .input(workspaceInput.extend({ id: z.string().min(1).describe("The key's id.") }))
    .use(workspaceMiddleware)
    .output(apiKeyOutput)
    .handler(async ({ input, context }) => {
      const reference = { workspaceId: context.workspace.id, id: input.id }
      const target = await findApiKey(reference)
      if (!target) throw getMissingKeyError(input.id)

      if (!isRevocableBy(context.caller, target.scopes)) {
        throw new ORPCError("FORBIDDEN", {
          message: "This API key may revoke only keys whose scopes it holds itself.",
        })
      }

      // The key can still go between the lookup and the write, when its workspace is deleted.
      const apiKey = await revokeApiKey(reference)
      if (!apiKey) throw getMissingKeyError(input.id)

      return apiKey
    }),
}
