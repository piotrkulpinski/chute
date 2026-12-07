import type { UseQueryResult } from "@tanstack/react-query"
import { Card } from "@underpin/ui/card"
import { ErrorState } from "@underpin/ui/error-state"
import { FormSection } from "@underpin/ui/form-section"
import { Skeleton } from "@underpin/ui/skeleton"
import { cn } from "@underpin/ui/variants"
import type { ReactNode } from "react"

// One entry per row standing in for a list still loading. Each draws its lines at a different
// length, so the stand-ins read as text.
const SKELETON_ROWS = [
  { name: "w-32", detail: "w-56" },
  { name: "w-24", detail: "w-44" },
  { name: "w-40", detail: "w-52" },
]

interface SettingsListRowProps {
  name: ReactNode
  /** Beside the name, or under it on a narrow row: badges, or a short id like a key's mask. */
  badges?: ReactNode
  /** The second line. */
  detail?: ReactNode
  /** The row's own action, a `RowAction`. */
  actions?: ReactNode
  className?: string
}

/** One entry of a settings list, such as an API key. */
export function SettingsListRow({
  name,
  badges,
  detail,
  actions,
  className,
}: SettingsListRowProps) {
  return (
    <div className={cn("flex items-center gap-3 py-4", className)}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
          <span className="max-w-full truncate font-medium text-sm">{name}</span>
          {badges && (
            <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">{badges}</span>
          )}
        </div>
        {detail && <div className="truncate text-ink-muted text-xs">{detail}</div>}
      </div>

      {actions && <div className="shrink-0">{actions}</div>}
    </div>
  )
}

/**
 * The rows of a list still loading, each built from `SettingsListRow` itself, so a stand-in is
 * exactly as tall as the row that replaces it.
 */
function SettingsListSkeleton() {
  return SKELETON_ROWS.map((widths, index) => (
    <SettingsListRow
      key={index}
      name={
        <Skeleton
          render={<span />}
          className={cn("inline-block h-3.5 align-middle", widths.name)}
        />
      }
      detail={
        <Skeleton
          render={<span />}
          className={cn("inline-block h-3 align-middle", widths.detail)}
        />
      }
      actions={<Skeleton className="h-7 w-7" />}
    />
  ))
}

interface SettingsListProps<T> {
  query: UseQueryResult<T[]>
  /** Shown in the card once the list has loaded with nothing in it. */
  empty: ReactNode
  /** One row per item, keyed by the caller. */
  children: (item: T) => ReactNode
}

/**
 * A settings page's list card: its loading, error and empty states, then its rows. An error
 * shows only while there is nothing to show, so a failed refetch keeps the rows on screen.
 */
export function SettingsList<T>({ query, empty, children }: SettingsListProps<T>) {
  return (
    <Card>
      <FormSection aria-busy={query.isLoading || undefined} className="py-1">
        {query.isLoading && <SettingsListSkeleton />}
        {query.error && !query.data && <ErrorState onRetry={() => query.refetch()} />}
        {query.data?.length === 0 && empty}
        {query.data?.map(children)}
      </FormSection>
    </Card>
  )
}
