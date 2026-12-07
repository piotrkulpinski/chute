import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { EmptyState } from "@underpin/ui/empty-state"
import { TimeSeriesChart } from "@underpin/ui/time-series-chart"
import { formatDate, formatNumber } from "@underpin/utils"
import { MESSAGE_STREAMS } from "~/lib/messages"
import type { Overview } from "~/lib/overview"

interface SendsChartProps {
  overview: Overview
}

// The days are UTC days, so every date reads in UTC.
const UTC = { timeZone: "UTC" }

function formatTick(value: number) {
  return formatNumber(value, { notation: "compact" })
}

/** Sends per day over the period, one line per stream that sent anything. */
export function SendsChart({ overview }: SendsChartProps) {
  const streams = overview.streams.filter(stream => stream.sends > 0)
  const days = overview.streams[0]?.daily ?? []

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
    <Card>
      <CardHeader
        size="panel"
        title="Sends per day"
        description="Every email SES accepted, by the UTC day it was sent."
        className="px-5 pt-4"
      />
      <CardPanel className="border-t-0">
        {streams.length === 0 ? (
          <EmptyState
            title="Nothing sent in this period"
            description="Sends show here once an app sends email through this workspace."
            className="h-64 justify-center"
          />
        ) : (
          <TimeSeriesChart
            data={data}
            label="Sends per day"
            series={streams.map(stream => ({
              key: stream.stream,
              label: MESSAGE_STREAMS[stream.stream],
            }))}
            curve="linear"
            formatTick={formatTick}
            formatValue={value => formatNumber(value)}
            formatDate={date => formatDate(date, { month: "short", day: "numeric", ...UTC })}
            formatTooltipDate={date => formatDate(date, { dateStyle: "long", ...UTC })}
          />
        )}
      </CardPanel>
    </Card>
  )
}
