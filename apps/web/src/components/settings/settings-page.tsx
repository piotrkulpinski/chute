import { Page } from "@underpin/ui/page"
import {
  SectionHeader,
  SectionHeaderActions,
  SectionHeaderBody,
  SectionHeaderDescription,
  SectionHeaderTitle,
} from "@underpin/ui/section-header"
import type { ReactNode } from "react"

interface SettingsPageProps {
  title: string
  description: string
  /** Right of the title: the page's own actions, its create action last. */
  actions?: ReactNode
  children: ReactNode
}

/**
 * Every settings page: title and description over the narrow column. The description stops at
 * 480px, so a long one wraps into two even lines rather than running under the actions.
 */
export function SettingsPage({ title, description, actions, children }: SettingsPageProps) {
  return (
    <Page width="narrow">
      <SectionHeader wrap={false} className="items-start">
        <SectionHeaderBody>
          <SectionHeaderTitle>{title}</SectionHeaderTitle>
          <SectionHeaderDescription className="max-w-120">{description}</SectionHeaderDescription>
        </SectionHeaderBody>

        {actions && <SectionHeaderActions>{actions}</SectionHeaderActions>}
      </SectionHeader>

      {children}
    </Page>
  )
}
