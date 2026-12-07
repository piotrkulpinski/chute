import {
  API_KEY_SCOPES,
  type ApiKeyScope,
  isAgentGrantable,
  isApiKeyScope,
} from "@chute/core/api-keys"
import type { QueryClient } from "@tanstack/react-query"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppOutputs } from "~/lib/api-contract"

/** One key as the list answers it, revoked keys included. */
export type ApiKey = AppOutputs["apiKeys"]["list"]["data"][number]

/** A new key and its token, which the API answers this once. */
export type CreatedApiKey = AppOutputs["apiKeys"]["create"]

interface ScopeCopy {
  label: string
  description: string
}

/** What each scope lets a key do, as the scope picker and a key's badges say it. */
const SCOPE_COPY = {
  send: {
    label: "Send",
    description: "Send transactional email and read what was sent.",
  },
  contacts: {
    label: "Contacts",
    description: "Read and change contacts and their subscriptions.",
  },
  "broadcasts:draft": {
    label: "Draft broadcasts",
    description: "Draft, preview, test and schedule broadcasts. A person approves each one.",
  },
  "broadcasts:approve": {
    label: "Approve broadcasts",
    description:
      "Lets a broadcast reach its list. Never give it to a key an agent uses: a person approves every broadcast.",
  },
  admin: {
    label: "Admin",
    description: "Manage this workspace’s settings and API keys. Grants no other scope.",
  },
} satisfies Record<ApiKeyScope, ScopeCopy>

/** A scope's short name, for a key's badge. Falls back to the raw scope for one the app lacks. */
export function formatScope(scope: string) {
  return isApiKeyScope(scope) ? SCOPE_COPY[scope].label : scope
}

/**
 * The scope picker's options, in the order the API lists the scopes. A scope only a person
 * should hold carries a warning badge, so it never ends up on an agent's key by accident.
 */
export function getScopeOptions() {
  return API_KEY_SCOPES.map(scope => ({
    value: scope,
    ...SCOPE_COPY[scope],
    isHumanOnly: !isAgentGrantable(scope),
  }))
}

/** The New API key form. The API checks the same limits. */
export const apiKeySchema = z.object({
  name: z.string().trim().min(1, "Name the key.").max(100, "Use at most 100 characters."),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1, "Pick at least one scope."),
})

/** The list of keys is the only read of a key, so a write stales it. */
export async function invalidateApiKeys(queryClient: QueryClient) {
  await queryClient.invalidateQueries({ queryKey: orpc.apiKeys.key() })
}
