import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import { RootLayout } from "~/components/layout/root-layout"
import { readSession } from "~/lib/auth"

export const Route = createFileRoute("/_authed")({
  beforeLoad: async ({ location }) => {
    const { data: session, error } = await readSession()

    // Better Auth resolves a 429 or a 500 as `{ data: null, error }`, so only a read that
    // answered with no session sends the reader to sign in. A failed read leaves the RPCs'
    // own 401s to say so.
    if (!session && !error) {
      throw redirect({ to: "/login", search: { redirect: location.href } })
    }

    // A session from a password alone reaches no RPC: it serves only to set up two-factor sign-in.
    if (session && !session.user.twoFactorEnabled) {
      throw redirect({ to: "/two-factor", search: { redirect: location.href } })
    }
  },
  component: AuthedLayout,
})

function AuthedLayout() {
  return (
    <RootLayout>
      <Outlet />
    </RootLayout>
  )
}
