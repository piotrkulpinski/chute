import { API_KEY_SCOPES } from "@chute/core/api-keys"
import { CONTACT_PROPERTY_TYPES } from "@chute/core/contact-properties"
import { RATE_LEVELS } from "@chute/core/deliverability"
import { isMailbox } from "@chute/core/email"
import {
  ACCENT_COLOR_RULE,
  BRANDING_ADDRESS_MAX_LENGTH,
  BRANDING_FONT_FAMILY_MAX_LENGTH,
  BRANDING_NAME_MAX_LENGTH,
  BRANDING_URL_MAX_LENGTH,
  FONT_FAMILY_RULE,
  isAccentColor,
  isFontFamily,
  isHttpsUrl,
  isLogoHeight,
  isPublicDomain,
  isWorkspaceSlug,
  LOGO_HEIGHT_MAX,
  LOGO_HEIGHT_MIN,
  PUBLIC_DOMAIN_RULE,
  readWorkspaceBranding,
  WORKSPACE_SLUG_RULE,
} from "@chute/core/workspaces"
import {
  BLOCK_RULES,
  BLOCK_KINDS,
  BOUNCE_TYPES,
  CONTACT_STATUSES,
  EVENT_TYPES,
  MESSAGE_STATUSES,
  REJECT_REASONS,
  SES_ENFORCEMENT_STATUSES,
  SKIP_REASONS,
  STREAMS,
  SUBSCRIPTION_SOURCES,
  SUBSCRIPTION_STATUSES,
  SUPPRESSION_REASONS,
  TOPIC_KINDS,
} from "@chute/database/enums"
import { z } from "zod"
import { env, isLocalStage } from "../env"

const MAX_PER_PAGE = 100

/** A workspace named in a path, by its id (`ws_…`) or its slug. */
export const workspaceInput = z.object({
  workspace: z.string().min(1).describe("The workspace's id or slug."),
})

/** A contact of the workspace named in a path, by its id or its address. */
export const contactKeyInput = workspaceInput.extend({
  contact: z.string().min(1).describe("The contact's id (`ct_…`) or email address."),
})

export const pageInput = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(MAX_PER_PAGE).default(50),
})

/**
 * A single query value and `name[]=a&name[]=b` both read as a list.
 */
export function getListFilter<T extends z.ZodType>(item: T, maximum?: number) {
  const items = z.array(item)
  return z
    .union([maximum === undefined ? items : items.max(maximum), item.transform(value => [value])])
    .optional()
}

export function getEnumFilter<T extends z.ZodEnum>(values: T) {
  return getListFilter(values, values.options.length)
}

/** The answer of an idempotent create: 201 with a new row, 200 with the one already stored. */
export function getCreatedOrStoredOutput<T extends z.ZodType>(row: T) {
  return z.union([
    z.object({ status: z.literal(201), body: row }),
    z.object({ status: z.literal(200), body: row }),
  ])
}

export const workspaceSlug = z.string().refine(isWorkspaceSlug, WORKSPACE_SLUG_RULE)

/** A host that serves a workspace's public routes, lowercased before it is checked. */
const workspaceDomain = z
  .string()
  .trim()
  .toLowerCase()
  .refine(
    domain => isPublicDomain(domain, { allowLocalhost: isLocalStage(env.NODE_ENV) }),
    PUBLIC_DOMAIN_RULE,
  )

export const publicDomain = workspaceDomain.describe(
  "The host that serves the confirm, unsubscribe and preferences pages, such as `email.example.com`. Point it at Chute before emails link to it.",
)

export const marketingDomain = workspaceDomain.describe(
  "The host that serves the marketing stream's pages and links, such as one-click unsubscribe, preferences, the web version and the click redirect. It answers the same public routes as `publicDomain`. Point it at Chute before broadcasts link to it.",
)

const httpsUrl = z
  .string()
  .trim()
  .max(BRANDING_URL_MAX_LENGTH)
  .refine(isHttpsUrl, "Use an HTTPS URL.")

export const confirmRedirectUrl = httpsUrl.describe(
  "An HTTPS URL a confirmed subscription redirects to, such as the app's thank-you page. Without one, the public domain shows its own page.",
)

export const apiKeyScope = z.enum(API_KEY_SCOPES)

/** An optional hex color field of the branding. */
function getBrandingColor(description: string) {
  return z.string().trim().refine(isAccentColor, ACCENT_COLOR_RULE).optional().describe(description)
}

export const workspaceBranding = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(BRANDING_NAME_MAX_LENGTH)
      .optional()
      .describe("The name the emails sign with. Defaults to the workspace's name."),
    logoUrl: httpsUrl.optional().describe("An HTTPS URL of the logo the email header shows."),
    logoHeight: z
      .number()
      .refine(isLogoHeight, `Use a whole number from ${LOGO_HEIGHT_MIN} to ${LOGO_HEIGHT_MAX}.`)
      .optional()
      .describe("The logo's height in pixels. Its width follows the file's proportions."),
    siteUrl: httpsUrl.optional().describe("An HTTPS URL the email header's logo or name links to."),
    accentColor: getBrandingColor(
      "A hex color for links, and for buttons without `buttonColor`, such as `#0f766e`.",
    ),
    textColor: getBrandingColor("A hex color for body text."),
    headingColor: getBrandingColor("A hex color for headings."),
    buttonColor: getBrandingColor("A hex color for the background of buttons."),
    buttonTextColor: getBrandingColor("A hex color for the label of buttons."),
    backgroundColor: getBrandingColor("A hex color for the page around the email's content."),
    fontFamily: z
      .string()
      .trim()
      .max(BRANDING_FONT_FAMILY_MAX_LENGTH)
      .refine(isFontFamily, FONT_FAMILY_RULE)
      .optional()
      .describe("A CSS font stack, such as `'Inter', Helvetica, Arial, sans-serif`."),
    footerAddress: z
      .string()
      .trim()
      .min(1)
      .max(BRANDING_ADDRESS_MAX_LENGTH)
      .optional()
      .describe("The postal address the email footer shows."),
  })
  .strict()

export const workspaceOutput = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  publicDomain: z.string().nullable(),
  marketingDomain: z.string().nullable(),
  confirmRedirectUrl: z.string().nullable(),
  transactionalFrom: z.string().nullable(),
  transactionalReplyTo: z.string().nullable(),
  marketingFrom: z.string().nullable(),
  marketingReplyTo: z.string().nullable(),
  layoutKey: z
    .string()
    .nullable()
    .describe("The layout that renders the workspace's broadcasts. Null renders the default one."),
  branding: z
    .unknown()
    .transform(readWorkspaceBranding)
    .pipe(workspaceBranding)
    .describe("What the workspace's emails show of its brand. Empty when none is set."),
  createdAt: z.date(),
  updatedAt: z.date(),
})

export const apiKeyOutput = z.object({
  id: z.string(),
  name: z.string(),
  keyHint: z.string().describe("The token's last four characters."),
  scopes: z.array(z.string()),
  lastUsedAt: z.date().nullable(),
  revokedAt: z.date().nullable(),
  createdAt: z.date(),
  workspaceId: z.string(),
  createdById: z.string().nullable(),
})

export const mailbox = z
  .string()
  .trim()
  .refine(isMailbox, "Use an address, alone or with a name: `Name <hello@example.com>`.")

export const stream = z.enum(STREAMS)

export const messageStatus = z.enum(MESSAGE_STATUSES)

export const rejectReason = z
  .enum(REJECT_REASONS)
  .describe(
    "Why Chute refused the address: `invalid_format` for an address no mail server accepts, `no_mail_host` for a domain without a mail server, `disposable` for a throwaway address domain, `blocked` for an address or domain blocked for every workspace.",
  )

export const messageOutput = z.object({
  id: z.string(),
  stream,
  to: z.string().describe("The recipient's address, lowercased."),
  toName: z
    .string()
    .nullable()
    .describe(
      "The recipient's display name exactly as the `To` header carried it, RFC 2047 encoded words included.",
    ),
  from: z.string(),
  replyTo: z.string().nullable(),
  subject: z.string(),
  templateKey: z.string().nullable(),
  dedupeKey: z.string().nullable(),
  status: messageStatus.describe("`failed` and `skipped` carry the reason in `statusReason`."),
  statusReason: z.string().nullable(),
  skipReason: z
    .enum(SKIP_REASONS)
    .nullable()
    .describe(
      "Why a `skipped` message was never sent: `suppressed` for an address on the suppression list, `unsubscribed` for a contact not subscribed to the topic.",
    ),
  rejectReason: rejectReason
    .nullable()
    .describe(
      "Why Chute refused to send a `failed` message before it reached SES, or null. A send that answered 422 stores its message with this reason.",
    ),
  sesMessageId: z.string().nullable(),
  attempts: z.number().int(),
  scheduledAt: z
    .date()
    .nullable()
    .describe("When a scheduled send goes out. Null for a send queued at once."),
  sentAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  workspaceId: z.string(),
})

const eventOutput = z.object({
  id: z.string(),
  type: z.enum(EVENT_TYPES),
  bounceType: z.enum(BOUNCE_TYPES).nullable().describe("Set on a bounce: only `permanent` counts."),
  subType: z.string().nullable().describe("SES's finer reason, such as `NoEmail` or `abuse`."),
  occurredAt: z.date(),
})

export const messageDetailOutput = messageOutput.extend({
  html: z.string().nullable().describe("The HTML body. Null for an API key."),
  text: z.string().nullable().describe("The plain-text body. Null for an API key."),
  events: z.array(eventOutput).describe("Every event the message collected, oldest first."),
})

const rateLevel = z
  .enum(RATE_LEVELS)
  .nullable()
  .describe(
    "Where the rate stands against approximate review and pause lines, since AWS publishes no exact ones. The account's status is `enforcementStatus`. Null without a rate.",
  )

const dailyCounts = z.object({
  day: z.date().describe("Midnight UTC of the day."),
  sends: z.number().int(),
  deliveries: z.number().int(),
  hardBounces: z.number().int(),
  complaints: z.number().int(),
})

export const overviewOutput = z.object({
  period: z.number().int().describe("The number of days covered, today included."),
  since: z.date(),
  until: z.date(),
  streams: z.array(
    dailyCounts.omit({ day: true }).extend({
      stream,
      deliveryRate: z.number(),
      bounceRate: z.number().describe("Hard bounces as a fraction of sends."),
      complaintRate: z.number().describe("Complaints as a fraction of sends."),
      daily: z.array(dailyCounts),
    }),
  ),
  accounts: z
    .array(
      z.object({
        stream,
        region: z.string(),
        sendingEnabled: z.boolean(),
        productionAccessEnabled: z.boolean(),
        enforcementStatus: z.enum(SES_ENFORCEMENT_STATUSES),
        max24HourSend: z.number(),
        maxSendRate: z.number(),
        sentLast24Hours: z.number(),
        bounceRate: z
          .number()
          .nullable()
          .describe(
            "The hard bounce rate AWS judges the account by, as a fraction: `Reputation.BounceRate` in CloudWatch. It covers every workspace and no fixed period. Null when AWS published none in the last 14 days or the read failed.",
          ),
        complaintRate: z
          .number()
          .nullable()
          .describe(
            "The complaint rate AWS judges the account by, as `bounceRate`: `Reputation.ComplaintRate` in CloudWatch.",
          ),
        ratesMeasuredAt: z
          .date()
          .nullable()
          .describe("When AWS measured the older of the two rates. Null without a rate."),
        bounceLevel: rateLevel,
        complaintLevel: rateLevel,
        checkedAt: z.date(),
      }),
    )
    .describe(
      "The latest status of each stream's SES account, with the rates AWS judges it by. Empty until the first check, and always for an API key.",
    ),
})

export const contactStatus = z.enum(CONTACT_STATUSES)

const propertyValue = z.union([z.string(), z.number(), z.boolean()])

export const contactOutput = z.object({
  id: z.string(),
  email: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  status: contactStatus,
  properties: z
    .record(z.string(), propertyValue)
    .describe("Values keyed by property name. A date is a full ISO 8601 string in UTC."),
  source: z.string().nullable().describe("Where the contact came from, set when it was created."),
  lastClickedAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  workspaceId: z.string(),
})

export const contactPropertyType = z.enum(CONTACT_PROPERTY_TYPES)

export const contactPropertyOutput = z.object({
  id: z.string(),
  name: z.string().describe("The key in a contact's `properties`."),
  type: contactPropertyType,
  label: z.string(),
  options: z.array(z.string()).describe("The allowed values of an `enum` property."),
  createdAt: z.date(),
  updatedAt: z.date(),
  workspaceId: z.string(),
})

export const topicKind = z.enum(TOPIC_KINDS)

export const topicOutput = z.object({
  id: z.string(),
  key: z.string().describe("How a send names the topic."),
  name: z.string(),
  description: z.string().nullable(),
  kind: topicKind,
  defaultSubscribed: z
    .boolean()
    .describe("Whether a contact without a choice counts as subscribed. False makes it opt-in."),
  createdAt: z.date(),
  updatedAt: z.date(),
  workspaceId: z.string(),
})

export const subscriptionStatus = z.enum(SUBSCRIPTION_STATUSES)

export const subscriptionOutput = z.object({
  topic: topicOutput,
  status: subscriptionStatus
    .nullable()
    .describe("The contact's choice. Null when it made none and the topic's default applies."),
  source: z
    .enum(SUBSCRIPTION_SOURCES)
    .nullable()
    .describe(
      "Who changed it last: an API key, a person in the web app, a spam complaint, or the contact confirming a double opt-in request.",
    ),
  changedAt: z.date().nullable(),
  isSubscribed: z
    .boolean()
    .describe(
      "Whether a send with this topic reaches the contact. A contact that complained is never subscribed.",
    ),
})

export const suppressionReason = z.enum(SUPPRESSION_REASONS)

export const suppressionOutput = z.object({
  id: z.string(),
  email: z.string(),
  reason: suppressionReason,
  note: z.string().nullable().describe("Where an address added through the API came from."),
  eventId: z.string().nullable().describe("The SES bounce or complaint that added or raised it."),
  createdAt: z.date(),
  workspaceId: z
    .string()
    .nullable()
    .describe(
      "Null for an account-wide suppression, which holds in every workspace. A permanent bounce is always account-wide.",
    ),
  sourceWorkspaceId: z
    .string()
    .nullable()
    .describe(
      "The workspace whose email bounced or complained, or that reported the address. Null once that workspace is deleted.",
    ),
})

export const blockKind = z.enum(BLOCK_KINDS)

export const blockRule = z
  .enum(BLOCK_RULES)
  .describe(
    "`block` stops every workspace from sending to it. `allow` lets it pass the disposable domain check, and a block still wins.",
  )

export const blockOutput = z.object({
  id: z.string(),
  rule: blockRule,
  kind: blockKind.describe("`address` for one address, `domain` for a domain and its subdomains."),
  value: z.string().describe("The address, or the domain."),
  note: z.string().nullable().describe("Why it was added."),
  createdAt: z.date(),
  createdById: z.string().nullable().describe("The person who added it. Null for an API key."),
})
