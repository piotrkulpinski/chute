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
  count?: string
  description: ReactNode
  back?: ReactNode
  actions?: ReactNode
  children: ReactNode
}

export function WorkspacePage({
  title,
  count,
  description,
  back,
  actions,
  children,
}: WorkspacePageProps) {
  return (
    <Page>
      <SectionHeader>
        <SectionHeaderBody>
          {back && <SectionHeaderBack>{back}</SectionHeaderBack>}
          <SectionHeaderTitle
            className={count ? "flex flex-wrap items-center gap-x-2.5" : "truncate"}
          >
            {title}
            {count && (
              <span className="translate-y-0.5 text-sm leading-4 text-ink-muted tabular-nums sm:border-s sm:border-edge sm:ps-2.5">
                {count}
              </span>
            )}
          </SectionHeaderTitle>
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
