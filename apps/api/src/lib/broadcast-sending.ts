import { getBroadcastBodyIssues } from "@chute/core/broadcasts"
import { readWorkspaceBranding } from "@chute/core/workspaces"
import { getBroadcastLinks } from "@chute/database/broadcast-results"
import {
  type BroadcastRecipientPlan,
  freezeBroadcast,
  planBroadcastRecipients,
} from "@chute/database/broadcast-sends"
import { findBroadcast, pauseBroadcast } from "@chute/database/broadcasts"
import { findSegmentQuery, listSegmentContactIds } from "@chute/database/segments"
import { findWorkspace, findWorkspaceTokenSecret } from "@chute/database/workspaces"
import { renderBroadcastEmail } from "@chute/layouts/broadcast-email"
import { createLinkTracker } from "./click-links"
import { createUnsubscribeToken, createWebVersionToken, verifyWebVersionToken } from "./link-tokens"
import { getUnsubscribeHeaders, getUnsubscribeUrl } from "./unsubscribe-links"

/**
 * What a broadcast's send needs before its first copy goes out: the checks that keep it from
 * starting, the recipients it reaches, and the copy every recipient gets, rendered once. The
 * sender's tick freezes a due broadcast here, and a dry run walks the same steps without
 * writing anything or calling SES.
 */

export type SendWorkspace = NonNullable<Awaited<ReturnType<typeof findWorkspace>>>

export type SendBroadcast = NonNullable<Awaited<ReturnType<typeof findBroadcast>>>

/** A broadcast ready to send: its topic, its sender and domain, and the copy each reader gets. */
interface BroadcastSend {
  topic: { id: string; defaultSubscribed: boolean }
  from: string
  replyTo: string | null
  domain: string
  secret: string
  plan: BroadcastRecipientPlan
}

/** What a dry run found: the counts, and the time the send takes at the account's rate. */
export interface DryRunResult {
  issues: string[]
  audience: number
  previous: number
  excluded: BroadcastRecipientPlan["excluded"]
  capped: number
  recipients: number
  /** Copies built with their own unsubscribe link and headers, which equals `recipients`. */
  copies: number
  sendRate: number
  estimatedSeconds: number
}

/** The placeholder the frozen copy keeps for each reader's unsubscribe link. */
const UNSUBSCRIBE_PLACEHOLDER = "{{unsubscribe_url}}"

/** The workspace's branding for a broadcast, named after the workspace unless it sets a name. */
function getCopyBranding(workspace: { name: string; branding: unknown }) {
  const branding = readWorkspaceBranding(workspace.branding)
  return { ...branding, name: branding.name ?? workspace.name }
}

/** The broadcast's web version on the marketing domain. Every copy of one send shares it. */
function getWebVersionUrl(domain: string, secret: string, broadcastId: string) {
  return `https://${domain}/view/${createWebVersionToken(secret, { broadcastId })}`
}

/**
 * Why the segment the broadcast names cannot select its audience now, or undefined when it can.
 * A segment checks its tree against the workspace again on every resolve.
 */
async function findSegmentIssue(workspaceId: string, segmentId: string | null) {
  if (segmentId === null) return

  const found = await findSegmentQuery({ workspaceId, id: segmentId })
  if (!found) return `The segment "${segmentId}" does not exist.`
  if ("issues" in found) {
    return `The segment "${segmentId}" names a property or a topic that is gone: ${found.issues.map(issue => issue.message).join(" ")}`
  }
}

/**
 * What stops the broadcast from going out: a sender and a marketing domain on the workspace, a
 * topic that still exists, a segment that still resolves, and a body whose blocks all read.
 * Scheduling, approving and the sender refuse while any is left.
 */
export async function getSendIssues(workspace: SendWorkspace, broadcast: SendBroadcast) {
  const issues: string[] = []

  if (!workspace.marketingFrom) issues.push("Set the workspace's marketing sender.")
  if (!workspace.marketingDomain) {
    issues.push("Set the workspace's marketing domain: each copy links to it to unsubscribe.")
  }

  if (!broadcast.topic) issues.push("Pick the marketing topic whose subscribers get it.")
  else if (broadcast.topic.deletedAt) issues.push(`The topic "${broadcast.topic.key}" was deleted.`)

  const segmentIssue = await findSegmentIssue(workspace.id, broadcast.segmentId)
  if (segmentIssue) issues.push(segmentIssue)

  for (const issue of getBroadcastBodyIssues(broadcast.body)) {
    issues.push(`Line ${issue.line} of the body: ${issue.message}`)
  }

  return issues
}

/** The contacts of the broadcast's segment in its order, or undefined without a segment. */
async function listSegmentRecipients(workspaceId: string, segmentId: string | null) {
  if (segmentId === null) return

  const found = await findSegmentQuery({ workspaceId, id: segmentId })
  if (!found || !("query" in found)) throw new Error(`The segment ${segmentId} cannot resolve`)

  return await listSegmentContactIds(found.query)
}

/**
 * Everything the send needs, or the issues that stop it. The recipients are those the topic and
 * the segment select now, less the ones the checks leave out, up to the warm-up cap.
 */
async function prepareSend(
  workspace: SendWorkspace,
  broadcast: SendBroadcast,
): Promise<{ send: BroadcastSend } | { issues: string[] }> {
  const issues = await getSendIssues(workspace, broadcast)
  const { topic } = broadcast
  const { marketingFrom, marketingDomain } = workspace
  const secret = await findWorkspaceTokenSecret(workspace.id)
  if (issues.length > 0 || !topic || !marketingFrom || !marketingDomain || !secret) {
    return { issues: issues.length > 0 ? issues : ["The workspace is gone."] }
  }

  const plan = await planBroadcastRecipients({
    workspaceId: workspace.id,
    broadcastId: broadcast.id,
    topic,
    segmentContactIds: await listSegmentRecipients(workspace.id, broadcast.segmentId),
    warmupCap: broadcast.warmupCap,
  })

  return {
    send: {
      topic,
      from: marketingFrom,
      replyTo: workspace.marketingReplyTo,
      domain: marketingDomain,
      secret,
      plan,
    },
  }
}

/**
 * The copy every reader gets, in the workspace's layout, with the web version link, the
 * placeholder each reader's unsubscribe link fills, and a numbered placeholder for each content
 * link, which each reader's click redirect fills. Answers the links in that numbering, after the
 * ones an earlier cohort listed.
 */
async function renderCopy(workspace: SendWorkspace, broadcast: SendBroadcast, send: BroadcastSend) {
  const tracker = createLinkTracker(await getBroadcastLinks(broadcast.id))
  const copy = await renderBroadcastEmail({
    layoutKey: workspace.layoutKey,
    branding: getCopyBranding(workspace),
    subject: broadcast.subject,
    preheader: broadcast.preheader,
    body: broadcast.body,
    unsubscribeUrl: UNSUBSCRIBE_PLACEHOLDER,
    webVersionUrl: getWebVersionUrl(send.domain, send.secret, broadcast.id),
    trackLink: tracker.trackLink,
  })

  return { ...copy, links: tracker.links }
}

/** What happened when the sender's tick tried to start a due broadcast. */
export type StartOutcome = "started" | "paused" | "not_due"

/**
 * Starts a due broadcast: freezes its recipients, one queued message each, with its copy rendered
 * once. A broadcast something stops (a segment deleted since approval, a sender removed) pauses
 * with the issues as its reason, so the tick does not retry it every minute and a person sees
 * why.
 */
export async function startBroadcast(
  workspaceId: string,
  broadcastId: string,
): Promise<StartOutcome> {
  const [workspace, broadcast] = await Promise.all([
    findWorkspace(workspaceId),
    findBroadcast({ workspaceId, id: broadcastId }),
  ])
  if (!workspace || !broadcast) return "not_due"

  const prepared = await prepareSend(workspace, broadcast)
  if ("issues" in prepared) {
    const reason = `It could not start: ${prepared.issues.join(" ")}`
    const move = await pauseBroadcast({ workspaceId, id: broadcastId }, reason, [
      "approved",
      "scheduled",
    ])
    return "broadcast" in move ? "paused" : "not_due"
  }

  const { send } = prepared
  const copy = await renderCopy(workspace, broadcast, send)
  const isStarted = await freezeBroadcast({
    workspaceId,
    id: broadcastId,
    from: send.from,
    replyTo: send.replyTo,
    subject: broadcast.subject,
    topicId: send.topic.id,
    html: copy.html,
    text: copy.text,
    links: copy.links,
    recipients: send.plan.recipients,
  })

  return isStarted ? "started" : "not_due"
}

/**
 * Walks a whole send against the database without writing anything or calling SES: the checks,
 * the recipients the topic and the segment select and the ones left out, the warm-up cap, the
 * copy rendered once, and each recipient's own unsubscribe link and headers. Answers the counts
 * and how long the send takes at `sendRate` copies a second.
 */
export async function dryRunBroadcast(
  workspace: SendWorkspace,
  broadcast: SendBroadcast,
  sendRate: number,
): Promise<DryRunResult> {
  const prepared = await prepareSend(workspace, broadcast)
  if ("issues" in prepared) {
    return {
      issues: prepared.issues,
      audience: 0,
      previous: 0,
      excluded: { notActive: 0, notSubscribed: 0, suppressed: 0, blocked: 0 },
      capped: 0,
      recipients: 0,
      copies: 0,
      sendRate,
      estimatedSeconds: 0,
    }
  }

  const { send } = prepared
  await renderCopy(workspace, broadcast, send)

  let copies = 0
  for (const recipient of send.plan.recipients) {
    const token = createUnsubscribeToken(send.secret, {
      contactId: recipient.contactId,
      topicId: send.topic.id,
    })
    getUnsubscribeHeaders(getUnsubscribeUrl(send.domain, token))
    copies += 1
  }

  return {
    issues: [],
    audience: send.plan.audience,
    previous: send.plan.previous,
    excluded: send.plan.excluded,
    capped: send.plan.capped,
    recipients: send.plan.recipients.length,
    copies,
    sendRate,
    estimatedSeconds: Math.ceil(send.plan.recipients.length / sendRate),
  }
}

/** What the web version page needs of the workspace whose domain it answers on. */
interface WebVersionWorkspace {
  id: string
  name: string
  branding: unknown
  layoutKey: string | null
}

/**
 * The web version of the broadcast a token names, as HTML in the workspace's layout, or
 * undefined for a token the workspace did not sign or a broadcast no copy of went out. The page
 * is the same for every reader and anyone they forward it to, so it carries no unsubscribe link.
 */
export async function renderWebVersion(workspace: WebVersionWorkspace, token: string) {
  const secret = await findWorkspaceTokenSecret(workspace.id)
  if (secret === undefined) return

  const target = verifyWebVersionToken(secret, token)
  if (!target) return

  const broadcast = await findBroadcast({ workspaceId: workspace.id, id: target.broadcastId })
  if (!broadcast || broadcast.startedAt === null) return

  const email = await renderBroadcastEmail({
    layoutKey: workspace.layoutKey,
    branding: getCopyBranding(workspace),
    subject: broadcast.subject,
    preheader: broadcast.preheader,
    body: broadcast.body,
  })

  return email.html
}
