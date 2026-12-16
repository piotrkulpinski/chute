import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { EmptyState } from "@underpin/ui/empty-state"
import { Skeleton } from "@underpin/ui/skeleton"
import { TimeSeriesChart, TimeSeriesChartSkeleton } from "@underpin/ui/time-series-chart"
import { formatDate, formatNumber } from "@underpin/utils"
import { MESSAGE_STREAMS } from "~/lib/messages"
import type { Overview } from "~/lib/overview"

const STREAM_COLORS = {
  transactional: "var(--color-chart-1)",
  marketing: "var(--color-chart-2)",
}

// The days are UTC days, so every date reads in UTC.
const UTC = { timeZone: "UTC" }

function formatTick(value: number) {
  return formatNumber(value, { notation: "compact" })
}

interface SendsChartProps {
  overview: Overview | undefined
}

export function SendsChart({ overview }: SendsChartProps) {
  const streams = overview?.streams.filter(stream => stream.sends > 0) ?? []
  const days = overview?.streams[0]?.daily ?? []

  const data = days.map(({ day }, index) => ({
    date: day,
    value: 0,
    values: Object.fromEntries(
      streams.map(stream => [stream.stream, stream.daily[index]?.sends ?? 0]),
    ),
    // Today is still running, so its figures read low.
    partial: index === days.length - 1,
  }))

  return (
    <Card aria-busy={!overview}>
      <CardHeader
        size="panel"
        title="Sends per day"
        description="Every email SES accepted, by the UTC day it was sent."
      />
      <CardPanel>
        <div className="grid min-h-[calc(256px+1.75rem)] content-center">
          {/* Both the data and the lazy chart show an aria-hidden plot skeleton without a legend. */}
          <Skeleton className="mb-3 hidden h-4 w-48 max-w-full has-[+_[aria-hidden=true]]:block" />
          {!overview ? (
            <TimeSeriesChartSkeleton />
          ) : streams.length === 0 ? (
            <EmptyState
              title="Nothing sent in this period"
              description="Sends show here once an app sends email through this workspace."
              className="justify-center"
            />
          ) : (
            <TimeSeriesChart
              data={data}
              label="Sends per day"
              series={streams.map(stream => ({
                key: stream.stream,
                label: MESSAGE_STREAMS[stream.stream],
                color: STREAM_COLORS[stream.stream],
              }))}
              curve="linear"
              formatTick={formatTick}
              formatValue={value => formatNumber(value)}
              formatDate={date => formatDate(date, { month: "short", day: "numeric", ...UTC })}
              formatTooltipDate={date => formatDate(date, { dateStyle: "long", ...UTC })}
            />
          )}
        </div>
      </CardPanel>
    </Card>
  )
}
