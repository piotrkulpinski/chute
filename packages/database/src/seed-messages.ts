import { DAY_MS, HOUR_MS, MINUTE_MS } from "@underpin/utils"
import type { Prisma } from "./generated/client/client"
import type { MessageStatus, Stream } from "./generated/client/enums"
import { generateId } from "./ids"
import { db } from "./index"
import { createWorkspace, findWorkspaceBySlug } from "./workspaces"

/**
 * Fills the `local` workspace with 90 days of made-up mail, so the overview and the messages log
 * have something to show (`bun run db:seed:messages`). Transactional mail goes out every day with
 * low bounce and complaint rates. A weekly newsletter on the marketing stream bounces more and
 * draws complaints past AWS's review line. Every address is on a reserved domain. A run replaces
 * the messages the last run made, and the random numbers come from a fixed seed, so each run
 * writes the same mix.
 */

interface SeedEvent {
  type: "delivery" | "bounce" | "complaint"
  bounceType?: "permanent" | "transient"
  subType?: string
  offsetMs: number
}

interface SeedOutcome {
  status: MessageStatus
  statusReason?: string
  events: SeedEvent[]
}

interface StreamProfile {
  hardBounceRate: number
  softBounceRate: number
  complaintRate: number
  failureRate: number
}

const WORKSPACE_SLUG = "local"
const DAYS = 90
const SEED_KEY_PREFIX = "seed:"

// Reserved for documentation (RFC 2606), so no seeded address can ever receive mail.
const DOMAINS = ["example.com", "example.org", "example.net"]
const NAMES = ["ada", "grace", "linus", "margaret", "alan", "barbara", "dennis", "frances", "ken"]

const TEMPLATES = [
  { key: "magic-link", subject: "Your sign-in link", weight: 5 },
  { key: "password-reset", subject: "Reset your password", weight: 2 },
  { key: "receipt", subject: "Your receipt", weight: 2 },
  { key: "welcome", subject: "Welcome aboard", weight: 1 },
]

const PROFILES: Record<Stream, StreamProfile> = {
  transactional: {
    hardBounceRate: 0.012,
    softBounceRate: 0.006,
    complaintRate: 0.0002,
    failureRate: 0.002,
  },
  marketing: { hardBounceRate: 0.031, softBounceRate: 0.01, complaintRate: 0.0016, failureRate: 0 },
}

const BATCH_SIZE = 1000

/** A seeded random number in [0, 1) (mulberry32), so every run writes the same mail. */
function createRandom(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

const random = createRandom(20_261_203)

function getId(model: "Message" | "Event") {
  const id = generateId(model)
  if (id === undefined) throw new Error(`${model} has no id prefix`)
  return id
}

function pick<T>(items: readonly T[]) {
  return items[Math.floor(random() * items.length)] as T
}

function pickTemplate() {
  const total = TEMPLATES.reduce((sum, template) => sum + template.weight, 0)
  let roll = random() * total

  for (const template of TEMPLATES) {
    roll -= template.weight
    if (roll < 0) return template
  }

  return TEMPLATES[0] as (typeof TEMPLATES)[number]
}

function getRecipient() {
  return `${pick(NAMES)}.${Math.floor(random() * 5000)}@${pick(DOMAINS)}`
}

/** What became of one message, drawn from its stream's rates. */
function getOutcome(profile: StreamProfile): SeedOutcome {
  const roll = random()
  const delivery: SeedEvent = { type: "delivery", offsetMs: 2000 + random() * 20_000 }
  let threshold = profile.failureRate

  if (roll < threshold) {
    return {
      status: "failed",
      statusReason: "ses-rejected (MessageRejected): Email address is not verified.",
      events: [],
    }
  }

  threshold += profile.hardBounceRate
  if (roll < threshold) {
    return {
      status: "bounced",
      statusReason: "550 5.1.1 The email account that you tried to reach does not exist.",
      events: [{ type: "bounce", bounceType: "permanent", subType: "General", offsetMs: 4000 }],
    }
  }

  threshold += profile.softBounceRate
  if (roll < threshold) {
    return {
      status: "sent",
      events: [{ type: "bounce", bounceType: "transient", subType: "MailboxFull", offsetMs: 5000 }],
    }
  }

  threshold += profile.complaintRate
  if (roll < threshold) {
    return {
      status: "complained",
      events: [
        delivery,
        { type: "complaint", subType: "abuse", offsetMs: HOUR_MS + random() * 20 * HOUR_MS },
      ],
    }
  }

  return { status: "delivered", events: [delivery] }
}

/** How many transactional emails go out on a day: fewer at weekends, growing over the period. */
function getTransactionalVolume(day: Date, index: number) {
  const weekday = day.getUTCDay()
  const base = weekday === 0 || weekday === 6 ? 45 : 90
  return Math.round((base + index * 0.6) * (0.8 + random() * 0.4))
}

const now = new Date()
const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())

const workspace =
  (await findWorkspaceBySlug(WORKSPACE_SLUG)) ??
  (await createWorkspace({ name: "Local", slug: WORKSPACE_SLUG }))

const messages: Prisma.MessageCreateManyInput[] = []
const events: Prisma.EventCreateManyInput[] = []

function addMessage(stream: Stream, createdAt: Date, subject: string, templateKey: string) {
  const isRecent = now.getTime() - createdAt.getTime() < 2 * MINUTE_MS
  const outcome: SeedOutcome = isRecent
    ? { status: "queued", events: [] }
    : getOutcome(PROFILES[stream])
  const id = getId("Message")
  const isSent = outcome.status !== "failed" && outcome.status !== "queued"

  messages.push({
    id,
    workspaceId: workspace.id,
    stream,
    to: getRecipient(),
    from: stream === "marketing" ? "Local News <news@example.com>" : "Local <hello@example.com>",
    subject,
    html: `<p>${subject}</p><p>This email was made up by the local seed.</p>`,
    text: `${subject}\n\nThis email was made up by the local seed.`,
    templateKey,
    dedupeKey: `${SEED_KEY_PREFIX}${id}`,
    status: outcome.status,
    statusReason: outcome.statusReason,
    sesMessageId: isSent ? `seed-${id}` : undefined,
    attempts: outcome.status === "queued" ? 0 : 1,
    sentAt: isSent ? new Date(createdAt.getTime() + 800) : undefined,
    createdAt,
  })

  for (const [index, event] of outcome.events.entries()) {
    const occurredAt = new Date(createdAt.getTime() + event.offsetMs)
    if (occurredAt > now) continue

    events.push({
      id: getId("Event"),
      workspaceId: workspace.id,
      messageId: id,
      type: event.type,
      stream,
      bounceType: event.bounceType,
      subType: event.subType,
      externalId: `seed-${id}-${index}`,
      payload: { eventType: event.type, seeded: true },
      occurredAt,
    })
  }
}

for (let index = 0; index < DAYS; index++) {
  const day = new Date(today - (DAYS - 1 - index) * DAY_MS)
  const isToday = index === DAYS - 1
  const dayEnd = isToday ? now.getTime() - day.getTime() : DAY_MS

  for (let count = getTransactionalVolume(day, index); count > 0; count--) {
    const template = pickTemplate()
    const createdAt = new Date(day.getTime() + random() * dayEnd)
    addMessage("transactional", createdAt, template.subject, template.key)
  }

  // The newsletter goes out on Tuesday mornings, to a list that grows each week.
  if (day.getUTCDay() === 2 && !isToday) {
    const issue = Math.floor(index / 7) + 1
    for (let count = 600 + issue * 25; count > 0; count--) {
      const createdAt = new Date(day.getTime() + 9 * HOUR_MS + random() * 40 * MINUTE_MS)
      addMessage("marketing", createdAt, `Local News #${issue}`, "newsletter")
    }
  }
}

await db.message.deleteMany({
  where: { workspaceId: workspace.id, dedupeKey: { startsWith: SEED_KEY_PREFIX } },
})

for (let start = 0; start < messages.length; start += BATCH_SIZE) {
  await db.message.createMany({ data: messages.slice(start, start + BATCH_SIZE) })
}
for (let start = 0; start < events.length; start += BATCH_SIZE) {
  await db.event.createMany({ data: events.slice(start, start + BATCH_SIZE) })
}

const sentToday = messages.filter(
  message =>
    message.stream === "transactional" &&
    message.sentAt !== undefined &&
    now.getTime() - new Date(message.createdAt ?? now).getTime() < DAY_MS,
).length

// Each stream's account as SES would describe it. The marketing account is new, so it is still in
// the SES sandbox.
await db.sesAccountSnapshot.createMany({
  data: [
    {
      stream: "transactional",
      region: "eu-central-1",
      sendingEnabled: true,
      productionAccessEnabled: true,
      enforcementStatus: "healthy",
      max24HourSend: 50_000,
      maxSendRate: 14,
      sentLast24Hours: sentToday,
    },
    {
      stream: "marketing",
      region: "eu-central-1",
      sendingEnabled: true,
      productionAccessEnabled: false,
      enforcementStatus: "healthy",
      max24HourSend: 200,
      maxSendRate: 1,
      sentLast24Hours: 0,
    },
  ],
})

console.log(`Workspace: ${workspace.name} (${workspace.slug})`)
console.log(`Seeded ${messages.length} messages and ${events.length} events over ${DAYS} days.`)

await db.$disconnect()
