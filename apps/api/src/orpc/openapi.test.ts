import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { formatOpenApiSnapshot, getOpenApiSpec, OPENAPI_SNAPSHOT_PATH } from "./openapi"

describe("the OpenAPI document", () => {
  test("matches the committed snapshot", async () => {
    // A boolean, so a failure prints the command rather than a diff of the whole document.
    const isCurrent =
      readFileSync(OPENAPI_SNAPSHOT_PATH, "utf8") === (await formatOpenApiSnapshot())

    if (!isCurrent) {
      throw new Error(
        "The API changed. Run `bun run openapi:write` and commit apps/api/openapi.json.",
      )
    }
  })

  test("documents every route with its operation id", async () => {
    const spec = await getOpenApiSpec()
    const operations = Object.entries(spec.paths ?? {}).flatMap(([path, item]) =>
      (["get", "post", "put", "patch", "delete"] as const).flatMap(method => {
        const operation = item?.[method]
        return operation ? [`${method.toUpperCase()} ${path} ${operation.operationId}`] : []
      }),
    )

    expect(operations.toSorted()).toEqual([
      "DELETE /blocks/{id} removeBlock",
      "DELETE /workspaces/{workspace}/api-keys/{id} revokeApiKey",
      "DELETE /workspaces/{workspace}/contact-properties/{id} deleteContactProperty",
      "DELETE /workspaces/{workspace}/contacts/{contact} deleteContact",
      "DELETE /workspaces/{workspace}/segments/{id} deleteSegment",
      "DELETE /workspaces/{workspace}/topics/{id} deleteTopic",
      "GET /blocks listBlocks",
      "GET /workspaces listWorkspaces",
      "GET /workspaces/{workspace} getWorkspace",
      "GET /workspaces/{workspace}/api-keys listApiKeys",
      "GET /workspaces/{workspace}/broadcasts listBroadcasts",
      "GET /workspaces/{workspace}/broadcasts/{id} getBroadcast",
      "GET /workspaces/{workspace}/broadcasts/{id}/dry-run dryRunBroadcast",
      "GET /workspaces/{workspace}/broadcasts/{id}/preview previewBroadcast",
      "GET /workspaces/{workspace}/broadcasts/{id}/results getBroadcastResults",
      "GET /workspaces/{workspace}/contact-properties listContactProperties",
      "GET /workspaces/{workspace}/contacts listContacts",
      "GET /workspaces/{workspace}/contacts/export exportContacts",
      "GET /workspaces/{workspace}/contacts/sources listContactSources",
      "GET /workspaces/{workspace}/contacts/{contact} getContact",
      "GET /workspaces/{workspace}/contacts/{contact}/subscriptions listSubscriptions",
      "GET /workspaces/{workspace}/emails/{id} getEmail",
      "GET /workspaces/{workspace}/messages listMessages",
      "GET /workspaces/{workspace}/messages/{id} getMessage",
      "GET /workspaces/{workspace}/overview getOverview",
      "GET /workspaces/{workspace}/segments listSegments",
      "GET /workspaces/{workspace}/segments/{id} getSegment",
      "GET /workspaces/{workspace}/segments/{id}/count countSegment",
      "GET /workspaces/{workspace}/suppressions listSuppressions",
      "GET /workspaces/{workspace}/topics listTopics",
      "PATCH /workspaces/{workspace} updateWorkspace",
      "PATCH /workspaces/{workspace}/broadcasts/{id} updateBroadcast",
      "PATCH /workspaces/{workspace}/contact-properties/{id} updateContactProperty",
      "PATCH /workspaces/{workspace}/contacts/{contact}/subscriptions updateSubscriptions",
      "PATCH /workspaces/{workspace}/segments/{id} updateSegment",
      "PATCH /workspaces/{workspace}/senders updateWorkspaceSenders",
      "PATCH /workspaces/{workspace}/topics/{id} updateTopic",
      "POST /blocks createBlock",
      "POST /workspaces createWorkspace",
      "POST /workspaces/{workspace}/api-keys createApiKey",
      "POST /workspaces/{workspace}/broadcasts createBroadcast",
      "POST /workspaces/{workspace}/broadcasts/preview renderBroadcastPreview",
      "POST /workspaces/{workspace}/broadcasts/{id}/approve approveBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{id}/cancel cancelBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{id}/extend extendBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{id}/pause pauseBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{id}/resume resumeBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{id}/schedule scheduleBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{id}/test sendBroadcastTest",
      "POST /workspaces/{workspace}/contact-properties createContactProperty",
      "POST /workspaces/{workspace}/contacts createContact",
      "POST /workspaces/{workspace}/contacts/bulk bulkUpsertContacts",
      "POST /workspaces/{workspace}/contacts/copy copyContacts",
      "POST /workspaces/{workspace}/contacts/import importContacts",
      "POST /workspaces/{workspace}/contacts/search searchContacts",
      "POST /workspaces/{workspace}/contacts/subscribe subscribeContact",
      "POST /workspaces/{workspace}/contacts/{contact}/preferences-url createPreferencesUrl",
      "POST /workspaces/{workspace}/emails sendEmail",
      "POST /workspaces/{workspace}/segments createSegment",
      "POST /workspaces/{workspace}/segments/preview previewSegment",
      "POST /workspaces/{workspace}/suppressions createSuppression",
      "POST /workspaces/{workspace}/suppressions/{id}/remove removeSuppression",
      "POST /workspaces/{workspace}/topics createTopic",
      "PUT /workspaces/{workspace}/contacts upsertContact",
    ])
  })
})
