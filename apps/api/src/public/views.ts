import { readWorkspaceBranding } from "@chute/core/workspaces"
import { html, raw } from "hono/html"
import { getAccentColors, PAGE_COLORS } from "./colors"

/**
 * The pages a recipient sees on a workspace's public domain, rendered on the server in the
 * workspace's branding. They load no script and no outside style: the only remote file is the
 * logo, which `readWorkspaceBranding` allows from HTTPS alone. Every value is escaped by `html`.
 */

/** What a page needs of the workspace. */
export interface PageWorkspace {
  name: string
  branding: unknown
}

/** One topic on the preferences form. */
export interface PreferenceTopic {
  id: string
  name: string
  description: string | null
  isSubscribed: boolean
  /** Whether the page may turn the topic on when it is off (`canSubscribe`). */
  canTurnOn: boolean
}

interface MessagePageOptions {
  workspace: PageWorkspace
  title: string
  message: string
}

interface ConfirmPageOptions {
  workspace: PageWorkspace
  /** The address the request was made for. */
  email: string
  /** Where the form posts, `/confirm/<token>`. */
  formAction: string
}

/** The banner the preferences page shows after a save. */
export type PreferencesNotice = "saved" | "unsubscribed_all" | "blocked"

interface PreferencesPageOptions {
  workspace: PageWorkspace
  email: string
  topics: PreferenceTopic[]
  /** Where the form posts, `/preferences/<token>`. */
  formAction: string
  /** Whether the contact opted out of every topic, which the page explains. */
  isOptedOut: boolean
  /** The topic an unsubscribe link named. Its box starts off, so one save unsubscribes. */
  unsubscribeTopicId?: string
  notice?: PreferencesNotice
}

const DEFAULT_ACCENT_COLOR = "#0f766e"

const NOTICES: Record<PreferencesNotice, string> = {
  saved: "Your preferences are saved.",
  unsubscribed_all: "You’re unsubscribed from every topic.",
  blocked: "You unsubscribed from all email, so no topic was turned on.",
}

function getStyles(accentColor: string) {
  const accent = getAccentColors(accentColor)
  const { light, dark } = PAGE_COLORS

  return `
:root { color-scheme: light dark; --accent: ${accentColor}; --on-accent: ${accent.onAccent};
  --accent-text: ${accent.light.text}; --accent-ring: ${accent.light.ring}; --text: ${light.text};
  --muted: ${light.muted}; --surface: ${light.surface}; --page: ${light.page};
  --border: ${light.border}; }
@media (prefers-color-scheme: dark) {
  :root { --accent-text: ${accent.dark.text}; --accent-ring: ${accent.dark.ring};
    --text: ${dark.text}; --muted: ${dark.muted}; --surface: ${dark.surface}; --page: ${dark.page};
    --border: ${dark.border}; }
}
* { box-sizing: border-box; }
body { margin: 0; padding: 48px 16px; background: var(--page); color: var(--text);
  font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 480px; margin: 0 auto; padding: 32px; background: var(--surface);
  border: 1px solid var(--border); border-radius: 12px; }
.brand { display: block; margin-bottom: 24px; font-weight: 600; }
.brand img { display: block; max-height: 40px; max-width: 200px; }
h1 { margin: 0 0 8px; font-size: 22px; line-height: 1.3; }
p { margin: 0 0 16px; }
.muted { color: var(--muted); }
.small { margin: 24px 0 0; font-size: 14px; }
.notice { padding: 12px 16px; border-radius: 8px; border: 1px solid var(--accent-ring); }
fieldset { margin: 0 0 24px; padding: 0; border: 0; }
legend { padding: 0; margin-bottom: 8px; font-weight: 600; }
.topic { display: flex; gap: 12px; padding: 12px 0; border-top: 1px solid var(--border); }
.topic input { width: 20px; height: 20px; margin: 2px 0 0; accent-color: var(--accent); flex: none; }
.topic label { font-weight: 500; }
.topic.highlight label { color: var(--accent-text); }
.topic p { margin: 0; font-size: 14px; }
.actions { display: flex; flex-wrap: wrap; gap: 12px; }
button { font: inherit; padding: 10px 16px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--accent-ring); }
button.primary { background: var(--accent); color: var(--on-accent); }
button.secondary { background: transparent; color: var(--text); border-color: var(--border); }
button:focus-visible, input:focus-visible { outline: 2px solid var(--accent-ring);
  outline-offset: 2px; }
footer { max-width: 480px; margin: 16px auto 0; font-size: 13px; color: var(--muted);
  text-align: center; white-space: pre-line; }
`
}

/** The name the pages show: the branding's, or the workspace's own. */
function getPageName(workspace: PageWorkspace) {
  return readWorkspaceBranding(workspace.branding).name ?? workspace.name
}

function renderLayout(workspace: PageWorkspace, title: string, content: unknown) {
  const branding = readWorkspaceBranding(workspace.branding)
  const name = getPageName(workspace)
  const brand = branding.logoUrl
    ? html`<img src="${branding.logoUrl}" alt="${name}" />`
    : html`${name}`

  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${title} · ${name}</title>
        <style>
          ${raw(getStyles(branding.accentColor ?? DEFAULT_ACCENT_COLOR))}
        </style>
      </head>
      <body>
        <main>
          <span class="brand">${brand}</span>
          ${content}
        </main>
        ${branding.footerAddress ? html`<footer>${branding.footerAddress}</footer>` : ""}
      </body>
    </html>`
}

/** A page that states one outcome, such as a confirmed subscription or a broken link. */
export function renderMessagePage({ workspace, title, message }: MessagePageOptions) {
  return renderLayout(
    workspace,
    title,
    html`<h1>${title}</h1>
      <p class="muted">${message}</p>`,
  )
}

/**
 * The page a confirmation link opens: one button that posts to the link. Opening the page
 * changes nothing, so a mail scanner that opens the link confirms nothing, and the form works
 * without JavaScript.
 */
export function renderConfirmPage({ workspace, email, formAction }: ConfirmPageOptions) {
  const name = getPageName(workspace)
  const title = "Confirm your subscription"

  return renderLayout(
    workspace,
    title,
    html`<h1>${title}</h1>
      <p class="muted">Confirm that ${email} should get email from ${name}.</p>
      <form method="post" action="${formAction}">
        <div class="actions">
          <button type="submit" class="primary">Confirm subscription</button>
        </div>
      </form>
      <p class="muted small">
        If you didn’t ask for this, close this page. You won’t get anything else from ${name}.
      </p>`,
  )
}

/** Whether a topic is off and the page may not turn it on, which leaves its box disabled. */
function isTopicLocked(topic: PreferenceTopic) {
  return !topic.isSubscribed && !topic.canTurnOn
}

function renderTopic(
  topic: PreferenceTopic,
  isChecked: boolean,
  isDisabled: boolean,
  isHighlighted: boolean,
) {
  const id = `topic-${topic.id}`
  const descriptionId = `${id}-description`

  return html`<div class="topic${isHighlighted ? " highlight" : ""}">
    <input type="hidden" name="shown" value="${topic.id}" />
    <input
      type="checkbox"
      id="${id}"
      name="topic"
      value="${topic.id}"
      ${isChecked ? raw(" checked") : ""}${isDisabled ? raw(" disabled") : ""}${topic.description ? html` aria-describedby="${descriptionId}"` : ""}
    />
    <div>
      <label for="${id}">${topic.name}</label>
      ${topic.description ? html`<p class="muted" id="${descriptionId}">${topic.description}</p>` : ""}
    </div>
  </div>`
}

/** The lead under the title: what an unsubscribe link asks, or what the page manages. */
function renderLead(name: string, email: string, unsubscribeTopic: PreferenceTopic | undefined) {
  if (!unsubscribeTopic) {
    return html`<p class="muted">Choose what ${name} emails to ${email}.</p>`
  }

  if (!unsubscribeTopic.isSubscribed) {
    return html`<p class="muted">
      ${email} no longer gets ${unsubscribeTopic.name}. You can change any other topic below.
    </p>`
  }

  return html`<p class="muted">
    Save to stop getting ${unsubscribeTopic.name} at ${email}. Its box is already unticked, and you
    can change any other topic too.
  </p>`
}

/** Why some boxes are off: the contact opted out of everything, or a topic needs a new signup. */
function renderExplanation(name: string, topics: PreferenceTopic[], isOptedOut: boolean) {
  if (isOptedOut) {
    return html`<p class="notice">
      You unsubscribed from all email from ${name}. To get email again, sign up again on their site.
    </p>`
  }

  if (topics.some(isTopicLocked)) {
    return html`<p class="notice">
      To turn on a topic that is off here, sign up for it again on ${name}’s site.
    </p>`
  }

  return ""
}

/**
 * The preferences form: one box per topic, a save button and an unsubscribe-from-all button. It
 * posts to its own token, so it works without JavaScript.
 */
export function renderPreferencesPage({
  workspace,
  email,
  topics,
  formAction,
  isOptedOut,
  unsubscribeTopicId,
  notice,
}: PreferencesPageOptions) {
  const name = getPageName(workspace)
  const unsubscribeTopic = topics.find(topic => topic.id === unsubscribeTopicId)
  const title = "Email preferences"

  const form =
    topics.length === 0
      ? html`<p>There are no topics to choose from.</p>`
      : html`<form method="post" action="${formAction}">
          <fieldset>
            <legend>Topics</legend>
            ${topics.map(topic => {
              const isHighlighted = topic.id === unsubscribeTopic?.id
              const isChecked = topic.isSubscribed && !isHighlighted

              return renderTopic(topic, isChecked, isTopicLocked(topic), isHighlighted)
            })}
          </fieldset>
          <div class="actions">
            <button type="submit" class="primary" name="action" value="save">
              Save preferences
            </button>
            <button type="submit" class="secondary" name="action" value="unsubscribe_all">
              Unsubscribe from all
            </button>
          </div>
        </form>`

  return renderLayout(
    workspace,
    title,
    html`<h1>${title}</h1>
      ${renderLead(name, email, unsubscribeTopic)}
      ${notice ? html`<p class="notice" role="status">${NOTICES[notice]}</p>` : ""}
      ${renderExplanation(name, topics, isOptedOut)} ${form}`,
  )
}
