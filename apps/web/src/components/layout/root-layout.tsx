import { useBlocker, useLocation } from "@tanstack/react-router"
import { ConfirmDialog } from "@underpin/ui/confirm-dialog"
import { RailBottom, RailTop, Shell } from "@underpin/ui/shell"
import { type ReactNode, useState } from "react"
import { SidebarNav } from "~/components/layout/sidebar-nav"
import { UserMenu } from "~/components/layout/user-menu"
import { WorkspaceMenu } from "~/components/layout/workspace-menu"
import { useSignOut } from "~/lib/auth"
import { UnsavedChangesContext } from "~/lib/unsaved-changes"
import { useWorkspaceSlug } from "~/lib/workspaces"

interface RootLayoutProps {
  children: ReactNode
}

/**
 * The signed-in frame: the workspace switcher atop the rail, the workspace's rows under it and
 * the account menu at its foot. On a phone the switcher moves into the top bar.
 */
export function RootLayout({ children }: RootLayoutProps) {
  const workspace = useWorkspaceSlug()
  const href = useLocation({ select: location => location.href })

  const signOut = useSignOut()
  const [hasChanges, setHasChanges] = useState(false)
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const blocker = useBlocker({
    disabled: !hasChanges,
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname,
    enableBeforeUnload: hasChanges,
    withResolver: true,
  })

  function requestSignOut() {
    if (hasChanges) {
      setConfirmSignOut(true)
      return
    }
    void signOut()
  }

  return (
    <UnsavedChangesContext value={setHasChanges}>
      <Shell
        top={
          <RailTop aria-label="Current workspace">
            <WorkspaceMenu />
          </RailTop>
        }
        nav={<SidebarNav workspace={workspace} />}
        footer={
          <RailBottom aria-label="Account">
            <UserMenu onSignOut={requestSignOut} />
          </RailBottom>
        }
        header={<WorkspaceMenu />}
        navigationKey={href}
      >
        {children}
      </Shell>
      <ConfirmDialog
        open={confirmSignOut || blocker.status === "blocked"}
        title="Discard unsaved changes?"
        description={
          confirmSignOut
            ? "Signing out will discard your edits."
            : "Leaving this page will discard your edits."
        }
        action={confirmSignOut ? "Discard and sign out" : "Discard changes"}
        cancelLabel="Keep editing"
        tone="danger"
        onOpenChange={open => {
          if (open) return
          setConfirmSignOut(false)
          blocker.reset?.()
        }}
        onConfirm={() => {
          if (confirmSignOut) {
            setConfirmSignOut(false)
            void signOut()
            return
          }
          blocker.proceed?.()
        }}
      />
    </UnsavedChangesContext>
  )
}
