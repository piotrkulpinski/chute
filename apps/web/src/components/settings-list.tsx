import type { UseQueryResult } from "@tanstack/react-query"
import { ErrorState } from "@underpin/ui/error-state"
import { SettingsList as SharedSettingsList } from "@underpin/ui/settings-list"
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
