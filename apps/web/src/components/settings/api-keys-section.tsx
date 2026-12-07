import { API_KEY_PREFIX } from "@chute/core/api-keys"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { CopySecret } from "@underpin/ui/copy-secret"
import { Dialog, DialogContent } from "@underpin/ui/dialog"
import { EmptyState } from "@underpin/ui/empty-state"
import { Form } from "@underpin/ui/form"
import { RelativeTime } from "@underpin/ui/relative-time"
import { useState } from "react"
import { toast } from "sonner"
import { FormDialogBody } from "~/components/form-dialog-body"
import { RowAction } from "~/components/row-action"
import { SettingsList, SettingsListRow } from "~/components/settings-list"
import { orpc } from "~/lib/api"
import {
  type ApiKey,
  apiKeySchema,
  type CreatedApiKey,
  formatScope,
  getScopeOptions,
  invalidateApiKeys,
} from "~/lib/api-keys"
import { submit, useAppForm } from "~/lib/forms"
import { DeleteIcon, KeyIcon, PlusIcon } from "~/lib/icons"
import { toastError } from "~/lib/toast"
import type { Workspace } from "~/lib/workspaces"

// The scope picker's options. The scope only a person should hold says so on its own line.
const SCOPE_OPTIONS = getScopeOptions().map(({ isHumanOnly, ...option }) => ({
  ...option,
  badge: isHumanOnly && (
    <Badge tone="warning" variant="outline" size="sm">
      Never for agents
    </Badge>
  ),
}))

interface ApiKeyFormProps {
  workspace: Workspace
}

/**
 * The New API key dialog's body: a name and the scopes, then the token, shown this once. The
 * dialog mounts it fresh on every opening, so a token never survives to a second one.
 */
function ApiKeyForm({ workspace }: ApiKeyFormProps) {
  const queryClient = useQueryClient()
  const [created, setCreated] = useState<CreatedApiKey | null>(null)

  const create = useMutation(
    orpc.apiKeys.create.mutationOptions({
      // The result holds the token, so it leaves the cache as soon as the dialog unmounts.
      gcTime: 0,
      onSuccess: async key => {
        await invalidateApiKeys(queryClient)
        setCreated(key)
      },
    }),
  )

  const form = useAppForm({
    defaultValues: { name: "", scopes: ["send"] as string[] },
    validators: { onDynamic: apiKeySchema },
    onSubmit: ({ value, formApi }) => {
      const { name, scopes } = apiKeySchema.parse(value)
      return submit(formApi, () => create.mutateAsync({ workspace: workspace.id, name, scopes }))
    },
  })

  if (created) {
    return (
      <CopySecret
        title="Copy your API key"
        description="This is the only time it is shown. Store it somewhere safe before you close this."
        label="API key"
        value={created.token}
        replacing
      />
    )
  }

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title="New API key"
        description="Name it after what will use it, so you know what stops working when you revoke it."
        submit={<form.SubmitButton>Create API key</form.SubmitButton>}
      >
        <form.AppField name="name">
          {field => <field.TextField label="Name" maxLength={100} placeholder="Acme app" />}
        </form.AppField>

        <form.AppField name="scopes">
          {field => (
            <field.CheckboxGroupField
              label="Scopes"
              description="Give a key only what its caller needs."
              options={SCOPE_OPTIONS}
            />
          )}
        </form.AppField>
      </FormDialogBody>
    </Form>
  )
}

interface NewApiKeyButtonProps {
  workspace: Workspace
}

/** The page header's New API key button and the dialog it opens. */
export function NewApiKeyButton({ workspace }: NewApiKeyButtonProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button prefix={<PlusIcon />} onClick={() => setOpen(true)}>
        New API key…
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <ApiKeyForm workspace={workspace} />
        </DialogContent>
      </Dialog>
    </>
  )
}

interface ApiKeyRowProps {
  apiKey: ApiKey
  onRevoke: (apiKey: ApiKey) => void
}

function ApiKeyRow({ apiKey, onRevoke }: ApiKeyRowProps) {
  const isRevoked = apiKey.revokedAt !== null

  return (
    <SettingsListRow
      name={apiKey.name}
      className={isRevoked ? "opacity-60" : undefined}
      badges={
        <>
          <span className="font-mono text-ink-muted text-xs">
            {API_KEY_PREFIX}…{apiKey.keyHint}
          </span>
          {isRevoked ? (
            <Badge tone="danger" variant="outline" size="sm">
              Revoked
            </Badge>
          ) : (
            apiKey.scopes.map(scope => (
              <Badge key={scope} variant="outline" size="sm">
                {formatScope(scope)}
              </Badge>
            ))
          )}
        </>
      }
      detail={
        apiKey.revokedAt ? (
          <>
            Revoked <RelativeTime date={apiKey.revokedAt} />
          </>
        ) : (
          <>
            Created <RelativeTime date={apiKey.createdAt} /> ·{" "}
            {apiKey.lastUsedAt ? (
              <>
                Last used <RelativeTime date={apiKey.lastUsedAt} />
              </>
            ) : (
              "Never used"
            )}
          </>
        )
      }
      actions={
        !isRevoked && (
          <RowAction
            tooltip="Revoke"
            label={`Revoke API key: ${apiKey.name}`}
            icon={<DeleteIcon />}
            onClick={() => onRevoke(apiKey)}
          />
        )
      }
    />
  )
}

interface ApiKeysSectionProps {
  workspace: Workspace
}

/**
 * "API keys" in a workspace's settings: every key, revoked ones included, newest first. A
 * revoked key stays listed, so the log of who could call the API stays whole.
 */
export function ApiKeysSection({ workspace }: ApiKeysSectionProps) {
  const queryClient = useQueryClient()
  const [pendingRevoke, setPendingRevoke] = useState<ApiKey | null>(null)

  const keys = useQuery(
    orpc.apiKeys.list.queryOptions({
      input: { workspace: workspace.id },
      select: ({ data }) => data,
    }),
  )

  const revoke = useMutation(
    orpc.apiKeys.revoke.mutationOptions({
      onSuccess: async () => {
        await invalidateApiKeys(queryClient)
        toast.success("API key revoked")
      },
      onError: toastError,
    }),
  )

  return (
    <>
      <SettingsList
        query={keys}
        empty={
          <EmptyState
            size="sm"
            icon={<KeyIcon />}
            title="No API keys yet"
            description="Create one with New API key to send email from an app or an agent."
          />
        }
      >
        {apiKey => <ApiKeyRow key={apiKey.id} apiKey={apiKey} onRevoke={setPendingRevoke} />}
      </SettingsList>

      <ConfirmItemDialog
        item={pendingRevoke}
        title="Revoke this API key?"
        description={apiKey =>
          `Anything calling the API with “${apiKey.name}” stops working at once. This cannot be undone.`
        }
        action="Revoke API key"
        onClose={() => setPendingRevoke(null)}
        onConfirm={apiKey => revoke.mutateAsync({ workspace: workspace.id, id: apiKey.id })}
      />
    </>
  )
}
