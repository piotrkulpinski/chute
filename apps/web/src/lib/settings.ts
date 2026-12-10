import type { IconComponent } from "@underpin/ui/icon"
import { KeyIcon, SettingsIcon } from "@underpin/ui/icons"
import { ContactsIcon, SendingIcon, TopicsIcon } from "~/lib/icons"

export interface SettingsSection {
  id: string
  label: string
  /** The page's one-line description, under its title. */
  description: string
  icon: IconComponent
}

/**
 * A workspace's settings pages, in the order the sidebar lists them. Each is a route at
 * `/$workspace/settings/$section`, and an id missing here is a 404 there.
 */
export const WORKSPACE_SETTINGS_SECTIONS = [
  {
    id: "general",
    label: "General",
    description: "How this workspace is named, and where its public pages live.",
    icon: SettingsIcon,
  },
  {
    id: "sending",
    label: "Sending",
    description: "Who each stream’s email comes from, and the domain marketing email links to.",
    icon: SendingIcon,
  },
  {
    id: "properties",
    label: "Contact properties",
    description: "The fields a contact may hold, such as a plan or a signup date.",
    icon: ContactsIcon,
  },
  {
    id: "topics",
    label: "Topics",
    description:
      "The kinds of email contacts choose to get, such as a newsletter or a weekly report.",
    icon: TopicsIcon,
  },
  {
    id: "api-keys",
    label: "API keys",
    description: "Keys for the apps and agents that send email and manage this workspace.",
    icon: KeyIcon,
  },
] as const satisfies readonly SettingsSection[]

export type WorkspaceSettingsSection = (typeof WORKSPACE_SETTINGS_SECTIONS)[number]
export type WorkspaceSettingsSectionId = WorkspaceSettingsSection["id"]

/** The section a workspace's bare URL and its bare settings URL open. */
export const DEFAULT_WORKSPACE_SETTINGS_SECTION: WorkspaceSettingsSectionId = "general"

/** The section with this id, or undefined for an id that names none. */
export function findWorkspaceSettingsSection(id: string) {
  return WORKSPACE_SETTINGS_SECTIONS.find(section => section.id === id)
}
