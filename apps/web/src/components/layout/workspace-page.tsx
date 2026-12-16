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
  tabs?: ReactNode
  children: ReactNode
}

export function WorkspacePage({
  title,
  description,
  back,
  actions,
  tabs,
  children,
}: WorkspacePageProps) {
  return (
    <Page>
      <SectionHeader tabs={tabs}>
        <SectionHeaderBody>
          {back && <SectionHeaderBack>{back}</SectionHeaderBack>}
          <SectionHeaderTitle className="truncate">{title}</SectionHeaderTitle>
          <SectionHeaderDescription className="max-w-120 wrap-anywhere">
            {description}
          </SectionHeaderDescription>
        </SectionHeaderBody>

        {actions && <SectionHeaderActions>{actions}</SectionHeaderActions>}
      </SectionHeader>

      {children}
    </Page>
  )
}
