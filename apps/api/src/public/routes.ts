import { createHash } from "node:crypto"
import { hasOptedOut } from "@chute/core/topics"
import { listContactSubscriptions, unsubscribeFromEverything } from "@chute/database/topics"
import { type Context, Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import type { ContentfulStatusCode } from "hono/utils/http-status"
import { renderWebVersion } from "../lib/broadcast-sending"
import { followClickLink } from "../lib/click-links"
import { checkConfirmLink, confirmSubscription } from "../lib/double-opt-in"
import {
  canSubscribe,
  findPreferencesLink,
  findUnsubscribeLink,
  type LinkContact,
  savePreferences,
  unsubscribeWithLink,
} from "../lib/preferences"
import { getRequestHost } from "../lib/public-host"
import {
  CONFIRM_SCRIPT,
  type PageWorkspace,
  type PreferencesNotice,
  renderConfirmPage,
  renderMessagePage,
  renderPreferencesPage,
} from "./views"

/**
 * The routes on a workspace's public and marketing domains: confirming a subscription,
 * unsubscribing, managing preferences, a broadcast's web version and its click redirect.
 * `app.ts` sends a request here only when its host is one of a workspace's domains, with that
 * workspace. The signed token in the path is the credential, so no cookie or session is read.
 *
 * A GET changes no subscription or consent, since mail scanners open every link: the
 * confirmation link opens a page whose script posts the confirmation. The click redirect is the
 * one GET that writes, a click event and the contact's last click, so a scanner that follows a
 * tracked link counts as a click.
 */

export interface PublicWorkspace extends PageWorkspace {
  id: string
  confirmRedirectUrl: string | null
  layoutKey: string | null
}

interface PublicEnv {
  Bindings: { workspace: PublicWorkspace }
  Variables: {
    /** Another origin the page's form may reach, through the redirect that follows its post. */
    formActionOrigin?: string
    /** The CSP source of the page's inline script. Without one, no script runs. */
    scriptSource?: string
  }
}

type PublicContext = Context<PublicEnv>

interface MessagePage {
  status: ContentfulStatusCode
  title: string
  message: string
}

/** The largest form body a public route reads. A form of 100 topics is a few kilobytes. */
const MAX_PUBLIC_BODY_BYTES = 64 * 1024

const CONFIRM_SCRIPT_SOURCE = `'sha256-${createHash("sha256").update(CONFIRM_SCRIPT).digest("base64")}'`

/**
 * The page's own CSS is inline and the logo may come from any HTTPS host. Nothing else loads
 * but the inline script `scriptSource` names, and a form may post only to this host, plus
 * `formActionOrigin` when a route names one: a browser checks `form-action` on each redirect that
 * follows a form post too.
 */
function getContentSecurityPolicy(formActionOrigin: string | undefined, scriptSource = "'none'") {
  const formAction = formActionOrigin ? `'self' ${formActionOrigin}` : "'self'"

  return [
    "default-src 'none'",
    `script-src ${scriptSource}`,
    "style-src 'unsafe-inline'",
    "img-src https:",
    `form-action ${formAction}`,
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ")
}

const CONFIRM_PAGES = {
  confirmed: {
    status: 200,
    title: "You’re subscribed",
    message: "Thanks for confirming your email address.",
  },
  already_confirmed: {
    status: 200,
    title: "You’re already subscribed",
    message: "This link was used before, so there’s nothing more to do.",
  },
  expired: {
    status: 410,
    title: "This link has expired",
    message: "Confirmation links work for 7 days. Sign up again to get a new one.",
  },
  invalid: {
    status: 404,
    title: "This link doesn’t work",
    message: "It may be cut short. Copy the full link from the email and try again.",
  },
  suppressed: {
    status: 200,
    title: "We can’t email this address",
    message: "Email to this address bounced or was marked as spam, so nothing was confirmed.",
  },
} as const satisfies Record<string, MessagePage>

const CROSS_SITE_PAGE: MessagePage = {
  status: 403,
  title: "This form came from another site",
  message: "Open the link in your email and try again.",
}

const NOT_FOUND_PAGE: MessagePage = {
  status: 404,
  title: "Page not found",
  message: "This address only serves the links in the emails you get.",
}

const NOTICE_PARAM = "notice"

function isPreferencesNotice(value: string | undefined): value is PreferencesNotice {
  return value === "saved" || value === "unsubscribed_all" || value === "blocked"
}

/** The values of a form field, which a repeated name sends more than once. */
function readFormValues(form: Record<string, unknown>, name: string) {
  const value = form[name]
  const values = Array.isArray(value) ? value : [value]

  return new Set(values.filter((item): item is string => typeof item === "string"))
}

/**
 * Whether a form post may have come from a page on another host. The token in the path is what
 * authorizes it, so this only stops another site from submitting a form for a link it holds. A
 * browser sends the page's `Origin` with a form post, since the pages set `Referrer-Policy:
 * same-origin`, so `null`, sent from a sandboxed or opaque page, counts as another site. A post
 * without `Origin` comes from a client that sends none, and passes. Only the host is compared:
 * the proxy in front ends TLS, so the request reaches Bun over HTTP while the page's origin is
 * HTTPS.
 */
function isCrossSitePost(context: PublicContext) {
  const origin = context.req.header("origin")
  if (origin === undefined) return false
  if (!URL.canParse(origin)) return true

  return new URL(origin).hostname !== getRequestHost(context.req.url)
}

function renderMessage(context: PublicContext, { status, title, message }: MessagePage) {
  return context.html(
    renderMessagePage({ workspace: context.env.workspace, title, message }),
    status,
  )
}

/**
 * The outcome of a confirmation link: the workspace's thank-you URL for a confirmed one when it
 * has one, Chute's page otherwise.
 */
function renderConfirmResult(context: PublicContext, result: keyof typeof CONFIRM_PAGES) {
  const { workspace } = context.env
  const isConfirmed = result === "confirmed" || result === "already_confirmed"
  if (isConfirmed && workspace.confirmRedirectUrl !== null) {
    return context.redirect(workspace.confirmRedirectUrl, 303)
  }

  return renderMessage(context, CONFIRM_PAGES[result])
}

async function renderPreferences(
  context: PublicContext,
  contact: LinkContact,
  preferencesToken: string,
  unsubscribeTopicId?: string,
) {
  const { workspace } = context.env
  const subscriptions = await listContactSubscriptions(workspace.id, contact)
  const notice = context.req.query(NOTICE_PARAM)

  return context.html(
    renderPreferencesPage({
      workspace,
      email: contact.email,
      topics: subscriptions.map(({ topic, isSubscribed }) => ({
        id: topic.id,
        name: topic.name,
        description: topic.description,
        isSubscribed,
        canTurnOn: canSubscribe(contact.status, topic.kind),
      })),
      formAction: `/preferences/${preferencesToken}`,
      isOptedOut: hasOptedOut(contact.status),
      unsubscribeTopicId,
      notice: isPreferencesNotice(notice) ? notice : undefined,
    }),
  )
}

const publicApp = new Hono<PublicEnv>()

publicApp.use(async (context, next) => {
  await next()

  context.header(
    "Content-Security-Policy",
    getContentSecurityPolicy(context.get("formActionOrigin"), context.get("scriptSource")),
  )
  // The token in the URL is a credential, so it never leaves in a `Referer`.
  context.header("Referrer-Policy", "same-origin")
  context.header("Cache-Control", "no-store")
  context.header("X-Robots-Tag", "noindex")
  context.header("X-Content-Type-Options", "nosniff")
})

publicApp.post(
  "*",
  bodyLimit({ maxSize: MAX_PUBLIC_BODY_BYTES, onError: context => context.body(null, 413) }),
)

// A link that can no longer be confirmed shows its outcome page instead of the form.
publicApp.get("/confirm/:token", async context => {
  const { workspace } = context.env
  const token = context.req.param("token")
  const check = await checkConfirmLink({ workspaceId: workspace.id, token })

  if (check.result === "pending") {
    context.set("scriptSource", CONFIRM_SCRIPT_SOURCE)
    // The post redirects to the thank-you URL, which the page's CSP must then allow.
    if (workspace.confirmRedirectUrl !== null) {
      context.set("formActionOrigin", new URL(workspace.confirmRedirectUrl).origin)
    }

    return context.html(
      renderConfirmPage({ workspace, email: check.email, formAction: `/confirm/${token}` }),
    )
  }

  return renderConfirmResult(context, check.result)
})

publicApp.post("/confirm/:token", async context => {
  if (isCrossSitePost(context)) return renderMessage(context, CROSS_SITE_PAGE)

  const { workspace } = context.env
  const { result } = await confirmSubscription({
    workspaceId: workspace.id,
    token: context.req.param("token"),
  })

  return renderConfirmResult(context, result)
})

publicApp.get("/unsubscribe/:token", async context => {
  const link = await findUnsubscribeLink(context.env.workspace.id, context.req.param("token"))
  if (!link) return renderMessage(context, CONFIRM_PAGES.invalid)

  return await renderPreferences(context, link.contact, link.preferencesToken, link.topicId)
})

// RFC 8058 one-click: the mail client posts `List-Unsubscribe=One-Click` with no cookie and
// reads only the status, so the answer is an empty 200, the same on every repeat.
publicApp.post("/unsubscribe/:token", async context => {
  const isDone = await unsubscribeWithLink(context.env.workspace.id, context.req.param("token"))

  return context.body(null, isDone ? 200 : 404)
})

publicApp.get("/preferences/:token", async context => {
  const token = context.req.param("token")
  const contact = await findPreferencesLink(context.env.workspace.id, token)
  if (!contact) return renderMessage(context, CONFIRM_PAGES.invalid)

  return await renderPreferences(context, contact, token)
})

publicApp.post("/preferences/:token", async context => {
  const { workspace } = context.env
  if (isCrossSitePost(context)) return renderMessage(context, CROSS_SITE_PAGE)

  const token = context.req.param("token")
  const contact = await findPreferencesLink(workspace.id, token)
  if (!contact) return renderMessage(context, CONFIRM_PAGES.invalid)

  const form = await context.req.parseBody({ all: true })
  let notice: PreferencesNotice = "unsubscribed_all"

  if (form.action === "unsubscribe_all") {
    // Sets the contact to `unsubscribed`, so a topic created later never counts it either.
    await unsubscribeFromEverything(workspace.id, contact.id, "preferences")
  } else {
    notice = await savePreferences({
      workspaceId: workspace.id,
      contact,
      shownTopicIds: readFormValues(form, "shown"),
      subscribedTopicIds: readFormValues(form, "topic"),
    })
  }

  // Post, redirect, get: a reload shows the page again instead of posting the form twice.
  return context.redirect(`/preferences/${token}?${NOTICE_PARAM}=${notice}`, 303)
})

// A broadcast's web version: the copy as its readers got it, without anyone's unsubscribe link.
publicApp.get("/view/:token", async context => {
  const html = await renderWebVersion(context.env.workspace, context.req.param("token"))
  if (html === undefined) return renderMessage(context, CONFIRM_PAGES.invalid)

  return context.html(html)
})

// A tracked link of a broadcast's copy: records the click and forwards to the link. The URL comes
// from the broadcast, never from the request, so the redirect reaches only links a copy carried.
publicApp.get("/click/:token", async context => {
  const { workspace } = context.env
  const isRecorded = context.req.method !== "HEAD"
  const url = await followClickLink(workspace.id, context.req.param("token"), isRecorded)
  if (url === undefined) return renderMessage(context, CONFIRM_PAGES.invalid)

  return context.redirect(url, 302)
})

publicApp.all("*", context => renderMessage(context, NOT_FOUND_PAGE))

export async function servePublicRequest(request: Request, workspace: PublicWorkspace) {
  return await publicApp.fetch(request, { workspace })
}
