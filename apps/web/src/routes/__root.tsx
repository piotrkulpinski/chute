import type { QueryClient } from "@tanstack/react-query"
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router"
import { Toaster } from "@underpin/ui/toaster"
import { TooltipProvider } from "@underpin/ui/tooltip"

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: RootRoute,
})

function RootRoute() {
  return (
    // One tooltip group for the whole app, so the next tooltip opens at once while the pointer
    // moves on to a neighbouring control.
    <TooltipProvider delay={250} closeDelay={0} timeout={1000}>
      <Outlet />
      <Toaster />
    </TooltipProvider>
  )
}
