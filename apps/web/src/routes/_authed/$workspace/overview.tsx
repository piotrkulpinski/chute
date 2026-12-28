import { DEFAULT_OVERVIEW_PERIOD, formatRate, RATE_THRESHOLDS } from "@chute/core/deliverability"
import { keepPreviousData, type UseQueryResult, useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Callout, CalloutText } from "@underpin/ui/callout"
import { ErrorState } from "@underpin/ui/error-state"
import { RangePicker } from "@underpin/ui/range-picker"
import { RelativeTime } from "@underpin/ui/relative-time"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { AccountsCard } from "~/components/overview/accounts-card"
import { SendsChart } from "~/components/overview/sends-chart"
import { StreamCard } from "~/components/overview/stream-card"
import { MESSAGE_STREAMS, STREAM_OPTIONS } from "~/lib/messages"
import {
  getRateWarnings,
  METRIC_LABELS,
  type Overview,
  overviewQuery,
  overviewSearchSchema,
  PERIOD_OPTIONS,
} from "~/lib/overview"
import { useWorkspace, useWorkspaceTitle } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/$workspace/overview")({
  validateSearch: overviewSearchSchema,
  component: OverviewPage,
})

interface RateCalloutProps {
  overview: Overview
}

function RateCallout({ overview }: RateCalloutProps) {
  const warnings = getRateWarnings(overview.accounts)
  const [worst] = warnings
  if (!worst) return

  return (
    <Callout tone={worst.level === "pause" ? "danger" : "warning"}>
      {warnings.map(warning => {
        const { review, pause } = RATE_THRESHOLDS[warning.metric]
        const line =
          warning.level === "pause"
            ? `pause line near ${formatRate(pause)}`
            : `review line near ${formatRate(review)}`

        return (
          <CalloutText key={`${warning.stream}:${warning.metric}`}>
            AWS puts the {MESSAGE_STREAMS[warning.stream].toLowerCase()} SES account’s{" "}
            {METRIC_LABELS[warning.metric].toLowerCase()} at {formatRate(warning.rate)}, at or past
            the {line}
            {warning.measuredAt && (
              <>
                , measured <RelativeTime date={warning.measuredAt} />
              </>
            )}
            .
          </CalloutText>
        )
      })}
    </Callout>
  )
}

interface OverviewContentProps {
  overview: UseQueryResult<Overview>
}

function OverviewContent({ overview }: OverviewContentProps) {
  if (overview.isError) {
    return <ErrorState title="Couldn’t load the overview" onRetry={() => void overview.refetch()} />
  }

  return (
    <>
      {overview.data && <RateCallout overview={overview.data} />}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <SendsChart overview={overview.data} />
        <AccountsCard accounts={overview.data?.accounts} />
      </div>

      {STREAM_OPTIONS.map(({ value }) => (
        <StreamCard
          key={value}
          stream={value}
          metrics={overview.data?.streams.find(item => item.stream === value)}
        />
      ))}
    </>
  )
}

function OverviewPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const workspace = useWorkspace()
  const period = search.period ?? DEFAULT_OVERVIEW_PERIOD
  useWorkspaceTitle("Overview")

  const overview = useQuery({
    ...overviewQuery(workspace.id, period),
    placeholderData: keepPreviousData,
  })

  return (
    <WorkspacePage
      title="Overview"
      description="Sends, deliveries, hard bounces and complaints per stream."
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
