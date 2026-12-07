import { type ErrorComponentProps, useRouter } from "@tanstack/react-router"
import { ErrorState } from "@underpin/ui/error-state"

/** The route tree's error boundary: a page-sized failure with a retry, never a white screen. */
export function RouterError({ reset }: ErrorComponentProps) {
  const router = useRouter()

  function retry() {
    reset()
    void router.invalidate()
  }

  return (
    <ErrorState
      variant="page"
      description="Try again, or reload the page if it keeps failing."
      onRetry={retry}
    />
  )
}
