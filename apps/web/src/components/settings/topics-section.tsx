import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { Dialog, DialogContent, useDialogValue } from "@underpin/ui/dialog"
import { EmptyState } from "@underpin/ui/empty-state"
import { Form } from "@underpin/ui/form"
import { useState } from "react"
import { toast } from "sonner"
import { FormDialogBody } from "~/components/form-dialog-body"
import { RowAction } from "~/components/row-action"
import { SettingsList, SettingsListRow } from "~/components/settings-list"
import { orpc } from "~/lib/api"
import { submit, useAppForm } from "~/lib/forms"
import { DeleteIcon, EditIcon, PlusIcon, TopicsIcon } from "~/lib/icons"
import { toastError } from "~/lib/toast"
import {
  editTopicSchema,
  formatTopicKey,
  invalidateTopics,
  newTopicSchema,
  TOPIC_KIND_LABELS,
  type Topic,
  topicsQuery,
} from "~/lib/topics"
import type { Workspace } from "~/lib/workspaces"

interface NewTopicFormProps {
  workspace: Workspace
  onDone: () => void
}

/**
 * The New topic dialog's body. The key follows the name until it is edited, and only a
 * notification topic offers to count everyone in, since marketing email needs consent first.
 */
function NewTopicForm({ workspace, onDone }: NewTopicFormProps) {
  const queryClient = useQueryClient()
  const create = useMutation(
    orpc.topics.create.mutationOptions({ onSuccess: () => invalidateTopics(queryClient) }),
  )

  const form = useAppForm({
    defaultValues: {
      name: "",
      key: "",
      kind: "notification",
      description: "",
      defaultSubscribed: false,
    },
    validators: { onDynamic: newTopicSchema },
    onSubmit: async ({ value, formApi }) => {
      const input = newTopicSchema.parse(value)
      const created = await submit(
        formApi,
        () =>
          create.mutateAsync({
            workspace: workspace.id,
            name: input.name,
            key: input.key,
            kind: input.kind,
            // An empty description field means the topic has none.
            description: input.description || undefined,
            defaultSubscribed: input.kind === "notification" && input.defaultSubscribed,
          }),
        { conflictField: "key" },
      )
      if (!created) return

      toast.success("Topic added")
      onDone()
    },
  })

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title="New topic"
        description="A kind of email contacts can choose to get. Its key, kind and default stay fixed once added."
        submit={<form.SubmitButton>Add topic</form.SubmitButton>}
      >
        <form.AppField
          name="name"
          listeners={{
            onChange: ({ value }) => {
              if (form.getFieldMeta("key")?.isDirty) return
              form.setFieldValue("key", formatTopicKey(value), { dontUpdateMeta: true })
            },
          }}
        >
          {field => <field.TextField label="Name" maxLength={100} placeholder="Weekly report" />}
        </form.AppField>

        <form.AppField name="key">
          {field => (
            <field.TextField
              label="Key"
              description="The name an app passes as the topic of a send."
              maxLength={64}
              placeholder="weekly-report"
              className="font-mono"
            />
          )}
        </form.AppField>

        <form.AppField name="kind">
          {field => <field.SelectField label="Kind" items={TOPIC_KIND_LABELS} />}
        </form.AppField>

        <form.Subscribe selector={state => state.values.kind}>
          {kind =>
            kind === "notification" && (
              <form.AppField name="defaultSubscribed">
                {field => (
                  <field.SwitchField
                    label="On by default"
                    description="Contacts get it until they turn it off. Off, they must turn it on first."
                  />
                )}
              </form.AppField>
            )
          }
        </form.Subscribe>

        <form.AppField name="description">
          {field => (
            <field.TextareaField
              label="Description"
              description="Optional. What the email holds, as a contact reads it."
              rows={2}
            />
          )}
        </form.AppField>
      </FormDialogBody>
    </Form>
  )
}

interface NewTopicButtonProps {
  workspace: Workspace
}

/** The page header's New topic button and the dialog it opens. */
export function NewTopicButton({ workspace }: NewTopicButtonProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button prefix={<PlusIcon />} onClick={() => setOpen(true)}>
        New topic…
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <NewTopicForm workspace={workspace} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  )
}

interface EditTopicFormProps {
  workspace: Workspace
  topic: Topic
  onDone: () => void
}

/** The Edit topic dialog's body: the name and the description. */
function EditTopicForm({ workspace, topic, onDone }: EditTopicFormProps) {
  const queryClient = useQueryClient()
  const update = useMutation(
    orpc.topics.update.mutationOptions({ onSuccess: () => invalidateTopics(queryClient) }),
  )

  const form = useAppForm({
    defaultValues: { name: topic.name, description: topic.description ?? "" },
    validators: { onDynamic: editTopicSchema },
    onSubmit: async ({ value, formApi }) => {
      const input = editTopicSchema.parse(value)
      const saved = await submit(formApi, () =>
        update.mutateAsync({
          workspace: workspace.id,
          id: topic.id,
          name: input.name,
          // An empty description field clears the description.
          description: input.description || null,
        }),
      )
      if (!saved) return

      toast.success("Topic saved")
      onDone()
    },
  })

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title={`Edit ${topic.name}`}
        description="The key, kind and default stay fixed, since apps and contacts' choices depend on them."
        submit={<form.SubmitButton>Save topic</form.SubmitButton>}
      >
        <form.AppField name="name">
          {field => <field.TextField label="Name" maxLength={100} />}
        </form.AppField>

        <form.AppField name="description">
          {field => <field.TextareaField label="Description" rows={2} />}
        </form.AppField>
      </FormDialogBody>
    </Form>
  )
}

interface TopicRowProps {
  topic: Topic
  onEdit: (topic: Topic) => void
  onDelete: (topic: Topic) => void
}

function TopicRow({ topic, onEdit, onDelete }: TopicRowProps) {
  return (
    <SettingsListRow
      name={topic.name}
      badges={
        <>
          <span className="font-mono text-ink-muted text-xs">{topic.key}</span>
          <Badge variant="outline" size="sm">
            {TOPIC_KIND_LABELS[topic.kind]}
          </Badge>
          <Badge variant="outline" size="sm">
            {topic.defaultSubscribed ? "On by default" : "Opt-in"}
          </Badge>
        </>
      }
      detail={topic.description ?? undefined}
      actions={
        <div className="flex gap-1.5">
          <RowAction
            tooltip="Edit"
            label={`Edit topic: ${topic.name}`}
            icon={<EditIcon />}
            onClick={() => onEdit(topic)}
          />
          <RowAction
            tooltip="Delete"
            label={`Delete topic: ${topic.name}`}
            icon={<DeleteIcon />}
            onClick={() => onDelete(topic)}
          />
        </div>
      }
    />
  )
}

interface TopicsSectionProps {
  workspace: Workspace
}

/** "Topics" in a workspace's settings: the kinds of email contacts subscribe to. */
export function TopicsSection({ workspace }: TopicsSectionProps) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<Topic | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Topic | null>(null)
  const shownEditing = useDialogValue(editing)
  const topics = useQuery(topicsQuery(workspace.id))

  const remove = useMutation(
    orpc.topics.delete.mutationOptions({
      onSuccess: async () => {
        await invalidateTopics(queryClient)
        toast.success("Topic deleted")
      },
      onError: toastError,
    }),
  )

  return (
    <>
      <SettingsList
        query={topics}
        empty={
          <EmptyState
            size="sm"
            icon={<TopicsIcon />}
            title="No topics yet"
            description="Add one with New topic, such as a newsletter or a weekly report."
          />
        }
      >
        {topic => (
          <TopicRow key={topic.id} topic={topic} onEdit={setEditing} onDelete={setPendingDelete} />
        )}
      </SettingsList>

      <Dialog open={editing !== null} onOpenChange={open => !open && setEditing(null)}>
        <DialogContent>
          {shownEditing && (
            <EditTopicForm
              key={shownEditing.id}
              workspace={workspace}
              topic={shownEditing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmItemDialog
        item={pendingDelete}
        title="Delete this topic?"
        description={topic =>
          `A send naming “${topic.key}” fails from now on. Contacts' choices are kept, and no new topic can use the key “${topic.key}”. This cannot be undone.`
        }
        action="Delete topic"
        onClose={() => setPendingDelete(null)}
        onConfirm={topic => remove.mutateAsync({ workspace: workspace.id, id: topic.id })}
      />
    </>
  )
}
