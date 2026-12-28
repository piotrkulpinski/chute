import {
  type DeliverabilityMetric,
  formatRate,
  getSesAccountStaleAt,
  type RateLevel,
  SES_ACCOUNT_SYNC_MINUTES,
} from "@chute/core/deliverability"
import { Badge } from "@underpin/ui/badge"
import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { DetailRow } from "@underpin/ui/detail-row"
import { EmptyState } from "@underpin/ui/empty-state"
import { Heading } from "@underpin/ui/heading"
import { InfoIcon } from "@underpin/ui/icons"
import { InlineAction } from "@underpin/ui/inline-action"
import { Ping } from "@underpin/ui/ping"
import { Popover, PopoverContent, PopoverTrigger } from "@underpin/ui/popover"
import { RelativeTime } from "@underpin/ui/relative-time"
import { Skeleton } from "@underpin/ui/skeleton"
import { Stack } from "@underpin/ui/stack"
import type { Tone } from "@underpin/ui/tone"
import { cn } from "@underpin/ui/variants"
import { formatNumber } from "@underpin/utils"
import { type ReactNode, useEffect, useState } from "react"
import { MESSAGE_STREAMS, STREAM_OPTIONS } from "~/lib/messages"
import {
  ENFORCEMENT_STATUSES,
  formatThresholds,
  METRIC_LABELS,
  RATE_LEVEL_COPY,
  type SesAccount,
} from "~/lib/overview"

interface AccountDetailProps {
  label: ReactNode
  children: ReactNode
}

function AccountDetail({ label, children }: AccountDetailProps) {
  return (
    <DetailRow
      density="compact"
      className="flex-wrap items-center gap-x-2 gap-y-1 py-0"
      label={label}
      valueClassName="ms-auto text-end whitespace-normal wrap-anywhere"
    >
      {children}
    </DetailRow>
  )
}

interface AccountStatusProps {
  tone: Tone
  label: string
  children: ReactNode
}

function AccountStatus({ tone, label, children }: AccountStatusProps) {
  return (
    <AccountDetail
      label={
        <span className="flex items-center gap-2">
          <Ping tone={tone} size="sm" />
          {label}
        </span>
      }
    >
      <span className="text-ink">{children}</span>
    </AccountDetail>
  )
}

interface AccountRateProps {
  metric: DeliverabilityMetric
  rate: number | null
  level: RateLevel | null
}

function AccountRate({ metric, rate, level }: AccountRateProps) {
  return (
    <AccountDetail label={METRIC_LABELS[metric]}>
      <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
        {level && level !== "healthy" && (
          <Badge tone={RATE_LEVEL_COPY[level].tone} size="sm">
            {RATE_LEVEL_COPY[level].label}
          </Badge>
        )}
        {rate === null ? <span className="text-ink-muted">No data</span> : formatRate(rate)}
      </span>
    </AccountDetail>
  )
}

function useIsStale(checkedAt: Date) {
  const staleAt = getSesAccountStaleAt(checkedAt)
  const [now, setNow] = useState(Date.now)
  const stale = now >= staleAt

  useEffect(() => {
    if (stale) return
    const timer = setTimeout(() => setNow(Date.now()), staleAt - Date.now())
    return () => clearTimeout(timer)
  }, [stale, staleAt])

  return stale
}

interface AccountRowsProps {
  account: SesAccount
}

function AccountRows({ account }: AccountRowsProps) {
  const [open, setOpen] = useState(false)
  const stale = useIsStale(account.checkedAt)
  const name = MESSAGE_STREAMS[account.stream]
  const details = `${name} account details`
  const enforcement = ENFORCEMENT_STATUSES[account.enforcementStatus]

  return (
    <CardPanel className="py-4">
      <Stack className="justify-between gap-2">
        <Stack wrap={false} className="gap-1.5">
          <Heading as="h3" size="h6">
            {name}
          </Heading>
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
              render={<InlineAction touchTarget />}
              aria-label={details}
              className="-m-1.5 rounded-sm p-1.5 pointer-coarse:-mx-3 pointer-coarse:px-3"
              openOnHover
              onFocus={event => {
                if (event.currentTarget.matches(":focus-visible")) setOpen(true)
              }}
            >
              <InfoIcon className="size-4" />
            </PopoverTrigger>
            <PopoverContent aria-label={details} initialFocus={false} className="w-64 p-3 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium text-ink">{name}</span>
                <Badge tone="neutral" size="sm">
                  {account.region}
                </Badge>
              </div>
              <dl className="mt-2 grid gap-1.5 border-t pt-2">
                <AccountStatus tone={account.sendingEnabled ? "success" : "danger"} label="Sending">
                  {account.sendingEnabled ? "Enabled" : "Paused"}
                </AccountStatus>
                <AccountStatus tone={enforcement.tone} label="Reputation">
                  {enforcement.label}
                </AccountStatus>
                <AccountStatus
                  tone={account.productionAccessEnabled ? "success" : "warning"}
                  label="Access"
                >
                  {account.productionAccessEnabled ? "Production" : "Sandbox"}
                </AccountStatus>
              </dl>
              <div className="mt-2 grid gap-1.5 border-t pt-2 text-ink-muted">
                <p>
                  AWS measures the bounce and complaint rates over its own volume, so they differ
                  from each workspace’s.
                </p>
                <p>Bounces: {formatThresholds("bounce")}.</p>
                <p>Complaints: {formatThresholds("complaint")}.</p>
                {account.ratesMeasuredAt && (
                  <p>
                    Measured <RelativeTime date={account.ratesMeasuredAt} agoStyle="narrow" />
                  </p>
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t pt-2">
                <span
                  className={cn(
                    "flex items-center gap-2",
                    stale ? "text-warning" : "text-ink-muted",
                  )}
                >
                  {stale && <Ping tone="warning" size="sm" label="Out of date" />}
                  <span>
                    Checked <RelativeTime date={account.checkedAt} agoStyle="narrow" />
                  </span>
                </span>
                <span className="text-ink-muted">Every {SES_ACCOUNT_SYNC_MINUTES}m</span>
              </div>
            </PopoverContent>
          </Popover>
        </Stack>
        <Stack className="gap-1.5 empty:hidden">
          {stale && (
            <Badge tone="warning" size="sm">
              Out of date
            </Badge>
          )}
          {!account.sendingEnabled && (
            <Badge tone="danger" variant="solid" size="sm" dot>
              Paused
            </Badge>
          )}
          {account.enforcementStatus !== "healthy" && (
            <Badge tone={enforcement.tone} size="sm">
              {enforcement.label}
            </Badge>
          )}
          {!account.productionAccessEnabled && (
            <Badge tone="warning" size="sm">
              Sandbox
            </Badge>
          )}
        </Stack>
      </Stack>

      <dl className="mt-3 grid gap-1.5 text-copy">
        <AccountRate metric="bounce" rate={account.bounceRate} level={account.bounceLevel} />
        <AccountRate
          metric="complaint"
          rate={account.complaintRate}
          level={account.complaintLevel}
        />
        <AccountDetail label="Sent in 24 hours">
          {formatNumber(account.sentLast24Hours)}{" "}
          <span className="text-ink-muted">of {formatNumber(account.max24HourSend)}</span>
        </AccountDetail>
        <AccountDetail label="Rate limit">
          {formatNumber(account.maxSendRate)} <span className="text-ink-muted">per second</span>
        </AccountDetail>
      </dl>
    </CardPanel>
  )
}

interface AccountsCardProps {
  accounts: SesAccount[] | undefined
}

export function AccountsCard({ accounts }: AccountsCardProps) {
  return (
    <Card aria-busy={!accounts}>
      <CardHeader
        size="panel"
        title="SES accounts"
        description="Shared across workspaces, with the rates AWS judges each account by."
      />

      {!accounts &&
        STREAM_OPTIONS.map(({ value }) => (
          <CardPanel key={value} className="py-4">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="mt-3 h-4.5 w-full" />
            <Skeleton className="mt-1.5 h-4.5 w-full" />
            <Skeleton className="mt-1.5 h-4.5 w-full" />
            <Skeleton className="mt-1.5 h-4.5 w-full" />
          </CardPanel>
        ))}
      {accounts?.length === 0 && (
        <EmptyState
          className="border-t"
          size="sm"
          title="Not checked yet"
          description={`The first check runs within ${SES_ACCOUNT_SYNC_MINUTES} minutes of the API starting with an SES region set.`}
        />
      )}
      {accounts?.map(account => (
        <AccountRows key={account.stream} account={account} />
      ))}
    </Card>
  )
}
