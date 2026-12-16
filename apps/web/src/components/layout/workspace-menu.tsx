import { PRODUCT_NAME } from "@chute/core/product"
import { Link } from "@tanstack/react-router"
import { Avatar } from "@underpin/ui/avatar"
import { AlertIcon, ChevronsUpDownIcon, MailIcon, PlusIcon, SettingsIcon } from "@underpin/ui/icons"
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupHeader,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@underpin/ui/menu"
import { NavButton, NavButtonShell, NavButtonSkeleton } from "@underpin/ui/nav-button"
import { Tooltip } from "@underpin/ui/tooltip"
import { useState } from "react"
import { WorkspaceDialog } from "~/components/layout/workspace-dialog"
import { DEFAULT_WORKSPACE_SETTINGS_SECTION } from "~/lib/settings"
import { findWorkspaceIconUrl } from "~/lib/workspace-icons"
import { useCurrentWorkspace, useWorkspaces } from "~/lib/workspaces"

// A heading's action: a square of the heading's height, the icon alone.
const HEADER_ACTION_CLASSES = "size-6 justify-center p-0"

/**
 * The workspace switcher, as wide as its trigger: every workspace by name, the way into the
 * current one's settings, and New workspace. The current workspace only closes the menu, so
 * picking it never reloads the page.
 */
export function WorkspaceMenu() {
  const { data: workspaces, error, refetch } = useWorkspaces()
  const current = useCurrentWorkspace()
  const [isCreating, setIsCreating] = useState(false)

  if (!workspaces && !error) return <NavButtonSkeleton variant="outline" avatarShape="square" />

  if (!workspaces) {
    return (
      <NavButtonShell
        variant="outline"
        leading={<AlertIcon className="text-ink-muted" />}
        onClick={() => refetch()}
      >
        Couldn’t load workspaces. Try again
      </NavButtonShell>
    )
  }

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            current ? (
              <NavButton
                variant="outline"
                avatarShape="square"
                label={current.name}
                avatar={findWorkspaceIconUrl(current)}
                suffix={<ChevronsUpDownIcon className="text-ink-muted" />}
              />
            ) : (
              <NavButtonShell
                variant="outline"
                leading={<MailIcon />}
                suffix={<ChevronsUpDownIcon className="text-ink-muted" />}
              >
                {PRODUCT_NAME}
              </NavButtonShell>
            )
          }
        />

        <MenuContent align="start" side="bottom" className="w-(--anchor-width)">
          <MenuGroup>
            <MenuGroupHeader
              label="Workspaces"
              action={
                <Tooltip tooltip="New workspace">
                  <MenuItem
                    aria-label="New workspace"
                    className={HEADER_ACTION_CLASSES}
                    onClick={() => setIsCreating(true)}
                  >
                    <PlusIcon />
                  </MenuItem>
                </Tooltip>
              }
            />

            {workspaces.length === 0 && (
              <p className="px-2 py-1.5 text-control text-ink-muted">No workspaces yet</p>
            )}

            <MenuRadioGroup value={current?.id ?? null}>
              {workspaces.map(workspace => (
                <MenuRadioItem
                  key={workspace.id}
                  value={workspace.id}
                  closeOnClick
                  render={
                    workspace.id === current?.id ? undefined : (
                      <Link to="/$workspace" params={{ workspace: workspace.slug }} />
                    )
                  }
                >
                  <Avatar
                    src={findWorkspaceIconUrl(workspace)}
                    name={workspace.name}
                    shape="square"
                    size="sm"
                    inset
                  />
                  <span className="truncate">{workspace.name}</span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>

          {current && (
            <>
              <MenuSeparator />

              <MenuItem
                render={
                  <Link
                    to="/$workspace/settings/$section"
                    params={{
                      workspace: current.slug,
                      section: DEFAULT_WORKSPACE_SETTINGS_SECTION,
                    }}
                  />
                }
              >
                <SettingsIcon />
                Workspace settings
              </MenuItem>
            </>
          )}
        </MenuContent>
      </Menu>

      <WorkspaceDialog open={isCreating} onOpenChange={setIsCreating} />
    </>
  )
}
