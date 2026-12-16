import { Badge } from "@underpin/ui/badge"
import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { DetailRow } from "@underpin/ui/detail-row"
import { EmptyState } from "@underpin/ui/empty-state"
import { Heading } from "@underpin/ui/heading"
import type { IconComponent } from "@underpin/ui/icon"
import { InfoIcon, KeyIcon, RefreshIcon } from "@underpin/ui/icons"
import { InlineAction } from "@underpin/ui/inline-action"
import { Popover, PopoverContent, PopoverTrigger } from "@underpin/ui/popover"
import { RelativeTime } from "@underpin/ui/relative-time"
import { Skeleton } from "@underpin/ui/skeleton"
import { Stack } from "@underpin/ui/stack"
import { formatNumber } from "@underpin/utils"
import { type ReactNode, useState } from "react"
import { ClockIcon, PaperPlaneIcon, RegionIcon, ReputationIcon } from "~/lib/icons"
import { MESSAGE_STREAMS, STREAM_OPTIONS } from "~/lib/messages"
import { ENFORCEMENT_STATUSES, type SesAccount } from "~/lib/overview"

interface AccountDetailProps {
  icon?: IconComponent
  label: string
  children: ReactNode
}

function AccountDetail({ icon: Icon, label, children }: AccountDetailProps) {
  return (
    <DetailRow
      density="compact"
      className="flex-wrap items-center gap-x-2 gap-y-1 py-0"
      label={
        Icon ? (
          <span className="flex items-center gap-1.5">
            <Icon className="size-3.5" />
            {label}
          </span>
        ) : (
          label
        )
      }
      valueClassName="ms-auto text-end whitespace-normal wrap-anywhere"
    >
      {children}
    </DetailRow>
  )
}

interface AccountRowsProps {
  account: SesAccount
}

function AccountRows({ account }: AccountRowsProps) {
  const [open, setOpen] = useState(false)
  const name = MESSAGE_STREAMS[account.stream]
  const details = `${name} account details`
  const enforcement = ENFORCEMENT_STATUSES[account.enforcementStatus]
  const sending = (
    <Badge tone={account.sendingEnabled ? "success" : "danger"} size="sm" dot>
      {account.sendingEnabled ? "Enabled" : "Paused"}
    </Badge>
  )
  const reputation = (
    <Badge tone={enforcement.tone} size="sm">
      {enforcement.label}
    </Badge>
  )
  const sandbox = (
    <Badge tone="warning" size="sm">
      Sandbox
    </Badge>
  )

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
            <PopoverContent aria-label={details} initialFocus={false} className="p-3 text-xs">
              <dl className="grid gap-1.5">
                <AccountDetail icon={PaperPlaneIcon} label="Sending">
                  {sending}
                </AccountDetail>
                <AccountDetail icon={ReputationIcon} label="Reputation">
                  {reputation}
                </AccountDetail>
                <AccountDetail icon={KeyIcon} label="Access">
                  {account.productionAccessEnabled ? "Production" : sandbox}
                </AccountDetail>
              </dl>
              <dl className="mt-2 grid gap-1.5 border-t pt-2">
                <AccountDetail icon={RegionIcon} label="Region">
                  {account.region}
                </AccountDetail>
                <AccountDetail icon={ClockIcon} label="Last check">
                  <RelativeTime date={account.checkedAt} />
                </AccountDetail>
                <AccountDetail icon={RefreshIcon} label="Frequency">
                  Every 15 minutes
                </AccountDetail>
              </dl>
            </PopoverContent>
          </Popover>
        </Stack>
        <Stack className="gap-1.5 empty:hidden">
          {!account.sendingEnabled && sending}
          {account.enforcementStatus !== "healthy" && reputation}
          {!account.productionAccessEnabled && sandbox}
        </Stack>
      </Stack>

      <dl className="mt-3 grid gap-1.5 text-copy">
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
        description="Each account is shared across workspaces."
      />

      {!accounts &&
        STREAM_OPTIONS.map(({ value }) => (
          <CardPanel key={value} className="py-4">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="mt-3 h-4.5 w-full" />
            <Skeleton className="mt-1.5 h-4.5 w-full" />
          </CardPanel>
        ))}
      {accounts?.length === 0 && (
        <CardPanel className="py-6">
          <EmptyState
            size="sm"
            title="Not checked yet"
            description="The first check runs within 15 minutes of the API starting with an SES region set."
          />
        </CardPanel>
      )}
      {accounts?.map(account => (
        <AccountRows key={account.stream} account={account} />
      ))}
    </Card>
  )
}
