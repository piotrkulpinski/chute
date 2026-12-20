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
      "DELETE /blocks/{blockId} deleteBlock",
      "DELETE /workspaces/{workspace}/api-keys/{apiKeyId} deleteApiKey",
      "DELETE /workspaces/{workspace}/contact-properties/{contactPropertyId} deleteContactProperty",
      "DELETE /workspaces/{workspace}/contacts/{contact} deleteContact",
      "DELETE /workspaces/{workspace}/segments/{segmentId} deleteSegment",
      "DELETE /workspaces/{workspace}/suppressions/{suppressionId} deleteSuppression",
      "DELETE /workspaces/{workspace}/topics/{topicId} deleteTopic",
      "GET /blocks listBlocks",
      "GET /workspaces listWorkspaces",
      "GET /workspaces/{workspace} getWorkspace",
      "GET /workspaces/{workspace}/api-keys listApiKeys",
      "GET /workspaces/{workspace}/broadcasts listBroadcasts",
      "GET /workspaces/{workspace}/broadcasts/{broadcastId} getBroadcast",
      "GET /workspaces/{workspace}/broadcasts/{broadcastId}/dry-run getBroadcastDryRun",
      "GET /workspaces/{workspace}/broadcasts/{broadcastId}/preview getBroadcastPreview",
      "GET /workspaces/{workspace}/broadcasts/{broadcastId}/results getBroadcastResults",
      "GET /workspaces/{workspace}/contact-properties listContactProperties",
      "GET /workspaces/{workspace}/contact-sources listContactSources",
      "GET /workspaces/{workspace}/contacts listContacts",
      "GET /workspaces/{workspace}/contacts/{contact} getContact",
      "GET /workspaces/{workspace}/contacts/{contact}/subscriptions listSubscriptions",
      "GET /workspaces/{workspace}/emails/{emailId} getEmail",
      "GET /workspaces/{workspace}/messages listMessages",
      "GET /workspaces/{workspace}/messages/{messageId} getMessage",
      "GET /workspaces/{workspace}/overview getOverview",
      "GET /workspaces/{workspace}/segments listSegments",
      "GET /workspaces/{workspace}/segments/{segmentId} getSegment",
      "GET /workspaces/{workspace}/segments/{segmentId}/count getSegmentCount",
      "GET /workspaces/{workspace}/suppressions listSuppressions",
      "GET /workspaces/{workspace}/topics listTopics",
      "PATCH /workspaces/{workspace} updateWorkspace",
      "PATCH /workspaces/{workspace}/broadcasts/{broadcastId} updateBroadcast",
      "PATCH /workspaces/{workspace}/contact-properties/{contactPropertyId} updateContactProperty",
      "PATCH /workspaces/{workspace}/contacts/{contact}/subscriptions updateSubscriptions",
      "PATCH /workspaces/{workspace}/segments/{segmentId} updateSegment",
      "PATCH /workspaces/{workspace}/senders updateWorkspaceSenders",
      "PATCH /workspaces/{workspace}/topics/{topicId} updateTopic",
      "POST /blocks createBlock",
      "POST /workspaces createWorkspace",
      "POST /workspaces/{workspace}/api-keys createApiKey",
      "POST /workspaces/{workspace}/broadcasts createBroadcast",
      "POST /workspaces/{workspace}/broadcasts/preview previewBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{broadcastId}/approve approveBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{broadcastId}/cancel cancelBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{broadcastId}/extend extendBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{broadcastId}/pause pauseBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{broadcastId}/resume resumeBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{broadcastId}/schedule scheduleBroadcast",
      "POST /workspaces/{workspace}/broadcasts/{broadcastId}/test sendBroadcastTest",
      "POST /workspaces/{workspace}/contact-properties createContactProperty",
      "POST /workspaces/{workspace}/contacts createContact",
      "POST /workspaces/{workspace}/contacts/bulk bulkUpsertContacts",
      "POST /workspaces/{workspace}/contacts/copy copyContacts",
      "POST /workspaces/{workspace}/contacts/export exportContacts",
      "POST /workspaces/{workspace}/contacts/import importContacts",
      "POST /workspaces/{workspace}/contacts/search searchContacts",
      "POST /workspaces/{workspace}/contacts/subscribe subscribeContact",
      "POST /workspaces/{workspace}/contacts/{contact}/preferences-url createContactPreferencesUrl",
      "POST /workspaces/{workspace}/emails/send sendEmail",
      "POST /workspaces/{workspace}/segments createSegment",
      "POST /workspaces/{workspace}/segments/preview previewSegment",
      "POST /workspaces/{workspace}/suppressions createSuppression",
      "POST /workspaces/{workspace}/topics createTopic",
      "PUT /workspaces/{workspace}/contacts upsertContact",
    ])
  })
})
