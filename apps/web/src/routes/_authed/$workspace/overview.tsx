import { DEFAULT_OVERVIEW_PERIOD, formatRate, RATE_THRESHOLDS } from "@chute/core/deliverability"
import {
  keepPreviousData,
  type UseQueryResult,
  useQuery,
  useSuspenseQuery,
} from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Callout, CalloutText } from "@underpin/ui/callout"
import { ErrorState } from "@underpin/ui/error-state"
import { RangePicker } from "@underpin/ui/range-picker"
import { Skeleton } from "@underpin/ui/skeleton"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { AccountsCard } from "~/components/overview/accounts-card"
import { SendsChart } from "~/components/overview/sends-chart"
import { StreamCard } from "~/components/overview/stream-card"
import { MESSAGE_STREAMS } from "~/lib/messages"
import {
  getRateWarnings,
  METRIC_LABELS,
  type Overview,
  overviewQuery,
  overviewSearchSchema,
  PERIOD_OPTIONS,
} from "~/lib/overview"
import { useDocumentTitle } from "~/lib/title"
import { workspaceQuery } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/$workspace/overview")({
  validateSearch: overviewSearchSchema,
  component: OverviewPage,
})

interface RateCalloutProps {
  overview: Overview
}

/** The rates at or past AWS's review line, the one thing on the page that asks for action. */
function RateCallout({ overview }: RateCalloutProps) {
  const warnings = getRateWarnings(overview.streams)
  const [worst] = warnings
  if (!worst) return

  return (
    <Callout tone={worst.level === "pause" ? "danger" : "warning"}>
      {warnings.map(warning => {
        const { review, pause } = RATE_THRESHOLDS[warning.metric]
        const line =
          warning.level === "pause"
            ? `pause line of ${formatRate(pause)}`
            : `review line of ${formatRate(review)}`

        return (
          <CalloutText key={`${warning.stream}:${warning.metric}`}>
            The {MESSAGE_STREAMS[warning.stream].toLowerCase()}{" "}
            {METRIC_LABELS[warning.metric].toLowerCase()} is {formatRate(warning.rate)}, at or past
            AWS’s {line}.
          </CalloutText>
        )
      })}
    </Callout>
  )
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      <Skeleton className="h-80 w-full rounded-lg" />
      <Skeleton className="h-36 w-full rounded-lg" />
      <Skeleton className="h-36 w-full rounded-lg" />
    </div>
  )
}

interface OverviewContentProps {
  overview: UseQueryResult<Overview>
}

function OverviewContent({ overview }: OverviewContentProps) {
  if (overview.isPending) return <OverviewSkeleton />
  if (overview.isError) {
    return <ErrorState title="Couldn’t load the overview" onRetry={() => void overview.refetch()} />
  }

  return (
    <>
      <RateCallout overview={overview.data} />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <SendsChart overview={overview.data} />
        <AccountsCard accounts={overview.data.accounts} />
      </div>

      {overview.data.streams.map(stream => (
        <StreamCard key={stream.stream} stream={stream} />
      ))}
    </>
  )
}

function OverviewPage() {
  const { workspace: slug } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { data: workspace } = useSuspenseQuery(workspaceQuery(slug))
  const period = search.period ?? DEFAULT_OVERVIEW_PERIOD
  useDocumentTitle(`Overview · ${workspace.name}`)

  const overview = useQuery({
    ...overviewQuery(workspace.id, period),
    placeholderData: keepPreviousData,
  })

  return (
    <WorkspacePage
      title="Overview"
      description="Sends and the rates AWS judges each sending account by."
      actions={
        <RangePicker
          value={period}
          presets={[PERIOD_OPTIONS]}
          menuLabel="Period"
          onChange={value =>
            void navigate({
              search: { period: value === DEFAULT_OVERVIEW_PERIOD ? undefined : value },
              replace: true,
            })
          }
        />
      }
    >
      <OverviewContent overview={overview} />
    </WorkspacePage>
  )
}
