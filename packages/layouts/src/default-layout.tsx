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
export interface LayoutBranding {
  name: string
  /** An HTTPS URL of the logo shown above the content. Without one, the name shows there. */
  logoUrl?: string
  /** A hex color for buttons and links. */
  accentColor?: string
  /** The postal address shown in the footer. */
  footerAddress?: string
}

interface DefaultLayoutProps {
  /** The preheader: the line an inbox shows after the subject. */
  preview?: string
  /** The workspace's brand. Without it, the layout shows no header and no footer. */
  branding?: LayoutBranding
  /** The reader's unsubscribe link, which the footer shows when given. */
  unsubscribeUrl?: string
  /** The broadcast's web version, which the footer links when given. */
  webVersionUrl?: string
  children: ReactNode
}

/** The accent color when a workspace sets none: a neutral that reads on white. */
export const DEFAULT_ACCENT_COLOR = "#18181b"

const LOGO_HEIGHT = 32

const BODY_STYLE = {
  backgroundColor: "#f4f4f5",
  fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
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

const FOOTER_STYLE = { color: "#71717a", fontSize: "12px", lineHeight: "18px", margin: "0" }

const FOOTER_LINK_STYLE = { color: "#71717a", textDecoration: "underline" }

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
              <Hr style={{ borderColor: "#e4e4e7", margin: "32px 0 16px" }} />
              <Text style={FOOTER_STYLE}>{branding.name}</Text>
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
