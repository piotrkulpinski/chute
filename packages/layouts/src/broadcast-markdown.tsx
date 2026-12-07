import { Marked, type RendererObject, type Tokens } from "marked"
import type { ReactNode } from "react"
import type { LayoutBranding } from "./default-layout"

/**
 * The Markdown of a broadcast as email HTML with inline styles, and as plain text. Raw HTML in
 * the Markdown is shown as text and a link or an image keeps only a URL a reader can safely
 * open, so a body written by an agent can never add a script, a form or a hidden element.
 */

/** The colors and type a layout gives the Markdown and the blocks it renders. */
export interface BroadcastTheme {
  fontFamily: string
  textColor: string
  mutedColor: string
  headingColor: string
  linkColor: string
  borderColor: string
  buttonColor: string
  buttonTextColor: string
}

/** What every broadcast layout takes. */
export interface BroadcastLayoutProps {
  /** The preheader: the line an inbox shows after the subject. */
  preview?: string
  branding: LayoutBranding
  /** The reader's unsubscribe link, which the footer shows when given. */
  unsubscribeUrl?: string
  /** The broadcast's page on the marketing domain, which the footer links when given. */
  webVersionUrl?: string
  children: ReactNode
}

/**
 * Turns a content link into the URL the copy carries, such as a click redirect. Only web links
 * pass through it: a `mailto:` link stays as written.
 */
export type TrackLink = (url: string) => string

const SAFE_LINK_PROTOCOLS = new Set(["https:", "http:", "mailto:"])
const SAFE_IMAGE_PROTOCOLS = new Set(["https:"])
const TRACKED_PROTOCOLS = new Set(["https:", "http:"])

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}

/** The text with every character HTML reads as markup escaped. */
function escapeHtml(text: string) {
  return text.replaceAll(/[&<>"']/g, character => ESCAPES[character] ?? character)
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }

/**
 * The text with its character references read: the basic named ones and every numeric one.
 * Marked hands some text over escaped and some raw, and flags it unreliably, so every text is
 * decoded here and escaped again on the way out. Another named reference stays as written.
 */
function decodeEntities(text: string) {
  return text.replaceAll(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (reference, name: string) => {
    if (name.startsWith("#")) {
      const code =
        name[1]?.toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
      return code > 0 && code <= 0x10_ffff ? String.fromCodePoint(code) : reference
    }

    return ENTITIES[name.toLowerCase()] ?? reference
  })
}

/** The URL when a reader may open it from an email, or undefined. */
function findSafeUrl(href: string, protocols: Set<string>) {
  if (!URL.canParse(href)) return
  return protocols.has(new URL(href).protocol) ? href : undefined
}

/**
 * The URL a copy carries for a content link: tracked when it is a web link and `trackLink` is
 * given.
 */
export function getLinkUrl(url: string, trackLink: TrackLink | undefined) {
  if (trackLink === undefined || !URL.canParse(url)) return url
  return TRACKED_PROTOCOLS.has(new URL(url).protocol) ? trackLink(url) : url
}

function formatStyle(style: Record<string, string>) {
  return Object.entries(style)
    .map(
      ([name, value]) =>
        `${name.replaceAll(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}:${value}`,
    )
    .join(";")
}

const HEADING_SIZES: Record<number, string> = { 1: "26px", 2: "21px", 3: "18px" }

function createHtmlRenderer(theme: BroadcastTheme, trackLink?: TrackLink): RendererObject {
  const text = { color: theme.textColor, fontSize: "16px", lineHeight: "26px", margin: "0 0 16px" }

  return {
    html: ({ text: source }) => escapeHtml(decodeEntities(source)),
    text(token) {
      if ("tokens" in token && token.tokens) return this.parser.parseInline(token.tokens)
      // Never trust `escaped`: Marked sets it on raw text that follows an inline HTML tag.
      return escapeHtml(decodeEntities(token.text))
    },
    paragraph({ tokens }) {
      return `<p style="${formatStyle(text)}">${this.parser.parseInline(tokens)}</p>\n`
    },
    heading({ tokens, depth }) {
      const style = {
        color: theme.headingColor,
        fontSize: HEADING_SIZES[depth] ?? "16px",
        fontWeight: "600",
        lineHeight: "1.3",
        margin: "28px 0 12px",
      }
      return `<h${depth} style="${formatStyle(style)}">${this.parser.parseInline(tokens)}</h${depth}>\n`
    },
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens)
      const url = findSafeUrl(href, SAFE_LINK_PROTOCOLS)
      if (url === undefined) return label

      const style = { color: theme.linkColor, textDecoration: "underline" }
      return `<a href="${escapeHtml(getLinkUrl(url, trackLink))}" style="${formatStyle(style)}" target="_blank">${label}</a>`
    },
    image({ href, text: alt }) {
      const url = findSafeUrl(href, SAFE_IMAGE_PROTOCOLS)
      if (url === undefined) return escapeHtml(alt)

      const style = { display: "block", maxWidth: "100%", height: "auto", border: "0" }
      return `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" style="${formatStyle(style)}">`
    },
    list({ items, ordered }) {
      const tag = ordered ? "ol" : "ul"
      const style = { ...text, paddingLeft: "24px" }
      const body = items.map(item => this.listitem(item)).join("")
      return `<${tag} style="${formatStyle(style)}">\n${body}</${tag}>\n`
    },
    listitem(item: Tokens.ListItem) {
      return `<li style="margin:0 0 6px">${this.parser.parse(item.tokens, Boolean(item.loose))}</li>\n`
    },
    blockquote({ tokens }) {
      const style = {
        borderLeft: `3px solid ${theme.borderColor}`,
        color: theme.mutedColor,
        margin: "0 0 16px",
        paddingLeft: "16px",
      }
      return `<blockquote style="${formatStyle(style)}">${this.parser.parse(tokens)}</blockquote>\n`
    },
    table({ header, rows }) {
      const border = `1px solid ${theme.borderColor}`
      const cell = { border, padding: "6px 10px", textAlign: "left", verticalAlign: "top" }
      const headStyle = formatStyle({ ...cell, color: theme.headingColor, fontWeight: "600" })
      const bodyStyle = formatStyle(cell)
      const head = header
        .map(item => `<th style="${headStyle}">${this.parser.parseInline(item.tokens)}</th>`)
        .join("")
      const body = rows
        .map(row => {
          const cells = row.map(
            item => `<td style="${bodyStyle}">${this.parser.parseInline(item.tokens)}</td>`,
          )
          return `<tr>${cells.join("")}</tr>`
        })
        .join("\n")
      const style = {
        borderCollapse: "collapse",
        color: theme.textColor,
        fontSize: "15px",
        lineHeight: "22px",
        margin: "0 0 16px",
        width: "100%",
      }
      return `<table style="${formatStyle(style)}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>\n`
    },
    hr: () => `<hr style="border:0;border-top:1px solid ${theme.borderColor};margin:28px 0">\n`,
    codespan: ({ text: code }) =>
      `<code style="background-color:#f4f4f5;border-radius:4px;font-size:14px;padding:2px 4px">${escapeHtml(decodeEntities(code))}</code>`,
    code({ text: code }) {
      const style = {
        backgroundColor: "#f4f4f5",
        borderRadius: "6px",
        fontSize: "14px",
        margin: "0 0 16px",
        overflowX: "auto",
        padding: "12px 16px",
        whiteSpace: "pre-wrap",
      }
      return `<pre style="${formatStyle(style)}"><code>${escapeHtml(code)}</code></pre>\n`
    },
  }
}

/** Plain text needs no markup: each token gives its words, and a link its URL after them. */
function createTextRenderer(trackLink?: TrackLink): RendererObject {
  return {
    html: ({ text }) => text,
    text(token) {
      if ("tokens" in token && token.tokens) return this.parser.parseInline(token.tokens)
      return decodeEntities(token.text)
    },
    paragraph({ tokens }) {
      return `${this.parser.parseInline(tokens)}\n\n`
    },
    heading({ tokens }) {
      return `${this.parser.parseInline(tokens)}\n\n`
    },
    strong({ tokens }) {
      return this.parser.parseInline(tokens)
    },
    em({ tokens }) {
      return this.parser.parseInline(tokens)
    },
    del({ tokens }) {
      return this.parser.parseInline(tokens)
    },
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens)
      const url = findSafeUrl(href, SAFE_LINK_PROTOCOLS)
      if (url === undefined) return label

      const shown = getLinkUrl(url, trackLink)
      return label === url ? shown : `${label} (${shown})`
    },
    image: ({ text }) => text,
    list({ items, ordered, start }) {
      const first = typeof start === "number" ? start : 1
      const lines = items.map((item, index) => {
        const marker = ordered ? `${first + index}.` : "-"
        return `${marker} ${this.parser.parse(item.tokens).trim()}`
      })
      return `${lines.join("\n")}\n\n`
    },
    blockquote({ tokens }) {
      const quoted = this.parser.parse(tokens).trim().split("\n")
      return `${quoted.map(line => `> ${line}`).join("\n")}\n\n`
    },
    table({ header, rows }) {
      const lines = [header, ...rows].map(row =>
        row.map(item => this.parser.parseInline(item.tokens)).join(" | "),
      )
      return `${lines.join("\n")}\n\n`
    },
    hr: () => "---\n\n",
    br: () => "\n",
    codespan: ({ text }) => text,
    code: ({ text }) => `${text}\n\n`,
    space: () => "",
  }
}

/** The Markdown as email HTML in the theme's colors and type, its web links through `trackLink`. */
export function renderMarkdownHtml(markdown: string, theme: BroadcastTheme, trackLink?: TrackLink) {
  const marked = new Marked({ gfm: true, renderer: createHtmlRenderer(theme, trackLink) })
  return marked.parse(markdown, { async: false })
}

/**
 * The Markdown as plain text, with each link's URL written after its words, its web links
 * through `trackLink`.
 */
export function renderMarkdownText(markdown: string, trackLink?: TrackLink) {
  const marked = new Marked({ gfm: true, renderer: createTextRenderer(trackLink) })
  return marked.parse(markdown, { async: false }).trim()
}
