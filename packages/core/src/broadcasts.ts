import { isHttpsUrl } from "./workspaces"

/**
 * The rules for broadcasts that every surface shares: the statuses and the moves between them,
 * the limits of each field, and the block syntax a body's Markdown carries. The API checks a body
 * with `getBroadcastBodyIssues` before it stores one, and the layouts render the segments
 * `parseBroadcastBody` returns, so the editor, the API and the email never read a body apart.
 */

/** Where a broadcast stands, from its first draft to its last copy sent. */
export const BROADCAST_STATUSES = [
  "draft",
  "awaiting_approval",
  "approved",
  "scheduled",
  "sending",
  "paused",
  "sent",
  "cancelled",
] as const

export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number]

export const BROADCAST_SUBJECT_MAX_LENGTH = 200

export const BROADCAST_PREHEADER_MAX_LENGTH = 200

/** About 20 pages of text, far past any issue, and well under the API's 64 KB body limit. */
export const BROADCAST_BODY_MAX_LENGTH = 50_000

/** The most addresses one test send reaches, so a test cannot stand in for a send to a list. */
export const BROADCAST_TEST_MAX_RECIPIENTS = 5

/** One piece of a body: Markdown, or a block on a line of its own. */
export type BroadcastSegment =
  | { kind: "markdown"; text: string }
  | { kind: "button"; label: string; url: string }
  | { kind: "image"; alt: string; url: string; href?: string }
  | { kind: "tool"; name: string; url: string; description?: string; logoUrl?: string }

/** A line of a body that looks like a block but is not a valid one. Lines count from 1. */
export interface BroadcastBodyIssue {
  line: number
  message: string
}

type BlockKind = Exclude<BroadcastSegment["kind"], "markdown">

type BlockSegment = Exclude<BroadcastSegment, { kind: "markdown" }>

/** A block line as read: its segment, or a message saying why it is not a valid block. */
type BlockResult = { segment: BlockSegment } | { message: string }

/** What `readBody` yields: a Markdown run, or a block line with its line number. */
type BodyPart = { markdown: string } | { line: number; block: BlockResult }

/** The blocks a body may hold, each on a line of its own, with what it writes and what it takes. */
const BROADCAST_BLOCKS: Record<BlockKind, { syntax: string; attributes: string[] }> = {
  button: { syntax: "::button[Label](https://example.com)", attributes: [] },
  image: {
    syntax: '::image[Alt text](https://example.com/image.png){href="https://…"}',
    attributes: ["href"],
  },
  tool: {
    syntax: '::tool[Name](https://example.com){description="…" logo="https://…/logo.png"}',
    attributes: ["description", "logo"],
  },
}

/** How a body writes its blocks, as the API and the editor describe it. */
export const BROADCAST_BODY_RULE = [
  "Markdown, with blocks on lines of their own:",
  ...Object.values(BROADCAST_BLOCKS).map(block => `\`${block.syntax}\``),
  "Every URL is HTTPS. Attributes in braces are optional.",
].join(" ")

// `::kind[text](url)` and optional `{name="value" …}`, alone on a line.
const BLOCK_PATTERN = /^::([a-z]+)\[([^\]]*)\]\(([^)\s]*)\)(?:\{(.*)\})?\s*$/

// One `name="value"` pair. A value holds no double quote.
const ATTRIBUTE_PATTERN = /\s*([a-z]+)="([^"]*)"\s*/y

// A line that opens or closes a fenced code block. A block inside one is code, not a block.
const FENCE_PATTERN = /^\s{0,3}(?:```|~~~)/

// A block line may be indented up to three spaces, as a Markdown paragraph may. Four or more make
// it an indented code block, which stays Markdown.
const BLOCK_LINE_PATTERN = /^ {0,3}::/

function isBlockKind(value: string): value is BlockKind {
  return Object.hasOwn(BROADCAST_BLOCKS, value)
}

/** The attributes of a block, or a message saying what is wrong with them. */
function parseAttributes(
  kind: BlockKind,
  source: string | undefined,
): { attributes: Record<string, string> } | { message: string } {
  const attributes: Record<string, string> = {}
  if (source === undefined) return { attributes }

  ATTRIBUTE_PATTERN.lastIndex = 0
  while (ATTRIBUTE_PATTERN.lastIndex < source.length) {
    const match = ATTRIBUTE_PATTERN.exec(source)
    if (!match) return { message: 'Write attributes as name="value", separated by spaces.' }

    const [, name = "", value = ""] = match
    if (!BROADCAST_BLOCKS[kind].attributes.includes(name)) {
      return { message: `A ${kind} block takes no "${name}" attribute.` }
    }

    // An empty value counts as left out.
    if (value.trim()) attributes[name] = value.trim()
  }

  return { attributes }
}

/** A block line as a segment, or a message saying why it is not a valid block. */
function parseBlock(line: string): BlockResult {
  const match = BLOCK_PATTERN.exec(line)
  if (!match) return { message: "Write a block as ::kind[text](https://…) on a line of its own." }

  const [, kind = "", text = "", url = "", attributeSource] = match
  if (!isBlockKind(kind)) {
    return { message: `There is no "${kind}" block. Use button, image or tool.` }
  }

  const parsed = parseAttributes(kind, attributeSource)
  if (!("attributes" in parsed)) return parsed

  const { attributes } = parsed
  const urls = [url, attributes.href, attributes.logo].filter(value => value !== undefined)
  if (!urls.every(isHttpsUrl)) return { message: "Every URL in a block must start with https://." }

  const label = text.trim()
  if (kind !== "image" && !label) return { message: `A ${kind} block needs text in its brackets.` }

  if (kind === "button") return { segment: { kind, label, url } }
  if (kind === "image") return { segment: { kind, alt: label, url, href: attributes.href } }

  return {
    segment: {
      kind,
      name: label,
      url,
      description: attributes.description,
      logoUrl: attributes.logo,
    },
  }
}

function* readBody(body: string): Generator<BodyPart> {
  const lines = body.split(/\r?\n/)
  let markdown: string[] = []
  let isInFence = false

  for (const [index, line] of lines.entries()) {
    if (FENCE_PATTERN.test(line)) isInFence = !isInFence

    if (isInFence || !BLOCK_LINE_PATTERN.test(line)) {
      markdown.push(line)
      continue
    }

    if (markdown.some(text => text.trim())) yield { markdown: markdown.join("\n") }
    markdown = []
    yield { line: index + 1, block: parseBlock(line.trim()) }
  }

  if (markdown.some(text => text.trim())) yield { markdown: markdown.join("\n") }
}

/**
 * The body as Markdown runs and blocks, in order. A line that starts with `::` outside a fenced
 * code block, after at most three spaces, is a block. One that is not a valid block is left out
 * here: check a body with `getBroadcastBodyIssues` before storing it.
 */
export function parseBroadcastBody(body: string): BroadcastSegment[] {
  const segments: BroadcastSegment[] = []

  for (const part of readBody(body)) {
    if ("markdown" in part) segments.push({ kind: "markdown", text: part.markdown })
    else if ("segment" in part.block) segments.push(part.block.segment)
  }

  return segments
}

/** Every block line of the body that is not a valid block, with what is wrong with it. */
export function getBroadcastBodyIssues(body: string): BroadcastBodyIssue[] {
  const issues: BroadcastBodyIssue[] = []

  for (const part of readBody(body)) {
    if ("block" in part && "message" in part.block) {
      issues.push({ line: part.line, message: part.block.message })
    }
  }

  return issues
}

/**
 * The statuses a person or an agent may still change a broadcast in. A change to one awaiting
 * approval moves it back to `draft`, since a person approves only what was scheduled.
 */
export const EDITABLE_BROADCAST_STATUSES: readonly BroadcastStatus[] = [
  "draft",
  "awaiting_approval",
]

/**
 * The statuses a person may cancel a broadcast from. One that is sending stops through a pause,
 * and one that ended stays as it ended.
 */
export const CANCELLABLE_BROADCAST_STATUSES: readonly BroadcastStatus[] = [
  "draft",
  "awaiting_approval",
  "approved",
  "scheduled",
  "paused",
]

/**
 * The statuses in which a broadcast holds its segment: from the request for approval until it
 * ends. A person approves the recipients the segment selects, so its conditions, sort and limit
 * stay as they were, and it cannot be deleted, until the broadcast is sent or cancelled.
 */
export const SEGMENT_HOLDING_BROADCAST_STATUSES: readonly BroadcastStatus[] = [
  "awaiting_approval",
  "approved",
  "scheduled",
  "sending",
  "paused",
]

/** Whether a person or an agent may still change the broadcast's content and settings. */
export function isBroadcastEditable(status: BroadcastStatus) {
  return EDITABLE_BROADCAST_STATUSES.includes(status)
}

/** Whether a person may cancel the broadcast. */
export function isBroadcastCancellable(status: BroadcastStatus) {
  return CANCELLABLE_BROADCAST_STATUSES.includes(status)
}
