import { slugify } from "@underpin/utils"
import { DOMAIN_LABEL_SOURCE, findMailboxDomain } from "./email"

/**
 * The rules for a workspace's slug, the short name an agent or a URL uses for it, for the
 * branding its emails show, and for the public domain that serves its recipients' pages.
 */

/** What a workspace's emails show of its brand. Every field is optional. */
export interface WorkspaceBranding {
  /** The name the emails sign with. The workspace's name applies when left out. */
  name?: string
  /** An HTTPS URL of the logo the email header shows. */
  logoUrl?: string
  /** The logo's height in pixels. Its width follows the file's proportions. */
  logoHeight?: number
  /** An HTTPS URL the logo, or the name standing in for it, links to. */
  siteUrl?: string
  /** A hex color, such as `#0f766e`, for links, and for buttons unless `buttonColor` is set. */
  accentColor?: string
  /** A hex color for body text. */
  textColor?: string
  /** A hex color for headings. */
  headingColor?: string
  /** A hex color for the background of buttons. */
  buttonColor?: string
  /** A hex color for the label of buttons. */
  buttonTextColor?: string
  /** A hex color for the page around the content. */
  backgroundColor?: string
  /** A CSS font stack, such as `'Inter', Helvetica, Arial, sans-serif`. */
  fontFamily?: string
  /** The postal address the footer shows, which marketing email must carry by law. */
  footerAddress?: string
}

/** A workspace's branding with a name always: the branding's own, or the workspace's. */
export interface NamedWorkspaceBranding extends WorkspaceBranding {
  name: string
}

interface BrandedWorkspace {
  name: string
  /** The stored value, which `readWorkspaceBranding` checks. */
  branding: unknown
}

interface WorkspaceSenders {
  transactionalFrom: string | null
  marketingFrom: string | null
}

// Leaves room for base64 and the rest of the settings in a 64 KiB request.
export const WORKSPACE_ICON_MAX_BYTES = 42 * 1024

export const BRANDING_NAME_MAX_LENGTH = 100

export const BRANDING_URL_MAX_LENGTH = 2048

export const BRANDING_ADDRESS_MAX_LENGTH = 500

export const BRANDING_FONT_FAMILY_MAX_LENGTH = 200

export const LOGO_HEIGHT_MIN = 16

export const LOGO_HEIGHT_MAX = 96

// The longest value `ACCENT_COLOR_PATTERN` matches, `#rrggbb`.
const ACCENT_COLOR_MAX_LENGTH = 7

const ACCENT_COLOR_PATTERN = /^#(?:[\da-f]{3}|[\da-f]{6})$/i

export const ACCENT_COLOR_RULE = "Use a hex color such as #0f766e."

/**
 * Font names, single quotes, commas, dots, hyphens and spaces. A layout writes the stack into a
 * double-quoted `style` attribute, so a double quote, a semicolon or a parenthesis would let a
 * value break out of the font declaration. Each quote must close, or the open string would
 * swallow the declarations after it.
 */
const FONT_FAMILY_PATTERN = /^[\w ,.-]*(?:'[\w ,.-]*'[\w ,.-]*)*$/

/** What a valid font stack is, as a form or an API refusal says it. */
export const FONT_FAMILY_RULE =
  "Use font names separated by commas, such as 'Inter', Helvetica, Arial, sans-serif. Quote a name with single quotes."

// Lowercase letters and digits in hyphen-separated runs.
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SLUG_MIN_LENGTH = 2
const SLUG_MAX_LENGTH = 48

/**
 * The first path segments the app and the API own. A workspace's pages sit at `/<slug>` on the
 * same origin, so a workspace with one of these slugs would be hidden behind that page or route.
 * `assets` and `src` are where the built app and the Vite dev server serve their files, and
 * `confirm`, `preferences` and `unsubscribe` are the recipients' pages on a public domain.
 */
const RESERVED_SLUGS = new Set([
  "api",
  "assets",
  "confirm",
  "healthz",
  "login",
  "mcp",
  "metrics",
  "preferences",
  "register",
  "rpc",
  "src",
  "unsubscribe",
  "v1",
])

// One DNS label, lowercase only.
const DOMAIN_LABEL_PATTERN = new RegExp(`^${DOMAIN_LABEL_SOURCE}$`)

const PUBLIC_DOMAIN_MAX_LENGTH = 253

/** A label of digits alone. No top-level domain is one, so a name ending in one is an IP address. */
const NUMERIC_LABEL_PATTERN = /^\d+$/

/** The top-level domain that always resolves to this machine. */
const LOCALHOST_LABEL = "localhost"

export const PUBLIC_DOMAIN_RULE =
  "Use a host name with at least two parts, such as news.example.com, without https://, a path or an IP address."

export const WORKSPACE_SLUG_RULE =
  "Use 2 to 48 lowercase letters and digits, in runs joined by hyphens. A name the app uses for its own pages, such as api or login, is taken."

/** Whether a string is a valid workspace slug, and not one the app keeps for its own paths. */
export function isWorkspaceSlug(value: string) {
  return (
    value.length >= SLUG_MIN_LENGTH &&
    value.length <= SLUG_MAX_LENGTH &&
    SLUG_PATTERN.test(value) &&
    !RESERVED_SLUGS.has(value)
  )
}

/**
 * A slug derived from a workspace's name, cut to the longest valid length. The result may
 * still be too short or reserved, so callers check it with `isWorkspaceSlug`.
 */
export function formatWorkspaceSlug(name: string) {
  return slugify(name).slice(0, SLUG_MAX_LENGTH).replace(/-+$/, "")
}

interface PublicDomainOptions {
  /** Whether a name under `localhost` passes. Only a local stack can serve one. */
  allowLocalhost?: boolean
}

/**
 * Whether a value is a lowercase host name with at least two labels, such as
 * `news.example.com`: no scheme, port, path, trailing dot or IP address. `news.localhost` passes
 * unless `allowLocalhost` is false, so a local stack can serve the public pages to a browser
 * without a hosts file.
 */
export function isPublicDomain(value: string, { allowLocalhost = true }: PublicDomainOptions = {}) {
  if (value.length > PUBLIC_DOMAIN_MAX_LENGTH) return false

  const labels = value.split(".")
  const topLevel = labels.at(-1) ?? ""
  if (NUMERIC_LABEL_PATTERN.test(topLevel)) return false
  if (!allowLocalhost && topLevel === LOCALHOST_LABEL) return false

  return labels.length >= 2 && labels.every(label => DOMAIN_LABEL_PATTERN.test(label))
}

export function isAccentColor(value: string) {
  return ACCENT_COLOR_PATTERN.test(value)
}

/** Whether a value is a CSS font stack a layout can write into a `style` attribute. */
export function isFontFamily(value: string) {
  return value.length > 0 && FONT_FAMILY_PATTERN.test(value)
}

/** Whether a value is a whole number of pixels a logo may be tall. */
export function isLogoHeight(value: number) {
  return Number.isInteger(value) && value >= LOGO_HEIGHT_MIN && value <= LOGO_HEIGHT_MAX
}

/** Whether a value is an HTTPS URL, which is what an email may load a logo from. */
export function isHttpsUrl(value: string) {
  if (!URL.canParse(value)) return false

  return new URL(value).protocol === "https:"
}

/** A trimmed string field of at most `maxLength` characters that passes the check. */
function findText(
  record: Record<string, unknown>,
  key: string,
  maxLength: number,
  isValid?: (value: string) => boolean,
) {
  const value = record[key]
  if (typeof value !== "string") return

  const trimmed = value.trim()
  if (!trimmed || trimmed.length > maxLength || (isValid && !isValid(trimmed))) return

  return trimmed
}

/** A stored hex color, when it is one `isAccentColor` accepts. */
function findColor(record: Record<string, unknown>, key: string) {
  return findText(record, key, ACCENT_COLOR_MAX_LENGTH, isAccentColor)
}

/** A stored logo height, when it is one `isLogoHeight` accepts. */
function findLogoHeight(record: Record<string, unknown>) {
  const value = record.logoHeight
  if (typeof value !== "number" || !isLogoHeight(value)) return

  return value
}

/**
 * A stored `branding` value as `WorkspaceBranding`. A field that is missing, empty, too long or
 * invalid, such as in a hand-edited row, is left out, so the layout falls back to its default
 * for it and the API's output schema never refuses a stored value.
 */
export function readWorkspaceBranding(value: unknown): WorkspaceBranding {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {}

  const record = value as Record<string, unknown>
  const branding: WorkspaceBranding = {
    name: findText(record, "name", BRANDING_NAME_MAX_LENGTH),
    logoUrl: findText(record, "logoUrl", BRANDING_URL_MAX_LENGTH, isHttpsUrl),
    logoHeight: findLogoHeight(record),
    siteUrl: findText(record, "siteUrl", BRANDING_URL_MAX_LENGTH, isHttpsUrl),
    accentColor: findColor(record, "accentColor"),
    textColor: findColor(record, "textColor"),
    headingColor: findColor(record, "headingColor"),
    buttonColor: findColor(record, "buttonColor"),
    buttonTextColor: findColor(record, "buttonTextColor"),
    backgroundColor: findColor(record, "backgroundColor"),
    fontFamily: findText(record, "fontFamily", BRANDING_FONT_FAMILY_MAX_LENGTH, isFontFamily),
    footerAddress: findText(record, "footerAddress", BRANDING_ADDRESS_MAX_LENGTH),
  }

  return Object.fromEntries(
    Object.entries(branding).filter(entry => entry[1] !== undefined),
  ) as WorkspaceBranding
}

/** The branding a workspace's emails and pages show, named after the workspace by default. */
export function getWorkspaceBranding(workspace: BrandedWorkspace): NamedWorkspaceBranding {
  const branding = readWorkspaceBranding(workspace.branding)
  return { ...branding, name: branding.name ?? workspace.name }
}

export function findWorkspaceSenderDomain(workspace: WorkspaceSenders) {
  const sender = workspace.transactionalFrom ?? workspace.marketingFrom
  if (sender) return findMailboxDomain(sender)

  return
}
