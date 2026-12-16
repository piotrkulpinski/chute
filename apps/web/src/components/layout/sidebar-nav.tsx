import { Nav, NavLabel } from "@underpin/ui/nav"
import { NavLink } from "~/components/layout/nav-link"
import {
  BlocksIcon,
  BroadcastsIcon,
  ContactsIcon,
  MessagesIcon,
  OverviewIcon,
  SegmentsIcon,
  SuppressionsIcon,
} from "~/lib/icons"
import { WORKSPACE_SETTINGS_SECTIONS } from "~/lib/settings"

interface SidebarNavProps {
  workspace: string | undefined
}

// The URL supplies the slug, so the sidebar needs no workspace query.
export function SidebarNav({ workspace }: SidebarNavProps) {
  if (!workspace) return

  return (
    <>
      <Nav aria-label="Workspace">
        <NavLink to="/$workspace/overview" params={{ workspace }} icon={<OverviewIcon />}>
          Overview
        </NavLink>
        <NavLink to="/$workspace/messages" params={{ workspace }} icon={<MessagesIcon />}>
          Messages
        </NavLink>
        <NavLink to="/$workspace/broadcasts" params={{ workspace }} icon={<BroadcastsIcon />}>
          Broadcasts
        </NavLink>
        <NavLink to="/$workspace/contacts" params={{ workspace }} icon={<ContactsIcon />}>
          Contacts
        </NavLink>
        <NavLink to="/$workspace/segments" params={{ workspace }} icon={<SegmentsIcon />}>
          Segments
        </NavLink>
        <NavLink to="/$workspace/suppressions" params={{ workspace }} icon={<SuppressionsIcon />}>
          Suppressions
        </NavLink>
        <NavLink to="/$workspace/blocks" params={{ workspace }} icon={<BlocksIcon />}>
          Blocks
        </NavLink>
      </Nav>

      <Nav aria-label="Workspace settings">
        <NavLabel>Settings</NavLabel>
        {WORKSPACE_SETTINGS_SECTIONS.map(section => (
          <NavLink
            key={section.id}
            to="/$workspace/settings/$section"
            params={{ workspace, section: section.id }}
            icon={<section.icon />}
          >
            {section.label}
          </NavLink>
        ))}
      </Nav>
    </>
  )
}
