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
  pgTable,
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

function instant(name: string) {
  return timestamp(name, { withTimezone: true, precision: 3 })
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

export const users = pgTable(
  "users",
  {
    id: primaryId("User"),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    // Set once the person confirmed a code from their authenticator app. Every session needs it.
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
  },
  table => [uniqueIndex("users_email_key").on(table.email)],
)

export const accounts = pgTable(
  "accounts",
  {
    id: primaryId("Account"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: instant("access_token_expires_at"),
    refreshTokenExpiresAt: instant("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
  },
  table => [index("accounts_user_id_idx").on(table.userId)],
)

export const sessions = pgTable(
  "sessions",
  {
    id: primaryId("Session"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    expiresAt: instant("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
  },
  table => [
    uniqueIndex("sessions_token_key").on(table.token),
    index("sessions_user_id_idx").on(table.userId),
  ],
)

export const twoFactors = pgTable(
  "two_factors",
  {
    id: primaryId("TwoFactor"),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    verified: boolean("verified").default(true),
    failedVerificationCount: integer("failed_verification_count").default(0),
    lockedUntil: instant("locked_until"),
  },
  table => [uniqueIndex("two_factors_user_id_key").on(table.userId)],
)

export const verifications = pgTable(
  "verifications",
  {
    id: primaryId("Verification"),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: instant("expires_at").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
  },
  table => [index("verifications_identifier_idx").on(table.identifier)],
)

export const workspaces = pgTable(
  "workspaces",
  {
    id: primaryId("Workspace"),
    name: text("name").notNull(),
    // Unique and URL-safe (`@chute/core/workspaces`), so an agent can name a workspace by it.
    slug: text("slug").notNull(),
    // The host that serves the recipient-facing pages and links, such as `email.example.com`.
    publicDomain: text("public_domain"),
    // The host that serves the marketing stream's pages and links (one-click unsubscribe,
    // preferences, web version, click redirect), such as `news.example.com`. It reaches the same
    // public routes as `publicDomain`, and no host may belong to two workspaces.
    marketingDomain: text("marketing_domain"),
    // Where a confirmed double opt-in link sends the person, such as the app's thank-you page.
    // Without one, the public domain shows its own confirmation page.
    confirmRedirectUrl: text("confirm_redirect_url"),
    // The sender identity per stream, as a full `From` value (`Name <hello@example.com>`).
    transactionalFrom: text("transactional_from"),
    transactionalReplyTo: text("transactional_reply_to"),
    marketingFrom: text("marketing_from"),
    marketingReplyTo: text("marketing_reply_to"),
    // The switcher prefers the uploaded icon over the sender's favicon.
    icon: bytes("icon"),
    favicon: bytes("favicon"),
    // The name, logo, accent color and footer address the workspace's email layout shows, read
    // with `readWorkspaceBranding` from `@chute/core/workspaces`.
    branding: jsonb("branding").$type<WorkspaceBranding>(),
    // Signs the links in the workspace's emails, such as a confirmation link. Generated by
    // Postgres from two random UUIDs, 64 hex characters. Every query leaves it out unless it asks.
    tokenSecret: text("token_secret")
      .notNull()
      .default(sql`replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')`),
    // Which layout in `@chute/layouts` renders this workspace's broadcasts.
    layoutKey: text("layout_key"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
  },
  table => [
    uniqueIndex("workspaces_slug_key").on(table.slug),
    uniqueIndex("workspaces_public_domain_key").on(table.publicDomain),
    uniqueIndex("workspaces_marketing_domain_key").on(table.marketingDomain),
  ],
)

export const domains = pgTable(
  "domains",
  {
    id: primaryId("Domain"),
    // The domain as SES knows it, such as `example.com`.
    name: text("name").notNull(),
    stream: stream("stream").notNull(),
    identityStatus: verificationStatus("identity_status").notNull().default("not_started"),
    dkimStatus: verificationStatus("dkim_status").notNull().default("not_started"),
    mailFromDomain: text("mail_from_domain"),
    mailFromStatus: verificationStatus("mail_from_status").notNull().default("not_started"),
    // The records to publish, as `{ type, name, value }` objects.
    dnsRecords: jsonb("dns_records").$type<Record<string, unknown>[]>().notNull().default([]),
    lastCheckedAt: instant("last_checked_at"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text("workspace_id")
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

export const apiKeys = pgTable(
  "api_keys",
  {
    id: primaryId("ApiKey"),
    name: text("name").notNull(),
    keyHash: text("key_hash").notNull(),
    // The token's last four characters, so a list can tell keys apart without exposing them.
    keyHint: text("key_hint").notNull(),
    // What the key may do, from `API_KEY_SCOPES` in `@chute/core/api-keys`. Strings rather than
    // a Postgres enum, since a scope such as `broadcasts:draft` is no valid enum name.
    scopes: text("scopes").array().notNull(),
    lastUsedAt: instant("last_used_at"),
    // Set when the key is revoked. A revoked key authenticates nothing and stays listed.
    revokedAt: instant("revoked_at"),
    createdAt: instant("created_at").notNull().defaultNow(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // Null for a key the seed script made, or once its author's account is deleted. The key
    // belongs to the workspace and keeps working either way.
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
  },
  table => [
    uniqueIndex("api_keys_key_hash_key").on(table.keyHash),
    index("api_keys_workspace_id_idx").on(table.workspaceId),
  ],
)

export const blocks = pgTable(
  "blocks",
  {
    id: primaryId("Block"),
    action: blockAction("action").notNull().default("block"),
    kind: blockKind("kind").notNull(),
    // A normalized address (`normalizeEmail`) or a lowercased domain.
    value: text("value").notNull(),
    // Why it was blocked, in the words of whoever added it.
    note: text("note"),
    createdAt: instant("created_at").notNull().defaultNow(),
    // The person who added it. Null for an API key, or once that account is deleted.
    createdById: text("created_by_id").references(() => users.id, { onDelete: "set null" }),
  },
  table => [
    uniqueIndex("blocks_action_kind_value_key").on(table.action, table.kind, table.value),
    index("blocks_created_at_idx").on(table.createdAt),
    index("blocks_created_by_id_idx").on(table.createdById),
  ],
)

export const disposableDomains = pgTable(
  "disposable_domains",
  {
    id: primaryId("DisposableDomain"),
    // Lowercased, such as `mailinator.com`.
    domain: text("domain").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  table => [uniqueIndex("disposable_domains_domain_key").on(table.domain)],
)

export const mailHostChecks = pgTable(
  "mail_host_checks",
  {
    id: primaryId("MailHostCheck"),
    // Lowercased, such as `example.com`.
    domain: text("domain").notNull(),
    // Whether the domain has an MX record, or an A or AAAA record to fall back on, and no null MX.
    hasMailHost: boolean("has_mail_host").notNull(),
    checkedAt: instant("checked_at").notNull(),
  },
  table => [uniqueIndex("mail_host_checks_domain_key").on(table.domain)],
)

export const contacts = pgTable(
  "contacts",
  {
    id: primaryId("Contact"),
    // Normalized with `normalizeEmail` from `@chute/core/email`.
    email: text("email").notNull(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    status: contactStatus("status").notNull().default("active"),
    // Values keyed by the name of a `ContactProperty` of the workspace, checked against it on
    // every write (`@chute/core/contact-properties`). A date is a full ISO 8601 string in UTC.
    properties: jsonb("properties").$type<ContactProperties>().notNull().default({}),
    // Where the contact came from, such as `newsletter-form` or `import`. Set when the contact is
    // created and kept after.
    source: text("source"),
    lastClickedAt: instant("last_clicked_at"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text("workspace_id")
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

export const contactProperties = pgTable(
  "contact_properties",
  {
    id: primaryId("ContactProperty"),
    // The key in `properties`, from `isContactPropertyName` in `@chute/core/contact-properties`.
    // Fixed once created, as is the type, since stored values are keyed and typed by them.
    name: text("name").notNull(),
    type: contactPropertyType("type").notNull(),
    // How the web app names the property.
    label: text("label").notNull(),
    // The allowed values of an `enum` property, in the order a menu lists them. Empty otherwise.
    options: text("options").array().notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  table => [
    uniqueIndex("contact_properties_workspace_id_name_key").on(table.workspaceId, table.name),
  ],
)

export const topics = pgTable(
  "topics",
  {
    id: primaryId("Topic"),
    // How the API and the apps name the topic. Fixed once created, since sends name it.
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    kind: topicKind("kind").notNull(),
    // Whether a contact without a subscription row counts as subscribed. False makes the topic
    // opt-in: the contact must subscribe first.
    defaultSubscribed: boolean("default_subscribed").notNull().default(false),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
    // Set when a person deletes the topic. A deleted topic is hidden and keeps its key and its
    // subscriptions, so a new topic can never take the key and reset everyone's choices.
    deletedAt: instant("deleted_at"),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  table => [
    unique("topics_workspace_id_id_key").on(table.workspaceId, table.id),
    uniqueIndex("topics_workspace_id_key_key").on(table.workspaceId, table.key),
  ],
)

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: primaryId("Subscription"),
    status: subscriptionStatus("status").notNull(),
    source: subscriptionSource("source").notNull(),
    // When the status last changed. A write that repeats the status leaves it.
    changedAt: instant("changed_at").notNull().defaultNow(),
    createdAt: instant("created_at").notNull().defaultNow(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    contactId: text("contact_id").notNull(),
    topicId: text("topic_id").notNull(),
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
export const consents = pgTable(
  "consents",
  {
    id: primaryId("Consent"),
    // The address the request named, normalized with `normalizeEmail`. Kept when the contact is
    // deleted, so the record still says whose request it was.
    email: text("email").notNull(),
    method: consentMethod("method").notNull(),
    // The keys of the topics the request named, as they were when it arrived.
    topicKeys: text("topic_keys").array().notNull(),
    // The address, browser and page the request came from, as the app reported them.
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    pageUrl: text("page_url"),
    requestedAt: instant("requested_at").notNull().defaultNow(),
    // When Chute queued the confirmation email. Null for a double opt-in request that went over
    // the per-address limit, which is kept as evidence but mailed nothing, and for other methods.
    emailedAt: instant("emailed_at"),
    // When the contact confirmed. Null while a double opt-in request waits for its link.
    confirmedAt: instant("confirmed_at"),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // Null once the contact is deleted, such as a pending contact that never confirmed.
    contactId: text("contact_id"),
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

export const segments = pgTable(
  "segments",
  {
    id: primaryId("Segment"),
    name: text("name").notNull(),
    description: text("description"),
    // The tree of conditions, a `SegmentFilter` from `@chute/core/segments`. Checked against the
    // property schema and the topics on every write and again on every count, since a property
    // or a topic it names may be gone since.
    filter: jsonb("filter").$type<SegmentFilter>().notNull(),
    // The order the segment lists its contacts in. Null lists the newest signups first.
    sortField: segmentSortField("sort_field"),
    sortDirection: segmentSortDirection("sort_direction"),
    // How many contacts the segment keeps, the first in its order. Null keeps every match.
    limit: integer("limit"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
  },
  table => [
    uniqueIndex("segments_workspace_id_name_key").on(table.workspaceId, table.name),
    check("segments_limit_check", sql`${table.limit} > 0`),
  ],
)

export const broadcasts = pgTable(
  "broadcasts",
  {
    id: primaryId("Broadcast"),
    subject: text("subject").notNull(),
    // The line an inbox shows after the subject.
    preheader: text("preheader"),
    // Markdown with blocks (button, image, tool card), as `@chute/core/broadcasts` reads it.
    body: text("body").notNull(),
    status: broadcastStatus("status").notNull().default("draft"),
    // When to send. Null sends as soon as it is approved.
    scheduledAt: instant("scheduled_at"),
    // The most recipients this send reaches, for a warm-up. Null sends to everyone it selects.
    warmupCap: integer("warmup_cap"),
    // The segment that narrows the topic's subscribers. A plain id rather than a relation, so
    // deleting a segment never quietly widens an approved broadcast to the whole topic: the sender
    // pauses a broadcast whose segment is gone. Null sends to every subscriber of the topic.
    segmentId: text("segment_id"),
    approvedAt: instant("approved_at"),
    cancelledAt: instant("cancelled_at"),
    // Why it paused, for a person to read. Null in every other status.
    statusReason: text("status_reason"),
    // The copy as it went out, rendered once when its recipients were frozen. Each reader's copy
    // fills `{{unsubscribe_url}}` with their own link. Null until then.
    html: text("html"),
    text: text("text"),
    // The content links of the copy, in the order their redirect tokens number them. Each copy
    // links to `/click/<token>` on the marketing domain instead, and the redirect forwards only to
    // a URL listed here. A later cohort appends, so a number never changes once a copy carries it.
    links: text("links").array().notNull().default([]),
    // How many recipients were frozen, one message each.
    recipientCount: integer("recipient_count"),
    // When its recipients were frozen and the first copy queued.
    startedAt: instant("started_at"),
    // When its last copy left the queue.
    sentAt: instant("sent_at"),
    // The safety stop counts only the copies sent since then. A person's resume sets it when the
    // rates are past the stop's lines, so a stop they overrode does not fire again on the same
    // copies. Null counts every copy.
    safetyStopFrom: instant("safety_stop_from"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    // The marketing topic whose subscribers get it. Required before it is scheduled.
    topicId: text("topic_id"),
    // The person who approved it. Null until then, or once their account is deleted.
    approvedById: text("approved_by_id").references(() => users.id, { onDelete: "set null" }),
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

export const messages = pgTable(
  "messages",
  {
    id: primaryId("Message"),
    stream: stream("stream").notNull(),
    // The recipient's address, normalized with `normalizeEmail` from `@chute/core/email`.
    to: text("to").notNull(),
    // The recipient's display name exactly as the `To` header carried it, such as an RFC 2047
    // encoded word (`=?UTF-8?B?6JKL?=`), which is case-sensitive. Null for a bare address.
    toName: text("to_name"),
    from: text("from").notNull(),
    replyTo: text("reply_to"),
    subject: text("subject").notNull(),
    html: text("html"),
    text: text("text"),
    // The sending app's name for the template, such as `password-reset`.
    templateKey: text("template_key"),
    // The caller's key for this send. A repeated key returns the existing message.
    dedupeKey: text("dedupe_key"),
    status: messageStatus("status").notNull().default("queued"),
    statusReason: text("status_reason"),
    // Set on a `skipped` message, for an app to act on. `statusReason` says it for a person.
    skipReason: skipReason("skip_reason"),
    // Set on a `failed` message that Chute refused before sending, for an app to act on.
    rejectReason: rejectReason("reject_reason"),
    sesMessageId: text("ses_message_id"),
    attempts: integer("attempts").notNull().default(0),
    sentAt: instant("sent_at"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at")
      .notNull()
      .$onUpdate(() => new Date()),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    contactId: text("contact_id"),
    // The topic the send named. Null for a send without one.
    topicId: text("topic_id"),
    // The broadcast this copy belongs to. Its bodies stay on the broadcast, so `html` and `text`
    // are null here.
    broadcastId: text("broadcast_id"),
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

export const events = pgTable(
  "events",
  {
    id: primaryId("Event"),
    type: eventType("type").notNull(),
    // The stream whose SES account reported the event: the queue it arrived on.
    stream: stream("stream").notNull(),
    bounceType: bounceType("bounce_type"),
    // SES's finer reason, such as `NoEmail` for a bounce or `abuse` for a complaint.
    subType: text("sub_type"),
    // The id the source gave the event, so a duplicate delivery of it is stored once.
    externalId: text("external_id").notNull(),
    // The event as received.
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    occurredAt: instant("occurred_at").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    messageId: text("message_id").notNull(),
    contactId: text("contact_id"),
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

export const suppressions = pgTable(
  "suppressions",
  {
    id: primaryId("Suppression"),
    // Normalized with `normalizeEmail` from `@chute/core/email`.
    email: text("email").notNull(),
    reason: suppressionReason("reason").notNull(),
    // Where an address added through the API came from, in the caller's words.
    note: text("note"),
    createdAt: instant("created_at").notNull().defaultNow(),
    // Null for an account-wide suppression. A partial unique index in the migration keeps one
    // account-wide row per address, since Postgres counts nulls as distinct in the unique below.
    workspaceId: text("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    // The workspace whose email bounced or complained, or that reported the address through the
    // API. Null once that workspace is deleted: an account-wide bounce outlives the workspace
    // that found it.
    sourceWorkspaceId: text("source_workspace_id").references(() => workspaces.id, {
      onDelete: "set null",
    }),
    // The SES bounce or complaint that added or last raised it. Null for a manual or API one.
    eventId: text("event_id").references(() => events.id, { onDelete: "set null" }),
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

export const suppressionRemovals = pgTable(
  "suppression_removals",
  {
    id: primaryId("SuppressionRemoval"),
    // The address that was suppressed, normalized like the suppression's.
    email: text("email").notNull(),
    // Why the address was suppressed.
    suppressionReason: suppressionReason("suppression_reason").notNull(),
    suppressedAt: instant("suppressed_at").notNull(),
    // Why the person removed it, in their words. Required.
    note: text("note").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    // Null when the suppression was account-wide.
    workspaceId: text("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    // The person who removed it. Null once that account is deleted.
    removedById: text("removed_by_id").references(() => users.id, { onDelete: "set null" }),
  },
  table => [
    index("suppression_removals_workspace_id_created_at_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("suppression_removals_removed_by_id_idx").on(table.removedById),
  ],
)

export const sesAccountSnapshots = pgTable(
  "ses_account_snapshots",
  {
    id: primaryId("SesAccountSnapshot"),
    stream: stream("stream").notNull(),
    // The AWS region the account was read in.
    region: text("region").notNull(),
    sendingEnabled: boolean("sending_enabled").notNull(),
    productionAccessEnabled: boolean("production_access_enabled").notNull(),
    enforcementStatus: sesEnforcementStatus("enforcement_status").notNull(),
    // The most emails the account may send in 24 hours.
    max24HourSend: doublePrecision("max24_hour_send").notNull(),
    // The most emails the account may send per second.
    maxSendRate: doublePrecision("max_send_rate").notNull(),
    sentLast24Hours: doublePrecision("sent_last24_hours").notNull(),
    checkedAt: instant("checked_at").notNull().defaultNow(),
  },
  table => [index("ses_account_snapshots_stream_checked_at_idx").on(table.stream, table.checkedAt)],
)

export const rateAlerts = pgTable(
  "rate_alerts",
  {
    id: primaryId("RateAlert"),
    stream: stream("stream").notNull(),
    metric: rateMetric("metric").notNull(),
    // The rate that opened the alert, as a fraction.
    rate: doublePrecision("rate").notNull(),
    sends: integer("sends").notNull(),
    openedAt: instant("opened_at").notNull().defaultNow(),
    // When the alert reached its channels. Null while every post has failed, so the next check retries.
    notifiedAt: instant("notified_at"),
    resolvedAt: instant("resolved_at"),
    workspaceId: text("workspace_id")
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
