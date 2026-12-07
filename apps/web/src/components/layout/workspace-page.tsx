import { Page } from "@underpin/ui/page"
import {
  SectionHeader,
  SectionHeaderActions,
  SectionHeaderBack,
  SectionHeaderBody,
  SectionHeaderDescription,
  SectionHeaderTitle,
} from "@underpin/ui/section-header"
import type { ReactNode } from "react"

interface WorkspacePageProps {
  title: ReactNode
  description: ReactNode
  /** The list a record's page belongs to: a `BackLink` above its title. */
  back?: ReactNode
  /** Right of the title: the page's controls, such as the period it covers. */
  actions?: ReactNode
  children: ReactNode
}

/**
 * A workspace page that shows data, at the page's full width: the overview, the messages log
 * and a message. The description stops at 480px, so it wraps rather than running under the
 * actions.
 */
export function WorkspacePage({ title, description, back, actions, children }: WorkspacePageProps) {
  return (
    <Page>
      <SectionHeader wrap={false} className="items-start">
        <SectionHeaderBody className="min-w-0">
          {back && <SectionHeaderBack>{back}</SectionHeaderBack>}
          <SectionHeaderTitle className="truncate">{title}</SectionHeaderTitle>
          <SectionHeaderDescription className="max-w-120 truncate">
            {description}
          </SectionHeaderDescription>
        </SectionHeaderBody>

        {actions && <SectionHeaderActions>{actions}</SectionHeaderActions>}
      </SectionHeader>

      {children}
    </Page>
  )
}
