import type { WorkspaceBranding } from "@chute/core/workspaces"
import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Img,
  Preview,
  Section,
  Text,
} from "@react-email/components"
import type { ReactNode } from "react"
import type { BroadcastTheme } from "./broadcast-markdown"
import { LayoutFooterLinks } from "./layout-footer"

/** What the layout shows of the workspace's brand: the workspace's branding, with a name always. */
export interface LayoutBranding extends WorkspaceBranding {
  name: string
}

/** What every broadcast layout takes. */
export interface BroadcastLayoutProps {
  /** The preheader: the line an inbox shows after the subject. */
  preview?: string
  branding: LayoutBranding
  /** The reader's unsubscribe link, which the footer shows when given. */
  unsubscribeUrl?: string
  /** The broadcast's web version, which the footer links when given. */
  webVersionUrl?: string
  children: ReactNode
}

/** The accent color when a workspace sets none: a neutral that reads on white. */
export const DEFAULT_ACCENT_COLOR = "#18181b"

const FONT_FAMILY = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"

const MUTED_COLOR = "#71717a"

const BORDER_COLOR = "#e4e4e7"

const LOGO_HEIGHT = 32

const BODY_STYLE = {
  backgroundColor: "#f4f4f5",
  fontFamily: FONT_FAMILY,
  margin: "0",
  padding: "24px 0",
}

const CONTAINER_STYLE = {
  backgroundColor: "#ffffff",
  borderRadius: "8px",
  maxWidth: "560px",
  padding: "32px",
}

const NAME_STYLE = { fontSize: "18px", fontWeight: "600", margin: "0 0 24px" }

const FOOTER_STYLE = { color: MUTED_COLOR, fontSize: "12px", lineHeight: "18px", margin: "0" }

const FOOTER_LINK_STYLE = { color: MUTED_COLOR, textDecoration: "underline" }

/** The colors and type the default layout's Markdown and blocks use, in the workspace's accent. */
export function getDefaultTheme(branding: LayoutBranding): BroadcastTheme {
  const accentColor = branding.accentColor ?? DEFAULT_ACCENT_COLOR

  return {
    fontFamily: FONT_FAMILY,
    textColor: "#27272a",
    mutedColor: MUTED_COLOR,
    headingColor: "#18181b",
    linkColor: accentColor,
    borderColor: BORDER_COLOR,
    buttonColor: accentColor,
    buttonTextColor: "#ffffff",
  }
}

interface DefaultLayoutProps extends Omit<BroadcastLayoutProps, "branding"> {
  /** The workspace's brand. Without it, the layout shows no header and no footer. */
  branding?: LayoutBranding
}

/** The layout a workspace gets until it has one of its own, in the workspace's brand. */
export function DefaultLayout({
  preview,
  branding,
  unsubscribeUrl,
  webVersionUrl,
  children,
}: DefaultLayoutProps) {
  return (
    <Html lang="en">
      <Head />
      {preview && <Preview>{preview}</Preview>}
      <Body style={BODY_STYLE}>
        <Container style={CONTAINER_STYLE}>
          {branding && (
            <Section>
              {branding.logoUrl ? (
                <Img
                  src={branding.logoUrl}
                  alt={branding.name}
                  height={LOGO_HEIGHT}
                  style={{ marginBottom: "24px" }}
                />
              ) : (
                <Text style={NAME_STYLE}>{branding.name}</Text>
              )}
            </Section>
          )}
          {children}
          {branding && (
            <Section>
              <Hr style={{ borderColor: BORDER_COLOR, margin: "32px 0 16px" }} />
              <Text style={FOOTER_STYLE}>{branding.name}</Text>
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
