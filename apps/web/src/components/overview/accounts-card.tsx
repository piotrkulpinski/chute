import { Badge } from "@underpin/ui/badge"
import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { DetailRow } from "@underpin/ui/detail-row"
import { EmptyState } from "@underpin/ui/empty-state"
import { RelativeTime } from "@underpin/ui/relative-time"
import { formatNumber } from "@underpin/utils"
import { MESSAGE_STREAMS } from "~/lib/messages"
import { ENFORCEMENT_STATUSES, type SesAccount } from "~/lib/overview"

interface AccountRowsProps {
  account: SesAccount
}

/** One account's sending status, enforcement status and quota, as SES last answered. */
function AccountRows({ account }: AccountRowsProps) {
  const enforcement = ENFORCEMENT_STATUSES[account.enforcementStatus]

  return (
    <CardPanel className="py-3">
      <div className="flex flex-col gap-0.5 pb-1">
        <span className="font-medium text-sm">{MESSAGE_STREAMS[account.stream]}</span>
        <span className="text-ink-muted text-xs">
          {account.region}, checked <RelativeTime date={account.checkedAt} />
        </span>
      </div>

      <dl className="divide-y">
        <DetailRow density="compact" label="Sending">
          <Badge tone={account.sendingEnabled ? "success" : "danger"} size="sm" dot>
            {account.sendingEnabled ? "Enabled" : "Paused"}
          </Badge>
        </DetailRow>
        <DetailRow density="compact" label="Reputation">
          <Badge tone={enforcement.tone} size="sm" dot>
            {enforcement.label}
          </Badge>
        </DetailRow>
        <DetailRow density="compact" label="Sent in 24 hours">
          {formatNumber(account.sentLast24Hours)} of {formatNumber(account.max24HourSend)}
        </DetailRow>
        <DetailRow density="compact" label="Send rate">
          {formatNumber(account.maxSendRate)} per second
        </DetailRow>
        {!account.productionAccessEnabled && (
          <DetailRow density="compact" label="Access">
            <Badge tone="warning" size="sm" dot>
              Sandbox
            </Badge>
          </DetailRow>
        )}
      </dl>
    </CardPanel>
  )
}

interface AccountsCardProps {
  accounts: SesAccount[]
}

/** The SES account behind each stream, which every workspace on that stream shares. */
export function AccountsCard({ accounts }: AccountsCardProps) {
  return (
    <Card>
      <CardHeader
        size="panel"
        title="SES accounts"
        description="Shared by every workspace on the stream. Checked every 15 minutes."
      />

      {accounts.length === 0 ? (
        <CardPanel className="py-6">
          <EmptyState
            size="sm"
            title="Not checked yet"
            description="The first check runs within 15 minutes of the API starting with an SES region set."
          />
        </CardPanel>
      ) : (
        accounts.map(account => <AccountRows key={account.stream} account={account} />)
      )}
    </Card>
  )
}
