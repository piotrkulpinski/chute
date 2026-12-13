import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Card, CardHeader } from "@underpin/ui/card"
import { DisabledReason } from "@underpin/ui/disabled-reason"
import { EmptyState } from "@underpin/ui/empty-state"
import { ErrorState } from "@underpin/ui/error-state"
import { RelativeTime } from "@underpin/ui/relative-time"
import { Skeleton } from "@underpin/ui/skeleton"
import { Switch } from "@underpin/ui/switch"
import { toast } from "sonner"
import { orpc } from "~/lib/api"
import type { Contact } from "~/lib/contacts"
import { TopicsIcon } from "~/lib/icons"
import { toastError } from "~/lib/toast"
import { type Subscription, subscriptionsQuery } from "~/lib/topics"
import type { Workspace } from "~/lib/workspaces"

const SOURCE_LABELS = {
  api: "by an app",
  person: "in the web app",
  complaint: "by a spam complaint",
  confirmation: "by confirming a signup",
  one_click: "by one-click unsubscribe",
  preferences: "on the preferences page",
} as const satisfies Record<NonNullable<Subscription["source"]>, string>

// Why the switch cannot turn a topic on, by the contact's status. Only the contact can lift it.
const OPTED_OUT_REASONS: Partial<Record<Contact["status"], string>> = {
  complained: "This contact reported an email as spam. Only the contact can subscribe again.",
  unsubscribed: "This contact unsubscribed from everything. Only the contact can subscribe again.",
}

interface SubscriptionDetailProps {
  subscription: Subscription
}

/** The line under a topic: its default, or who changed the choice and when. */
function SubscriptionDetail({ subscription }: SubscriptionDetailProps) {
  const { topic, source, changedAt } = subscription
  if (!source || !changedAt) {
    return topic.defaultSubscribed ? "On by default" : "Opt-in, never turned on"
  }

  return (
    <>
      Changed {SOURCE_LABELS[source]} <RelativeTime date={changedAt} />
    </>
  )
}

interface ContactSubscriptionsProps {
  workspace: Pick<Workspace, "id" | "slug">
  contact: Contact
}

/** The contact's choice for every topic, each with a switch that changes it. */
export function ContactSubscriptions({ workspace, contact }: ContactSubscriptionsProps) {
  const queryClient = useQueryClient()
  const subscriptions = useQuery(subscriptionsQuery(workspace.id, contact.id))
  const optedOutReason = OPTED_OUT_REASONS[contact.status]

  const update = useMutation(
    orpc.subscriptions.update.mutationOptions({
      onSuccess: async (_result, { subscriptions: [change] }) => {
        await queryClient.invalidateQueries({ queryKey: orpc.subscriptions.key() })
        toast.success(change?.status === "subscribed" ? "Subscribed" : "Unsubscribed")
      },
      onError: toastError,
    }),
  )

  function setSubscribed(subscription: Subscription, isSubscribed: boolean) {
    update.mutate({
      workspace: workspace.id,
      contact: contact.id,
      subscriptions: [
        { topic: subscription.topic.key, status: isSubscribed ? "subscribed" : "unsubscribed" },
      ],
    })
  }

  return (
    <Card>
      <CardHeader
        size="panel"
        title="Subscriptions"
        description="Whether a send that names the topic reaches this contact."
      />

      <div
        className="px-(--card-inset) pb-4"
        aria-busy={subscriptions.isLoading ? true : undefined}
      >
        {subscriptions.isLoading && <Skeleton className="h-16 w-full" />}
        {subscriptions.error && !subscriptions.data && (
          <ErrorState onRetry={() => subscriptions.refetch()} />
        )}
        {subscriptions.data?.length === 0 && (
          <EmptyState
            size="sm"
            icon={<TopicsIcon />}
            title="No topics yet"
            description={
              <>
                Add topics in{" "}
                <Link
                  to="/$workspace/settings/$section"
                  params={{ workspace: workspace.slug, section: "topics" }}
                  className="underline"
                >
                  Settings
                </Link>{" "}
                to let contacts choose what they get.
              </>
            }
          />
        )}

        {subscriptions.data && subscriptions.data.length > 0 && (
          <ul className="flex flex-col">
            {subscriptions.data.map(subscription => {
              const reason = subscription.isSubscribed ? undefined : optedOutReason

              return (
                <li
                  key={subscription.topic.id}
                  className="flex items-center justify-between gap-4 border-t py-3 first:border-t-0"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate font-medium text-sm">{subscription.topic.name}</span>
                    <span className="truncate text-ink-muted text-xs">
                      <SubscriptionDetail subscription={subscription} />
                    </span>
                  </div>
                  <DisabledReason reason={reason}>
                    <Switch
                      aria-label={`Subscribed to ${subscription.topic.name}`}
                      checked={subscription.isSubscribed}
                      disabled={update.isPending}
                      onCheckedChange={checked => {
                        if (reason) return
                        setSubscribed(subscription, checked)
                      }}
                    />
                  </DisabledReason>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Card>
  )
}
