import "~/app.css"
import { PRODUCT_NAME } from "@chute/core/product"
import { QueryClientProvider } from "@tanstack/react-query"
import { createRouter, RouterProvider } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { NotFound } from "~/components/layout/not-found"
import { RouterError } from "~/components/layout/router-error"
import { queryClient } from "~/lib/query-client"
import { routeTree } from "~/routeTree.gen"

const router = createRouter({
  routeTree,
  context: { queryClient },
  // A link held for a moment runs its route's loader, so the page opens on data already in
  // hand. Stale time zero leaves freshness to the query cache.
  defaultPreload: "intent",
  defaultPreloadStaleTime: 0,
  defaultErrorComponent: RouterError,
  defaultNotFoundComponent: NotFound,
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}

// index.html carries no title, so the product name is written in one place.
document.title = PRODUCT_NAME

const root = document.getElementById("root")
if (!root) throw new Error("index.html has no #root element")

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
