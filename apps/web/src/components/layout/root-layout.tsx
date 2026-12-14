import { useLocation } from "@tanstack/react-router"
import { RailBottom, RailTop, Shell } from "@underpin/ui/shell"
import { UnsavedChangesProvider } from "@underpin/ui/unsaved-changes"
import type { ReactNode } from "react"
import { SidebarNav } from "~/components/layout/sidebar-nav"
import { UserMenu } from "~/components/layout/user-menu"
import { WorkspaceMenu } from "~/components/layout/workspace-menu"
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

  return (
    <UnsavedChangesProvider>
      <Shell
        top={
          <RailTop aria-label="Current workspace">
            <WorkspaceMenu />
          </RailTop>
        }
        nav={<SidebarNav workspace={workspace} />}
        footer={
          <RailBottom aria-label="Account">
            <UserMenu />
          </RailBottom>
        }
        header={<WorkspaceMenu />}
        navigationKey={href}
      >
        {children}
      </Shell>
    </UnsavedChangesProvider>
  )
}
