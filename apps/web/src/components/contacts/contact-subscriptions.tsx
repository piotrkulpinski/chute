import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { DisabledReason } from "@underpin/ui/disabled-reason"
import { EmptyState } from "@underpin/ui/empty-state"
import { ErrorState } from "@underpin/ui/error-state"
import { RelativeTime } from "@underpin/ui/relative-time"
import { Skeleton } from "@underpin/ui/skeleton"
import { Switch } from "@underpin/ui/switch"
import { toast } from "sonner"
import { SettingsListRow } from "~/components/settings-list"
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
      Changed {SOURCE_LABELS[source]} <RelativeTime date={changedAt} agoStyle="narrow" />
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
    <Card aria-busy={subscriptions.isLoading}>
      <CardHeader size="panel" title="Subscriptions" description="Email preferences by topic." />

      {subscriptions.isLoading && (
        <CardPanel>
          <Skeleton className="h-16 w-full" />
        </CardPanel>
      )}
      {subscriptions.error && !subscriptions.data && (
        <ErrorState className="border-t" onRetry={() => subscriptions.refetch()} />
      )}
      {subscriptions.data?.length === 0 && (
        <EmptyState
          className="border-t"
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
        <CardPanel render={<ul />} className="divide-y py-0">
          {subscriptions.data.map(subscription => {
            const reason = subscription.isSubscribed ? undefined : optedOutReason

            return (
              <li key={subscription.topic.id}>
                <SettingsListRow
                  name={subscription.topic.name}
                  detail={<SubscriptionDetail subscription={subscription} />}
                  actions={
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
                  }
                />
              </li>
            )
          })}
        </CardPanel>
      )}
    </Card>
  )
}
