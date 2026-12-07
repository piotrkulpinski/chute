import { QueryClient } from "@tanstack/react-query"
import { isRetryable } from "~/lib/api"

/** The one query cache the app renders from. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: isRetryable,
    },
  },
})
