import { BROADCAST_STATUSES } from "@chute/core/broadcasts"
import { CONTACT_PROPERTY_TYPES, type ContactProperties } from "@chute/core/contact-properties"
import {
  SEGMENT_DATE_FIELDS,
  SEGMENT_SORT_DIRECTIONS,
  type SegmentFilter,
} from "@chute/core/segments"
import type { WorkspaceBranding } from "@chute/core/workspaces"
import { sql } from "drizzle-orm"
import {
  check,
  customType,
  doublePrecision,
  foreignKey,
  index,
  integer,
  boolean,
  jsonb,
  pgEnum,
  snakeCase,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core"
import { primaryId } from "./ids"

const bytes = customType<{ data: Uint8Array<ArrayBuffer>; driverData: Buffer }>({
  dataType() {
    return "bytea"
  },
  toDriver(value) {
    return Buffer.from(value)
  },
  fromDriver(value) {
    return new Uint8Array(value)
  },
})

function instant() {
  return timestamp({ withTimezone: true, precision: 3 })
}

export const blockKind = pgEnum("block_kind", ["address", "domain"])
export const blockAction = pgEnum("block_action", ["block", "allow"])
export const broadcastStatus = pgEnum("broadcast_status", BROADCAST_STATUSES)
export const consentMethod = pgEnum("consent_method", ["double_opt_in", "import", "api"])
export const contactStatus = pgEnum("contact_status", [
  "pending",
  "active",
  "unsubscribed",
  "bounced",
  "complained",
])
export const contactPropertyType = pgEnum("contact_property_type", CONTACT_PROPERTY_TYPES)
export const sesEnforcementStatus = pgEnum("ses_enforcement_status", [
  "healthy",
  "probation",
  "shutdown",
  "unknown",
])
export const rateMetric = pgEnum("rate_metric", ["bounce", "complaint"])
export const verificationStatus = pgEnum("verification_status", [
  "not_started",
  "pending",
  "success",
  "failed",
  "temporary_failure",
])
export const eventType = pgEnum("event_type", ["delivery", "bounce", "complaint", "click"])
export const bounceType = pgEnum("bounce_type", ["permanent", "transient", "undetermined"])
export const messageStatus = pgEnum("message_status", [
  "queued",
  "sent",
  "delivered",
  "bounced",
  "complained",
  "failed",
  "skipped",
])
export const skipReason = pgEnum("skip_reason", ["suppressed", "unsubscribed"])
export const rejectReason = pgEnum("reject_reason", [
  "invalid_format",
  "no_mail_host",
  "disposable",
  "blocked",
])
export const segmentSortField = pgEnum("segment_sort_field", SEGMENT_DATE_FIELDS)
export const segmentSortDirection = pgEnum("segment_sort_direction", SEGMENT_SORT_DIRECTIONS)
export const suppressionReason = pgEnum("suppression_reason", ["bounce", "complaint", "manual"])
export const topicKind = pgEnum("topic_kind", ["marketing", "notification"])
export const subscriptionStatus = pgEnum("subscription_status", ["subscribed", "unsubscribed"])
export const subscriptionSource = pgEnum("subscription_source", [
  "api",
  "person",
  "complaint",
  "confirmation",
  "one_click",
  "preferences",
])
export const stream = pgEnum("stream", ["transactional", "marketing"])

export const users = snakeCase.table(
  "users",
  {
    id: primaryId("User"),
    name: text().notNull(),
    email: text().notNull(),
    emailVerified: boolean().notNull().default(false),
    image: text(),
    // Set once the person confirmed a code from their authenticator app. Every session needs it.
    twoFactorEnabled: boolean().notNull().default(false),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  table => [uniqueIndex("users_email_key").on(table.email)],
)

export const accounts = snakeCase.table(
  "accounts",
  {
    id: primaryId("Account"),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text().notNull(),
    providerId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: instant(),
    refreshTokenExpiresAt: instant(),
    scope: text(),
    password: text(),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  table => [index("accounts_user_id_idx").on(table.userId)],
)

export const sessions = snakeCase.table(
  "sessions",
  {
    id: primaryId("Session"),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text().notNull(),
    expiresAt: instant().notNull(),
    ipAddress: text(),
    userAgent: text(),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  table => [
    uniqueIndex("sessions_token_key").on(table.token),
    index("sessions_user_id_idx").on(table.userId),
  ],
)

export const twoFactors = snakeCase.table(
  "two_factors",
  {
    id: primaryId("TwoFactor"),
    secret: text().notNull(),
    backupCodes: text().notNull(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    verified: boolean().default(true),
    failedVerificationCount: integer().default(0),
    lockedUntil: instant(),
  },
  table => [uniqueIndex("two_factors_user_id_key").on(table.userId)],
)

export const verifications = snakeCase.table(
  "verifications",
  {
    id: primaryId("Verification"),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: instant().notNull(),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  table => [index("verifications_identifier_idx").on(table.identifier)],
)

export const workspaces = snakeCase.table(
  "workspaces",
  {
    id: primaryId("Workspace"),
    name: text().notNull(),
    // Unique and URL-safe (`@chute/core/workspaces`), so an agent can name a workspace by it.
    slug: text().notNull(),
    // The host that serves the recipient-facing pages and links, such as `email.example.com`.
    publicDomain: text(),
    // The host that serves the marketing stream's pages and links (one-click unsubscribe,
    // preferences, web version, click redirect), such as `news.example.com`. It reaches the same
    // public routes as `publicDomain`, and no host may belong to two workspaces.
    marketingDomain: text(),
    // Where a confirmed double opt-in link sends the person, such as the app's thank-you page.
    // Without one, the public domain shows its own confirmation page.
    confirmRedirectUrl: text(),
    // The sender identity per stream, as a full `From` value (`Name <hello@example.com>`).
    transactionalFrom: text(),
    transactionalReplyTo: text(),
    marketingFrom: text(),
    marketingReplyTo: text(),
    // The switcher prefers the uploaded icon over the sender's favicon.
    icon: bytes(),
    favicon: bytes(),
    // The name, logo, accent color and footer address the workspace's email layout shows, read
    // with `readWorkspaceBranding` from `@chute/core/workspaces`.
    branding: jsonb().$type<WorkspaceBranding>(),
    // Signs the links in the workspace's emails, such as a confirmation link. Generated by
    // Postgres from two random UUIDs, 64 hex characters. Every query leaves it out unless it asks.
    tokenSecret: text()
      .notNull()
      .default(sql`replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')`),
    // Which layout in `@chute/layouts` renders this workspace's broadcasts.
    layoutKey: text(),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  table => [
    uniqueIndex("workspaces_slug_key").on(table.slug),
    uniqueIndex("workspaces_public_domain_key").on(table.publicDomain),
    uniqueIndex("workspaces_marketing_domain_key").on(table.marketingDomain),
  ],
)

export const domains = snakeCase.table(
  "domains",
  {
    id: primaryId("Domain"),
    // The domain as SES knows it, such as `example.com`.
    name: text().notNull(),
    stream: stream().notNull(),
    identityStatus: verificationStatus().notNull().default("not_started"),
    dkimStatus: verificationStatus().notNull().default("not_started"),
    mailFromDomain: text(),
    mailFromStatus: verificationStatus().notNull().default("not_started"),
    // The records to publish, as `{ type, name, value }` objects.
    dnsRecords: jsonb().$type<Record<string, unknown>[]>().notNull().default([]),
    lastCheckedAt: instant(),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  table => [
    uniqueIndex("domains_workspace_id_name_stream_key").on(
      table.workspaceId,
      table.name,
      table.stream,
    ),
  ],
)

export const apiKeys = snakeCase.table(
  "api_keys",
  {
    id: primaryId("ApiKey"),
    name: text().notNull(),
    keyHash: text().notNull(),
    // The token's last four characters, so a list can tell keys apart without exposing them.
    keyHint: text().notNull(),
    // What the key may do, from `API_KEY_SCOPES` in `@chute/core/api-keys`. Strings rather than
    // a Postgres enum, since a scope such as `broadcasts:draft` is no valid enum name.
    scopes: text().array().notNull(),
    lastUsedAt: instant(),
    // Set when the key is revoked. A revoked key authenticates nothing and stays listed.
    revokedAt: instant(),
    createdAt: instant().notNull().defaultNow(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // Null for a key the seed script made, or once its author's account is deleted. The key
    // belongs to the workspace and keeps working either way.
    createdById: text().references(() => users.id, { onDelete: "set null" }),
  },
  table => [
    uniqueIndex("api_keys_key_hash_key").on(table.keyHash),
    index("api_keys_workspace_id_idx").on(table.workspaceId),
  ],
)

export const blocks = snakeCase.table(
  "blocks",
  {
    id: primaryId("Block"),
    action: blockAction().notNull().default("block"),
    kind: blockKind().notNull(),
    // A normalized address (`normalizeEmail`) or a lowercased domain.
    value: text().notNull(),
    // Why it was blocked, in the words of whoever added it.
    note: text(),
    createdAt: instant().notNull().defaultNow(),
    // The person who added it. Null for an API key, or once that account is deleted.
    createdById: text().references(() => users.id, { onDelete: "set null" }),
  },
  table => [
    uniqueIndex("blocks_action_kind_value_key").on(table.action, table.kind, table.value),
    index("blocks_created_at_idx").on(table.createdAt),
    index("blocks_created_by_id_idx").on(table.createdById),
  ],
)

export const disposableDomains = snakeCase.table(
  "disposable_domains",
  {
    id: primaryId("DisposableDomain"),
    // Lowercased, such as `mailinator.com`.
    domain: text().notNull(),
    createdAt: instant().notNull().defaultNow(),
  },
  table => [uniqueIndex("disposable_domains_domain_key").on(table.domain)],
)

export const mailHostChecks = snakeCase.table(
  "mail_host_checks",
  {
    id: primaryId("MailHostCheck"),
    // Lowercased, such as `example.com`.
    domain: text().notNull(),
    // Whether the domain has an MX record, or an A or AAAA record to fall back on, and no null MX.
    hasMailHost: boolean().notNull(),
    checkedAt: instant().notNull(),
  },
  table => [uniqueIndex("mail_host_checks_domain_key").on(table.domain)],
)

export const contacts = snakeCase.table(
  "contacts",
  {
    id: primaryId("Contact"),
    // Normalized with `normalizeEmail` from `@chute/core/email`.
    email: text().notNull(),
    firstName: text(),
    lastName: text(),
    status: contactStatus().notNull().default("active"),
    // Values keyed by the name of a `ContactProperty` of the workspace, checked against it on
    // every write (`@chute/core/contact-properties`). A date is a full ISO 8601 string in UTC.
    properties: jsonb().$type<ContactProperties>().notNull().default({}),
    // Where the contact came from, such as `newsletter-form` or `import`. Set when the contact is
    // created and kept after.
    source: text(),
    lastClickedAt: instant(),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  table => [
    unique("contacts_workspace_id_id_key").on(table.workspaceId, table.id),
    uniqueIndex("contacts_workspace_id_email_key").on(table.workspaceId, table.email),
    index("contacts_email_idx").on(table.email),
    index("contacts_workspace_id_created_at_idx").on(table.workspaceId, table.createdAt),
    index("contacts_workspace_id_status_created_at_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt,
    ),
  ],
)

export const contactProperties = snakeCase.table(
  "contact_properties",
  {
    id: primaryId("ContactProperty"),
    // The key in `properties`, from `isContactPropertyName` in `@chute/core/contact-properties`.
    // Fixed once created, as is the type, since stored values are keyed and typed by them.
    name: text().notNull(),
    type: contactPropertyType().notNull(),
    // How the web app names the property.
    label: text().notNull(),
    // The allowed values of an `enum` property, in the order a menu lists them. Empty otherwise.
    options: text().array().notNull(),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  table => [
    uniqueIndex("contact_properties_workspace_id_name_key").on(table.workspaceId, table.name),
  ],
)

export const topics = snakeCase.table(
  "topics",
  {
    id: primaryId("Topic"),
    // How the API and the apps name the topic. Fixed once created, since sends name it.
    key: text().notNull(),
    name: text().notNull(),
    description: text(),
    kind: topicKind().notNull(),
    // Whether a contact without a subscription row counts as subscribed. False makes the topic
    // opt-in: the contact must subscribe first.
    defaultSubscribed: boolean().notNull().default(false),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
    // Set when a person deletes the topic. A deleted topic is hidden and keeps its key and its
    // subscriptions, so a new topic can never take the key and reset everyone's choices.
    deletedAt: instant(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  table => [
    unique("topics_workspace_id_id_key").on(table.workspaceId, table.id),
    uniqueIndex("topics_workspace_id_key_key").on(table.workspaceId, table.key),
  ],
)

export const subscriptions = snakeCase.table(
  "subscriptions",
  {
    id: primaryId("Subscription"),
    status: subscriptionStatus().notNull(),
    source: subscriptionSource().notNull(),
    // When the status last changed. A write that repeats the status leaves it.
    changedAt: instant().notNull().defaultNow(),
    createdAt: instant().notNull().defaultNow(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    contactId: text().notNull(),
    topicId: text().notNull(),
  },
  table => [
    foreignKey({
      name: "subscriptions_contact_id_workspace_fk",
      columns: [table.workspaceId, table.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "subscriptions_topic_id_workspace_fk",
      columns: [table.workspaceId, table.topicId],
      foreignColumns: [topics.workspaceId, topics.id],
    }).onDelete("cascade"),
    uniqueIndex("subscriptions_contact_id_topic_id_key").on(table.contactId, table.topicId),
    index("subscriptions_topic_id_status_idx").on(table.topicId, table.status),
    index("subscriptions_workspace_id_idx").on(table.workspaceId),
  ],
)

// Drizzle Kit omits the column list on SET NULL. The migration names only the
// optional id so deleting a parent never clears the required workspace id.
export const consents = snakeCase.table(
  "consents",
  {
    id: primaryId("Consent"),
    // The address the request named, normalized with `normalizeEmail`. Kept when the contact is
    // deleted, so the record still says whose request it was.
    email: text().notNull(),
    method: consentMethod().notNull(),
    // The keys of the topics the request named, as they were when it arrived.
    topicKeys: text().array().notNull(),
    // The address, browser and page the request came from, as the app reported them.
    ipAddress: text(),
    userAgent: text(),
    pageUrl: text(),
    requestedAt: instant().notNull().defaultNow(),
    // When Chute queued the confirmation email. Null for a double opt-in request that went over
    // the per-address limit, which is kept as evidence but mailed nothing, and for other methods.
    emailedAt: instant(),
    // When the contact confirmed. Null while a double opt-in request waits for its link.
    confirmedAt: instant(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // Null once the contact is deleted, such as a pending contact that never confirmed.
    contactId: text(),
  },
  table => [
    foreignKey({
      name: "consents_contact_id_workspace_fk",
      columns: [table.workspaceId, table.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("set null"),
    index("consents_contact_id_requested_at_idx").on(table.contactId, table.requestedAt),
    index("consents_workspace_id_email_idx").on(table.workspaceId, table.email),
  ],
)

export const segments = snakeCase.table(
  "segments",
  {
    id: primaryId("Segment"),
    name: text().notNull(),
    description: text(),
    // The tree of conditions, a `SegmentFilter` from `@chute/core/segments`. Checked against the
    // property schema and the topics on every write and again on every count, since a property
    // or a topic it names may be gone since.
    filter: jsonb().$type<SegmentFilter>().notNull(),
    // The order the segment lists its contacts in. Null lists the newest signups first.
    sortField: segmentSortField(),
    sortDirection: segmentSortDirection(),
    // How many contacts the segment keeps, the first in its order. Null keeps every match.
    limit: integer(),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  table => [
    uniqueIndex("segments_workspace_id_name_key").on(table.workspaceId, table.name),
    check("segments_limit_check", sql`${table.limit} > 0`),
  ],
)

export const broadcasts = snakeCase.table(
  "broadcasts",
  {
    id: primaryId("Broadcast"),
    subject: text().notNull(),
    // The line an inbox shows after the subject.
    preheader: text(),
    // Markdown with blocks (button, image, tool card), as `@chute/core/broadcasts` reads it.
    body: text().notNull(),
    status: broadcastStatus().notNull().default("draft"),
    // When to send. Null sends as soon as it is approved.
    scheduledAt: instant(),
    // The most recipients this send reaches, for a warm-up. Null sends to everyone it selects.
    warmupCap: integer(),
    // The segment that narrows the topic's subscribers. A plain id rather than a relation, so
    // deleting a segment never quietly widens an approved broadcast to the whole topic: the sender
    // pauses a broadcast whose segment is gone. Null sends to every subscriber of the topic.
    segmentId: text(),
    approvedAt: instant(),
    cancelledAt: instant(),
    // Why it paused, for a person to read. Null in every other status.
    statusReason: text(),
    // The copy as it went out, rendered once when its recipients were frozen. Each reader's copy
    // fills `{{unsubscribe_url}}` with their own link. Null until then.
    html: text(),
    text: text(),
    // The content links of the copy, in the order their redirect tokens number them. Each copy
    // links to `/click/<token>` on the marketing domain instead, and the redirect forwards only to
    // a URL listed here. A later cohort appends, so a number never changes once a copy carries it.
    links: text().array().notNull().default([]),
    // How many recipients were frozen, one message each.
    recipientCount: integer(),
    // When its recipients were frozen and the first copy queued.
    startedAt: instant(),
    // When its last copy left the queue.
    sentAt: instant(),
    // The safety stop counts only the copies sent since then. A person's resume sets it when the
    // rates are past the stop's lines, so a stop they overrode does not fire again on the same
    // copies. Null counts every copy.
    safetyStopFrom: instant(),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // The marketing topic whose subscribers get it. Required before it is scheduled.
    topicId: text(),
    // The person who approved it. Null until then, or once their account is deleted.
    approvedById: text().references(() => users.id, { onDelete: "set null" }),
  },
  table => [
    unique("broadcasts_workspace_id_id_key").on(table.workspaceId, table.id),
    foreignKey({
      name: "broadcasts_topic_id_workspace_fk",
      columns: [table.workspaceId, table.topicId],
      foreignColumns: [topics.workspaceId, topics.id],
    }).onDelete("set null"),
    index("broadcasts_workspace_id_status_created_at_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt,
    ),
    index("broadcasts_topic_id_idx").on(table.topicId),
    index("broadcasts_approved_by_id_idx").on(table.approvedById),
    index("broadcasts_status_scheduled_at_idx").on(table.status, table.scheduledAt),
    check("broadcasts_warmup_cap_check", sql`${table.warmupCap} > 0`),
    check("broadcasts_recipient_count_check", sql`${table.recipientCount} >= 0`),
  ],
)

export const messages = snakeCase.table(
  "messages",
  {
    id: primaryId("Message"),
    stream: stream().notNull(),
    // The recipient's address, normalized with `normalizeEmail` from `@chute/core/email`.
    to: text().notNull(),
    // The recipient's display name exactly as the `To` header carried it, such as an RFC 2047
    // encoded word (`=?UTF-8?B?6JKL?=`), which is case-sensitive. Null for a bare address.
    toName: text(),
    from: text().notNull(),
    replyTo: text(),
    subject: text().notNull(),
    html: text(),
    text: text(),
    // The sending app's name for the template, such as `password-reset`.
    templateKey: text(),
    // The caller's key for this send. A repeated key returns the existing message.
    dedupeKey: text(),
    status: messageStatus().notNull().default("queued"),
    statusReason: text(),
    // Set on a `skipped` message, for an app to act on. `statusReason` says it for a person.
    skipReason: skipReason(),
    // Set on a `failed` message that Chute refused before sending, for an app to act on.
    rejectReason: rejectReason(),
    sesMessageId: text(),
    attempts: integer().notNull().default(0),
    sentAt: instant(),
    createdAt: instant().notNull().defaultNow(),
    updatedAt: instant()
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    contactId: text(),
    // The topic the send named. Null for a send without one.
    topicId: text(),
    // The broadcast this copy belongs to. Its bodies stay on the broadcast, so `html` and `text`
    // are null here.
    broadcastId: text(),
  },
  table => [
    unique("messages_workspace_id_id_key").on(table.workspaceId, table.id),
    uniqueIndex("messages_ses_message_id_key").on(table.sesMessageId),
    foreignKey({
      name: "messages_contact_id_workspace_fk",
      columns: [table.workspaceId, table.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("set null"),
    foreignKey({
      name: "messages_topic_id_workspace_fk",
      columns: [table.workspaceId, table.topicId],
      foreignColumns: [topics.workspaceId, topics.id],
    }).onDelete("set null"),
    foreignKey({
      name: "messages_broadcast_id_workspace_fk",
      columns: [table.workspaceId, table.broadcastId],
      foreignColumns: [broadcasts.workspaceId, broadcasts.id],
    }).onDelete("set null"),
    uniqueIndex("messages_workspace_id_dedupe_key_key").on(table.workspaceId, table.dedupeKey),
    index("messages_workspace_id_created_at_idx").on(table.workspaceId, table.createdAt),
    index("messages_workspace_id_status_created_at_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt,
    ),
    index("messages_workspace_id_stream_created_at_idx").on(
      table.workspaceId,
      table.stream,
      table.createdAt,
    ),
    index("messages_workspace_id_to_status_idx").on(table.workspaceId, table.to, table.status),
    index("messages_contact_id_idx").on(table.contactId),
    index("messages_topic_id_idx").on(table.topicId),
    index("messages_broadcast_id_status_id_idx").on(table.broadcastId, table.status, table.id),
    index("messages_created_at_idx").on(table.createdAt),
    check("messages_attempts_check", sql`${table.attempts} >= 0`),
  ],
)

export const events = snakeCase.table(
  "events",
  {
    id: primaryId("Event"),
    type: eventType().notNull(),
    // The stream whose SES account reported the event: the queue it arrived on.
    stream: stream().notNull(),
    bounceType: bounceType(),
    // SES's finer reason, such as `NoEmail` for a bounce or `abuse` for a complaint.
    subType: text(),
    // The id the source gave the event, so a duplicate delivery of it is stored once.
    externalId: text().notNull(),
    // The event as received.
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    occurredAt: instant().notNull(),
    createdAt: instant().notNull().defaultNow(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    messageId: text().notNull(),
    contactId: text(),
  },
  table => [
    foreignKey({
      name: "events_message_id_workspace_fk",
      columns: [table.workspaceId, table.messageId],
      foreignColumns: [messages.workspaceId, messages.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "events_contact_id_workspace_fk",
      columns: [table.workspaceId, table.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("set null"),
    uniqueIndex("events_workspace_id_external_id_key").on(table.workspaceId, table.externalId),
    index("events_message_id_idx").on(table.messageId),
    index("events_contact_id_idx").on(table.contactId),
  ],
)

export const suppressions = snakeCase.table(
  "suppressions",
  {
    id: primaryId("Suppression"),
    // Normalized with `normalizeEmail` from `@chute/core/email`.
    email: text().notNull(),
    reason: suppressionReason().notNull(),
    // Where an address added through the API came from, in the caller's words.
    note: text(),
    createdAt: instant().notNull().defaultNow(),
    // Null for an account-wide suppression. A partial unique index in the migration keeps one
    // account-wide row per address, since Postgres counts nulls as distinct in the unique below.
    workspaceId: text().references(() => workspaces.id, { onDelete: "cascade" }),
    // The workspace whose email bounced or complained, or that reported the address through the
    // API. Null once that workspace is deleted: an account-wide bounce outlives the workspace
    // that found it.
    sourceWorkspaceId: text().references(() => workspaces.id, {
      onDelete: "set null",
    }),
    // The SES bounce or complaint that added or last raised it. Null for a manual or API one.
    eventId: text().references(() => events.id, { onDelete: "set null" }),
  },
  table => [
    uniqueIndex("suppressions_workspace_id_email_key").on(table.workspaceId, table.email),
    index("suppressions_workspace_id_created_at_idx").on(table.workspaceId, table.createdAt),
    index("suppressions_event_id_idx").on(table.eventId),
    index("suppressions_source_workspace_id_idx").on(table.sourceWorkspaceId),
    index("suppressions_email_idx").on(table.email),
    uniqueIndex("suppressions_account_email_key")
      .on(table.email)
      .where(sql`${table.workspaceId} is null`),
  ],
)

export const suppressionRemovals = snakeCase.table(
  "suppression_removals",
  {
    id: primaryId("SuppressionRemoval"),
    // The address that was suppressed, normalized like the suppression's.
    email: text().notNull(),
    // Why the address was suppressed.
    suppressionReason: suppressionReason().notNull(),
    suppressedAt: instant().notNull(),
    // Why the person removed it, in their words. Required.
    note: text().notNull(),
    createdAt: instant().notNull().defaultNow(),
    // Null when the suppression was account-wide.
    workspaceId: text().references(() => workspaces.id, { onDelete: "cascade" }),
    // The person who removed it. Null once that account is deleted.
    removedById: text().references(() => users.id, { onDelete: "set null" }),
  },
  table => [
    index("suppression_removals_workspace_id_created_at_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("suppression_removals_removed_by_id_idx").on(table.removedById),
  ],
)

export const sesAccountSnapshots = snakeCase.table(
  "ses_account_snapshots",
  {
    id: primaryId("SesAccountSnapshot"),
    stream: stream().notNull(),
    // The AWS region the account was read in.
    region: text().notNull(),
    sendingEnabled: boolean().notNull(),
    productionAccessEnabled: boolean().notNull(),
    enforcementStatus: sesEnforcementStatus().notNull(),
    // The most emails the account may send in 24 hours.
    max24HourSend: doublePrecision().notNull(),
    // The most emails the account may send per second.
    maxSendRate: doublePrecision().notNull(),
    sentLast24Hours: doublePrecision().notNull(),
    checkedAt: instant().notNull().defaultNow(),
  },
  table => [index("ses_account_snapshots_stream_checked_at_idx").on(table.stream, table.checkedAt)],
)

export const rateAlerts = snakeCase.table(
  "rate_alerts",
  {
    id: primaryId("RateAlert"),
    stream: stream().notNull(),
    metric: rateMetric().notNull(),
    // The rate that opened the alert, as a fraction.
    rate: doublePrecision().notNull(),
    sends: integer().notNull(),
    openedAt: instant().notNull().defaultNow(),
    // When the alert reached its channels. Null while every post has failed, so the next check retries.
    notifiedAt: instant(),
    resolvedAt: instant(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  table => [
    index("rate_alerts_workspace_id_stream_metric_resolved_at_idx").on(
      table.workspaceId,
      table.stream,
      table.metric,
      table.resolvedAt,
    ),
    uniqueIndex("rate_alerts_open_key")
      .on(table.workspaceId, table.stream, table.metric)
      .where(sql`${table.resolvedAt} is null`),
  ],
)
