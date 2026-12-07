import type { WorkspaceBranding } from "@chute/core/workspaces"
import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from "@react-email/components"
import type { ReactNode } from "react"

/** What the layout shows of the workspace's brand. Only the name is required. */
export interface LayoutBranding extends WorkspaceBranding {
  name: string
}

interface DefaultLayoutProps {
  /** The preheader: the line an inbox shows after the subject. */
  preview?: string
  /** The workspace's brand. Without it, the layout shows no header and no footer. */
  branding?: LayoutBranding
  /** The first line of the footer, such as why the reader gets the email. Defaults to the name. */
  footerNote?: string
  /** The reader's unsubscribe link, which the footer shows when given. */
  unsubscribeUrl?: string
  /** The broadcast's web version, which the footer links when given. */
  webVersionUrl?: string
  children: ReactNode
}

/** The accent color when a workspace sets none: a neutral that reads on white. */
export const DEFAULT_ACCENT_COLOR = "#18181b"

/** The type when a workspace sets no font stack: each platform's system font. */
export const DEFAULT_FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"

const DEFAULT_LOGO_HEIGHT = 32

const DEFAULT_BACKGROUND_COLOR = "#f4f4f5"

/** The heading color when a workspace sets none. */
export const DEFAULT_HEADING_COLOR = "#18181b"

const CONTAINER_STYLE = {
  backgroundColor: "#ffffff",
  borderRadius: "8px",
  maxWidth: "560px",
  padding: "32px",
}

const NAME_STYLE = { fontSize: "18px", fontWeight: "600", margin: "0 0 24px" }

const FOOTER_STYLE = { color: "#71717a", fontSize: "12px", lineHeight: "18px", margin: "0" }

const FOOTER_LINK_STYLE = { color: "#71717a", textDecoration: "underline" }

interface BrandProps {
  branding: LayoutBranding
}

/** The logo, or the name without one, linked to the workspace's site when it has one. */
function Brand({ branding }: BrandProps) {
  const height = branding.logoHeight ?? DEFAULT_LOGO_HEIGHT
  // An email client colors a link without its own color, so the name keeps the heading color.
  const color = branding.headingColor ?? DEFAULT_HEADING_COLOR
  const brand = branding.logoUrl ? (
    // Only the height is fixed, so a logo of any shape keeps its proportions.
    <Img
      src={branding.logoUrl}
      alt={branding.name}
      height={height}
      style={{ height: `${height}px`, marginBottom: "24px", width: "auto" }}
    />
  ) : (
    <Text style={{ ...NAME_STYLE, color }}>{branding.name}</Text>
  )

  if (!branding.siteUrl) return brand

  return (
    <Link href={branding.siteUrl} style={{ color }}>
      {brand}
    </Link>
  )
}

/** The layout every workspace's email renders in, in the workspace's brand. */
export function DefaultLayout({
  preview,
  branding,
  footerNote,
  unsubscribeUrl,
  webVersionUrl,
  children,
}: DefaultLayoutProps) {
  const bodyStyle = {
    backgroundColor: branding?.backgroundColor ?? DEFAULT_BACKGROUND_COLOR,
    fontFamily: branding?.fontFamily ?? DEFAULT_FONT_FAMILY,
    margin: "0",
    padding: "24px 0",
  }

  return (
    <Html lang="en">
      <Head />
      {preview && <Preview>{preview}</Preview>}
      <Body style={bodyStyle}>
        <Container style={CONTAINER_STYLE}>
          {branding && (
            <Section>
              <Brand branding={branding} />
            </Section>
          )}
          {children}
          {branding && (
            <Section>
              <Hr style={{ borderColor: "#e4e4e7", margin: "32px 0 16px" }} />
              <Text style={FOOTER_STYLE}>{footerNote ?? branding.name}</Text>
              {branding.footerAddress && <Text style={FOOTER_STYLE}>{branding.footerAddress}</Text>}
              {webVersionUrl && (
                <Text style={FOOTER_STYLE}>
                  <Link href={webVersionUrl} style={FOOTER_LINK_STYLE}>
                    View in your browser
                  </Link>
                </Text>
              )}
              {unsubscribeUrl && (
                <Text style={FOOTER_STYLE}>
                  <Link href={unsubscribeUrl} style={FOOTER_LINK_STYLE}>
                    Unsubscribe
                  </Link>
                </Text>
              )}
            </Section>
          )}
        </Container>
      </Body>
    </Html>
  )
}
