import { API_KEY_SCOPES } from "@chute/core/api-keys"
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
  LOGO_HEIGHT_MAX,
  LOGO_HEIGHT_MIN,
  isPublicDomain,
  isWorkspaceSlug,
  PUBLIC_DOMAIN_RULE,
  readWorkspaceBranding,
  WORKSPACE_SLUG_RULE,
} from "@chute/core/workspaces"
import {
  BlockAction,
  BlockKind,
  BounceType,
  ContactPropertyType,
  ContactStatus,
  EventType,
  MessageStatus,
  RejectReason,
  SesEnforcementStatus,
  SkipReason,
  Stream,
  SubscriptionSource,
  SubscriptionStatus,
  SuppressionReason,
  TopicKind,
} from "@chute/database/generated/client/enums"
import { z } from "zod"
import { env, isLocalStage } from "../env"

/** The Zod every router shares: inputs that name a row, and the rows procedures answer. */

/** A workspace named in a path, by its id (`ws_…`) or its slug. */
export const workspaceInput = z.object({
  workspace: z.string().min(1).describe("The workspace's id or slug."),
})

/** A contact of the workspace named in a path, by its id or its address. */
export const contactKeyInput = workspaceInput.extend({
  contact: z.string().min(1).describe("The contact's id (`ct_…`) or email address."),
})

export const workspaceSlug = z.string().refine(isWorkspaceSlug, WORKSPACE_SLUG_RULE)

/** The host of a workspace's recipient-facing pages, lowercased before it is checked. */
export const publicDomain = z
  .string()
  .trim()
  .toLowerCase()
  .refine(
    domain => isPublicDomain(domain, { allowLocalhost: isLocalStage(env.NODE_ENV) }),
    PUBLIC_DOMAIN_RULE,
  )
  .describe(
    "The host that serves the confirm, unsubscribe and preferences pages, such as `email.example.com`. Point it at Chute before emails link to it.",
  )

/** The host of a workspace's marketing pages and links, lowercased before it is checked. */
export const marketingDomain = z
  .string()
  .trim()
  .toLowerCase()
  .refine(
    domain => isPublicDomain(domain, { allowLocalhost: isLocalStage(env.NODE_ENV) }),
    PUBLIC_DOMAIN_RULE,
  )
  .describe(
    "The host that serves the marketing stream's pages and links, such as one-click unsubscribe, preferences, the web version and the click redirect. It answers the same public routes as `publicDomain`. Point it at Chute before broadcasts link to it.",
  )

/** Where a confirmed double opt-in link redirects. */
export const confirmRedirectUrl = z
  .string()
  .trim()
  .max(BRANDING_URL_MAX_LENGTH)
  .refine(isHttpsUrl, "Use an HTTPS URL.")
  .describe(
    "An HTTPS URL a confirmed subscription redirects to, such as the app's thank-you page. Without one, the public domain shows its own page.",
  )

export const apiKeyScope = z.enum(API_KEY_SCOPES)

/** An optional hex color field of the branding. */
function getBrandingColor(description: string) {
  return z.string().trim().refine(isAccentColor, ACCENT_COLOR_RULE).optional().describe(description)
}

/** What a workspace's emails show of its brand, as a write sets it. */
export const workspaceBranding = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(BRANDING_NAME_MAX_LENGTH)
      .optional()
      .describe("The name the emails sign with. Defaults to the workspace's name."),
    logoUrl: z
      .string()
      .trim()
      .max(BRANDING_URL_MAX_LENGTH)
      .refine(isHttpsUrl, "Use an HTTPS URL.")
      .optional()
      .describe("An HTTPS URL of the logo the email header shows."),
    logoHeight: z
      .number()
      .refine(isLogoHeight, `Use a whole number from ${LOGO_HEIGHT_MIN} to ${LOGO_HEIGHT_MAX}.`)
      .optional()
      .describe("The logo's height in pixels. Its width follows the file's proportions."),
    siteUrl: z
      .string()
      .trim()
      .max(BRANDING_URL_MAX_LENGTH)
      .refine(isHttpsUrl, "Use an HTTPS URL.")
      .optional()
      .describe("An HTTPS URL the email header's logo or name links to."),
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

export const stream = z.enum(Stream)

export const messageStatus = z.enum(MessageStatus)

export const rejectReason = z
  .enum(RejectReason)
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
    .enum(SkipReason)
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
  sentAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  workspaceId: z.string(),
})

const eventOutput = z.object({
  id: z.string(),
  type: z.enum(EventType),
  bounceType: z.enum(BounceType).nullable().describe("Set on a bounce: only `permanent` counts."),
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
  .describe("Where the rate stands against AWS's review and pause lines.")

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
      bounceLevel: rateLevel,
      complaintLevel: rateLevel,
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
        enforcementStatus: z.enum(SesEnforcementStatus),
        max24HourSend: z.number(),
        maxSendRate: z.number(),
        sentLast24Hours: z.number(),
        checkedAt: z.date(),
      }),
    )
    .describe(
      "The latest status of each stream's SES account. Empty until the first check, and always for an API key.",
    ),
})

export const contactStatus = z.enum(ContactStatus)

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

export const contactPropertyType = z.enum(ContactPropertyType)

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

export const topicKind = z.enum(TopicKind)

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

export const subscriptionStatus = z.enum(SubscriptionStatus)

export const subscriptionOutput = z.object({
  topic: topicOutput,
  status: subscriptionStatus
    .nullable()
    .describe("The contact's choice. Null when it made none and the topic's default applies."),
  source: z
    .enum(SubscriptionSource)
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

export const suppressionReason = z.enum(SuppressionReason)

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

export const blockKind = z.enum(BlockKind)

export const blockAction = z
  .enum(BlockAction)
  .describe(
    "`block` stops every workspace from sending to it. `allow` lets it pass the disposable domain check, and a block still wins.",
  )

export const blockOutput = z.object({
  id: z.string(),
  action: blockAction,
  kind: blockKind.describe("`address` for one address, `domain` for a domain and its subdomains."),
  value: z.string().describe("The address, or the domain."),
  note: z.string().nullable().describe("Why it was added."),
  createdAt: z.date(),
  createdById: z.string().nullable().describe("The person who added it. Null for an API key."),
})
