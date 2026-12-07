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
import type { BroadcastLayoutProps, BroadcastTheme } from "./broadcast-markdown"

/**
 * The broadcast layout in OpenAlternative's brand: the site's logo over a white page, Inter with
 * the system fonts behind it, near-black buttons and the site's rust accent for links. The logo is
 * the site's own public file, so this repository ships none of its brand assets.
 */

const SITE_URL = "https://openalternative.co"

const LOGO_URL = `${SITE_URL}/logo.png`

// The logo file is 572 by 91 pixels, shown at 24 pixels high.
const LOGO_WIDTH = 151
const LOGO_HEIGHT = 24

/** The site's `--color-primary`, `oklch(0.516 0.135 38.412)`, as hex for email clients. */
const PRIMARY_COLOR = "#a64626"

const FONT_FAMILY =
  "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif"

const MUTED_COLOR = "#737373"

const FOOTER_STYLE = { color: MUTED_COLOR, fontSize: "12px", lineHeight: "18px", margin: "0 0 6px" }

const FOOTER_LINK_STYLE = { color: MUTED_COLOR, textDecoration: "underline" }

/** The colors and type OpenAlternative's Markdown and blocks use. A branding accent replaces the link color. */
export function getOpenAlternativeTheme(accentColor: string | undefined): BroadcastTheme {
  return {
    fontFamily: FONT_FAMILY,
    textColor: "#1f1f1f",
    mutedColor: MUTED_COLOR,
    headingColor: "#0a0a0a",
    linkColor: accentColor ?? PRIMARY_COLOR,
    borderColor: "#e0e0e0",
    buttonColor: "#0a0a0a",
    buttonTextColor: "#fafafa",
  }
}

export function OpenAlternativeLayout({
  preview,
  branding,
  unsubscribeUrl,
  webVersionUrl,
  children,
}: BroadcastLayoutProps) {
  return (
    <Html lang="en">
      <Head />
      {preview && <Preview>{preview}</Preview>}
      <Body
        style={{ backgroundColor: "#ffffff", fontFamily: FONT_FAMILY, margin: "0", padding: "0" }}
      >
        <Container style={{ maxWidth: "560px", padding: "32px 24px" }}>
          <Section style={{ marginBottom: "28px" }}>
            <Link href={SITE_URL}>
              {/* A workspace's own logo keeps its proportions: only its height is fixed. */}
              {branding.logoUrl ? (
                <Img
                  src={branding.logoUrl}
                  alt={branding.name}
                  height={LOGO_HEIGHT}
                  style={{ height: `${LOGO_HEIGHT}px`, width: "auto" }}
                />
              ) : (
                <Img src={LOGO_URL} alt={branding.name} width={LOGO_WIDTH} height={LOGO_HEIGHT} />
              )}
            </Link>
          </Section>
          {children}
          <Section>
            <Hr style={{ borderColor: "#e0e0e0", margin: "32px 0 16px" }} />
            <Text style={FOOTER_STYLE}>
              {`You get this email because you subscribed to the ${branding.name} newsletter.`}
            </Text>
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
        </Container>
      </Body>
    </Html>
  )
}
