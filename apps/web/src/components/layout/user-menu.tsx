import { ChevronsUpDownIcon, LogoutIcon } from "@underpin/ui/icons"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@underpin/ui/menu"
import { NavButton, NavButtonSkeleton, NavIdentity } from "@underpin/ui/nav-button"
import { ThemeSelect } from "@underpin/ui/theme"
import { useGuardedAction } from "@underpin/ui/unsaved-changes"
import { useSession, useSignOut } from "~/lib/auth"
import { toastError } from "~/lib/toast"

/** The account menu behind the rail's user row: who is signed in, the theme and sign out. */
export function UserMenu() {
  const { data: session } = useSession()
  const signOut = useSignOut()
  const guard = useGuardedAction()

  if (!session?.user) return <NavButtonSkeleton />

  const { name, email, image } = session.user

  return (
    <Menu>
      <MenuTrigger
        render={
          <NavButton
            label={name}
            avatar={image ?? undefined}
            suffix={<ChevronsUpDownIcon className="text-ink-muted" />}
          />
        }
      />

      <MenuContent align="start" side="top" className="min-w-(--anchor-width)">
        <NavIdentity className="gap-0.5 p-2" name={name} detail={email} />

        <MenuSeparator />

        {/* A control, not a command: it stays out of the menu's item list, so arrow keys skip
            it and picking a theme leaves the menu open. */}
        <div className="flex items-center justify-between gap-2 px-2 py-0.5 text-control text-ink-secondary">
          Theme
          <ThemeSelect compact />
        </div>

        <MenuSeparator />

        <MenuItem
          onClick={() =>
            guard(signOut, {
              description: "Signing out will discard your edits.",
              action: "Discard and sign out",
              onError: toastError,
            })
          }
        >
          <LogoutIcon />
          Sign out
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}
