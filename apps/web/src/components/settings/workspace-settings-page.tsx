import { useSuspenseQuery } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { ApiKeysSection, NewApiKeyButton } from "~/components/settings/api-keys-section"
import { NewPropertyButton, PropertiesSection } from "~/components/settings/properties-section"
import { PublicPagesSection } from "~/components/settings/public-pages-section"
import { MarketingSection, TransactionalSection } from "~/components/settings/sending-sections"
import { SettingsPage } from "~/components/settings/settings-page"
import { NewTopicButton, TopicsSection } from "~/components/settings/topics-section"
import { WorkspaceSection } from "~/components/settings/workspace-section"
import type { WorkspaceSettingsSection, WorkspaceSettingsSectionId } from "~/lib/settings"
import { useDocumentTitle } from "~/lib/title"
import { type Workspace, workspaceQuery } from "~/lib/workspaces"

interface SectionEntry {
  body: (workspace: Workspace) => ReactNode
  /** Right of the title, apart from the body, so a control there owns what it opens. */
  actions?: (workspace: Workspace) => ReactNode
}

const PAGES: Record<WorkspaceSettingsSectionId, SectionEntry> = {
  general: {
    // Keyed by the workspace, so another one starts each form from its own values.
    body: workspace => (
      <>
        <WorkspaceSection key={`details-${workspace.id}`} workspace={workspace} />
        <PublicPagesSection key={`public-${workspace.id}`} workspace={workspace} />
      </>
    ),
  },
  sending: {
    body: workspace => (
      <>
        <TransactionalSection key={`transactional-${workspace.id}`} workspace={workspace} />
        <MarketingSection key={`marketing-${workspace.id}`} workspace={workspace} />
      </>
    ),
  },
  properties: {
    body: workspace => <PropertiesSection workspace={workspace} />,
    actions: workspace => <NewPropertyButton workspace={workspace} />,
  },
  topics: {
    body: workspace => <TopicsSection workspace={workspace} />,
    actions: workspace => <NewTopicButton workspace={workspace} />,
  },
  "api-keys": {
    body: workspace => <ApiKeysSection workspace={workspace} />,
    actions: workspace => <NewApiKeyButton workspace={workspace} />,
  },
}

interface WorkspaceSettingsPageProps {
  /** The slug in the URL. The workspace route loaded it, so the query never suspends. */
  workspace: string
  section: WorkspaceSettingsSection
}

/** One page of a workspace's settings: its heading, its actions and its body. */
export function WorkspaceSettingsPage({ workspace: slug, section }: WorkspaceSettingsPageProps) {
  const { data: workspace } = useSuspenseQuery(workspaceQuery(slug))
  const page = PAGES[section.id]
  useDocumentTitle(`${section.label} · ${workspace.name}`)

  return (
    <SettingsPage
      title={section.label}
      description={section.description}
      actions={page.actions?.(workspace)}
    >
      {page.body(workspace)}
    </SettingsPage>
  )
}
