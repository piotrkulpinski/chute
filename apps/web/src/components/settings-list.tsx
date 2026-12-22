import type { UseQueryResult } from "@tanstack/react-query"
import { ErrorState } from "@underpin/ui/error-state"
import {
  SettingsList as SharedSettingsList,
  SettingsListRow as SharedSettingsListRow,
  type SettingsListRowProps,
} from "@underpin/ui/settings-list"
import { cn } from "@underpin/ui/variants"
import type { ReactNode } from "react"

interface SettingsListProps<T> {
  query: UseQueryResult<T[]>
  empty: ReactNode
  children: (item: T) => ReactNode
}

export function SettingsList<T>({ query, empty, children }: SettingsListProps<T>) {
  return (
    <SharedSettingsList
      loading={query.isLoading}
      error={query.error && !query.data && <ErrorState onRetry={() => query.refetch()} />}
      empty={empty}
    >
      {query.data?.map(children)}
    </SharedSettingsList>
  )
}

// The name and its badges use different font sizes, so a shared baseline puts badges too low.
export function SettingsListRow({ className, ...props }: SettingsListRowProps) {
  return (
    <SharedSettingsListRow
      {...props}
      className={cn("[&_.items-baseline]:items-center", className)}
    />
  )
}
