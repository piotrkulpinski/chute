import { type BroadcastSegment, parseBroadcastBody } from "@chute/core/broadcasts"
import { Button, Column, Img, Link, render, Row, Section, Text } from "@react-email/components"
import type { ComponentType } from "react"
import {
  type BroadcastLayoutProps,
  type BroadcastTheme,
  getLinkUrl,
  renderMarkdownHtml,
  renderMarkdownText,
  type TrackLink,
} from "./broadcast-markdown"
import {
  DEFAULT_ACCENT_COLOR,
  DEFAULT_FONT_FAMILY,
  DEFAULT_HEADING_COLOR,
  DefaultLayout,
  type LayoutBranding,
} from "./default-layout"

/**
 * A broadcast as email: its Markdown and blocks in the layout the workspace's layout key names,
 * as an HTML and a plain-text body. The web app's preview, a test send and the real send all
 * render here, so a reader gets what the approver saw.
 */

interface BroadcastLayout {
  Layout: ComponentType<BroadcastLayoutProps>
  getTheme: (branding: LayoutBranding) => BroadcastTheme
}

interface BroadcastEmailOptions {
  /** The workspace's layout key. A missing or unknown one renders the default layout. */
  layoutKey: string | null | undefined
  branding: LayoutBranding
  subject: string
  preheader?: string | null
  /** Markdown with blocks, as `@chute/core/broadcasts` reads it. */
  body: string
  /** The reader's unsubscribe link, or the placeholder a send fills per reader. */
  unsubscribeUrl?: string
  /** The broadcast's web version, which every copy of one send shares. */
  webVersionUrl?: string
  /**
   * Turns each web link of the body, its blocks included, into the URL the copy carries. The
   * layout's own links (the logo, the web version, the unsubscribe link) stay as they are.
   */
  trackLink?: TrackLink
}

/** The default layout, with the reason the reader gets the email as its footer note. */
function BroadcastDefaultLayout(props: BroadcastLayoutProps) {
  return (
    <DefaultLayout
      {...props}
      footerNote={`You get this email because you subscribed to the ${props.branding.name} newsletter.`}
    />
  )
}

/**
 * The layouts a workspace's layout key can name. A layout takes its look from the workspace's
 * branding, so none is tied to one brand.
 */
const BROADCAST_LAYOUTS = {
  default: {
    Layout: BroadcastDefaultLayout,
    getTheme: branding => {
      const accentColor = branding.accentColor ?? DEFAULT_ACCENT_COLOR

      return {
        fontFamily: branding.fontFamily ?? DEFAULT_FONT_FAMILY,
        textColor: branding.textColor ?? "#27272a",
        mutedColor: "#71717a",
        headingColor: branding.headingColor ?? DEFAULT_HEADING_COLOR,
        linkColor: accentColor,
        borderColor: "#e4e4e7",
        buttonColor: branding.buttonColor ?? accentColor,
        buttonTextColor: branding.buttonTextColor ?? "#ffffff",
      }
    },
  },
} satisfies Record<string, BroadcastLayout>

export type BroadcastLayoutKey = keyof typeof BROADCAST_LAYOUTS

export const BROADCAST_LAYOUT_KEYS = Object.keys(BROADCAST_LAYOUTS) as BroadcastLayoutKey[]

function getLayout(key: string | null | undefined): BroadcastLayout {
  if (key && Object.hasOwn(BROADCAST_LAYOUTS, key)) {
    return BROADCAST_LAYOUTS[key as BroadcastLayoutKey]
  }

  return BROADCAST_LAYOUTS.default
}

interface BlockProps {
  segment: BroadcastSegment
  theme: BroadcastTheme
  trackLink?: TrackLink
}

function Block({ segment, theme, trackLink }: BlockProps) {
  if (segment.kind === "markdown") {
    // The renderer escapes raw HTML and keeps only safe URLs, so the Markdown adds no markup.
    const html = renderMarkdownHtml(segment.text, theme, trackLink)
    return <div dangerouslySetInnerHTML={{ __html: html }} />
  }

  function track(url: string) {
    return getLinkUrl(url, trackLink)
  }

  if (segment.kind === "button") {
    return (
      <Section style={{ margin: "8px 0 24px" }}>
        <Button
          href={track(segment.url)}
          style={{
            backgroundColor: theme.buttonColor,
            borderRadius: "6px",
            color: theme.buttonTextColor,
            fontSize: "15px",
            fontWeight: "600",
            padding: "12px 20px",
          }}
        >
          {segment.label}
        </Button>
      </Section>
    )
  }

  if (segment.kind === "image") {
    const image = (
      <Img
        src={segment.url}
        alt={segment.alt}
        style={{ border: "0", borderRadius: "6px", height: "auto", maxWidth: "100%" }}
      />
    )

    return (
      <Section style={{ margin: "0 0 20px" }}>
        {segment.href ? <Link href={track(segment.href)}>{image}</Link> : image}
      </Section>
    )
  }

  return (
    <Section
      style={{
        border: `1px solid ${theme.borderColor}`,
        borderRadius: "8px",
        margin: "0 0 16px",
        padding: "16px",
      }}
    >
      <Row>
        {segment.logoUrl && (
          <Column style={{ paddingRight: "14px", verticalAlign: "top", width: "40px" }}>
            <Img
              src={segment.logoUrl}
              alt=""
              width={40}
              height={40}
              style={{ borderRadius: "6px" }}
            />
          </Column>
        )}
        <Column style={{ verticalAlign: "top" }}>
          <Link
            href={track(segment.url)}
            style={{ color: theme.headingColor, fontSize: "16px", fontWeight: "600" }}
          >
            {segment.name}
          </Link>
          {segment.description && (
            <Text
              style={{
                color: theme.mutedColor,
                fontSize: "14px",
                lineHeight: "21px",
                margin: "4px 0 0",
              }}
            >
              {segment.description}
            </Text>
          )}
        </Column>
      </Row>
    </Section>
  )
}

/** One segment as plain text: a block becomes its words and its URL on lines of their own. */
function getSegmentText(segment: BroadcastSegment, trackLink: TrackLink | undefined) {
  if (segment.kind === "markdown") return renderMarkdownText(segment.text, trackLink)
  if (segment.kind === "button") return `${segment.label}: ${getLinkUrl(segment.url, trackLink)}`
  if (segment.kind === "image") {
    if (!segment.href) return segment.alt
    return `${segment.alt}: ${getLinkUrl(segment.href, trackLink)}`.trim()
  }

  return [segment.name, segment.description, getLinkUrl(segment.url, trackLink)]
    .filter(Boolean)
    .join("\n")
}

/** The broadcast as an HTML and a plain-text body, in the workspace's layout. */
export async function renderBroadcastEmail({
  layoutKey,
  branding,
  subject,
  preheader,
  body,
  unsubscribeUrl,
  webVersionUrl,
  trackLink,
}: BroadcastEmailOptions) {
  const { Layout, getTheme } = getLayout(layoutKey)
  const theme = getTheme(branding)
  const segments = parseBroadcastBody(body)

  const html = await render(
    <Layout
      preview={preheader ?? undefined}
      branding={branding}
      unsubscribeUrl={unsubscribeUrl}
      webVersionUrl={webVersionUrl}
    >
      <div style={{ fontFamily: theme.fontFamily }}>
        {segments.map((segment, index) => (
          // A body's segments never reorder within one render.
          // oxlint-disable-next-line react/no-array-index-key
          <Block key={index} segment={segment} theme={theme} trackLink={trackLink} />
        ))}
      </div>
    </Layout>,
  )

  const footer = [
    branding.name,
    branding.footerAddress,
    webVersionUrl && `View in your browser: ${webVersionUrl}`,
    unsubscribeUrl && `Unsubscribe: ${unsubscribeUrl}`,
  ]
  const text = [
    ...segments.map(segment => getSegmentText(segment, trackLink)),
    footer.filter(Boolean).join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n")

  return { subject, html, text }
}
