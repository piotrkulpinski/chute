import { PRODUCT_NAME } from "@chute/core/product"
import { createFileRoute, Outlet } from "@tanstack/react-router"
import { AuthPage } from "@underpin/ui/auth-card"
import { MailIcon } from "@underpin/ui/icons"

export const Route = createFileRoute("/_public")({
  component: PublicLayout,
})

function PublicLayout() {
  return (
    <AuthPage
      logo={
        <span className="flex items-center gap-2 font-medium text-ink text-lg">
          <MailIcon className="size-5" />
          {PRODUCT_NAME}
        </span>
      }
    >
      <Outlet />
    </AuthPage>
  )
}
