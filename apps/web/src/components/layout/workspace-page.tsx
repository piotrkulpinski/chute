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
  back?: ReactNode
  actions?: ReactNode
  children: ReactNode
}

export function WorkspacePage({ title, description, back, actions, children }: WorkspacePageProps) {
  return (
    <Page>
      <SectionHeader>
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
