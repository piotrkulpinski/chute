import type { NamedWorkspaceBranding } from "@chute/core/workspaces"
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
import type { BroadcastTheme } from "./broadcast-markdown"
import { LayoutFooterLinks } from "./layout-footer"

export interface BroadcastLayoutProps {
  /** The preheader: the line an inbox shows after the subject. */
  preview?: string
  branding: NamedWorkspaceBranding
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
const DEFAULT_FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"

const MUTED_COLOR = "#71717a"

const BORDER_COLOR = "#e4e4e7"

const DEFAULT_HEADING_COLOR = "#18181b"

const DEFAULT_BACKGROUND_COLOR = "#f4f4f5"

const DEFAULT_LOGO_HEIGHT = 32

const CONTAINER_STYLE = {
  backgroundColor: "#ffffff",
  borderRadius: "8px",
  maxWidth: "560px",
  padding: "32px",
}

const NAME_STYLE = { fontSize: "18px", fontWeight: "600", margin: "0" }

const FOOTER_STYLE = { color: MUTED_COLOR, fontSize: "12px", lineHeight: "18px", margin: "0" }

const FOOTER_LINK_STYLE = { color: MUTED_COLOR, textDecoration: "underline" }

/** The colors and type the default layout's Markdown and blocks use, from the workspace's branding. */
export function getDefaultTheme(branding: NamedWorkspaceBranding): BroadcastTheme {
  const accentColor = branding.accentColor ?? DEFAULT_ACCENT_COLOR

  return {
    fontFamily: branding.fontFamily ?? DEFAULT_FONT_FAMILY,
    textColor: branding.textColor ?? "#27272a",
    mutedColor: MUTED_COLOR,
    headingColor: branding.headingColor ?? DEFAULT_HEADING_COLOR,
    linkColor: accentColor,
    borderColor: BORDER_COLOR,
    buttonColor: branding.buttonColor ?? accentColor,
    buttonTextColor: branding.buttonTextColor ?? "#ffffff",
  }
}

interface DefaultLayoutProps extends Omit<BroadcastLayoutProps, "branding"> {
  /** The workspace's brand. Without it, the layout shows no header and no footer. */
  branding?: NamedWorkspaceBranding
}

interface BrandProps {
  branding: NamedWorkspaceBranding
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
      style={{ height: `${height}px`, width: "auto" }}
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
            // The margin sits outside the section, so it overlaps the margin of a heading below it.
            <Section style={{ marginBottom: "24px" }}>
              <Brand branding={branding} />
            </Section>
          )}
          {children}
          {branding && (
            <Section>
              <Hr style={{ borderColor: BORDER_COLOR, margin: "32px 0 16px" }} />
              <Text style={FOOTER_STYLE}>{footerNote ?? branding.name}</Text>
              {branding.footerAddress && <Text style={FOOTER_STYLE}>{branding.footerAddress}</Text>}
              <LayoutFooterLinks
                webVersionUrl={webVersionUrl}
                unsubscribeUrl={unsubscribeUrl}
                textStyle={FOOTER_STYLE}
                linkStyle={FOOTER_LINK_STYLE}
              />
            </Section>
          )}
        </Container>
      </Body>
    </Html>
  )
}
