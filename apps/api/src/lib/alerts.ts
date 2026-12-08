import { getErrorMessage, SECOND_MS } from "@underpin/utils"
import { env } from "../env"

/**
 * Where deliverability alerts go: Slack through an incoming webhook, and Telegram through a bot.
 * Each channel is off until its env flag turns it on. The jobs reach a channel only through
 * `AlertSender`, and the tests hand each sender a fake `fetch`, so nothing reaches Slack or
 * Telegram outside a deploy that asks for it.
 */

export interface AlertSender {
  /** Names the channel in logs. */
  name: string
  /** Posts the text. Rejects when the channel refuses it. */
  send(text: string): Promise<void>
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>

interface SlackSenderOptions {
  webhookUrl: string
  fetch?: Fetch
}

interface TelegramSenderOptions {
  botToken: string
  chatId: string
  fetch?: Fetch
}

// A channel that hangs must not hold the job past its expiry.
const POST_TIMEOUT_MS = 10 * SECOND_MS

/** Posts a JSON body, and rejects with the channel's status when it refuses. */
async function postJson(fetch: Fetch, channel: string, url: string, body: object) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(POST_TIMEOUT_MS),
  })

  if (!response.ok) throw new Error(`${channel} answered ${response.status}`)
}

/**
 * Escapes the three characters Slack reads as markup, so a workspace name such as
 * `<!channel>` reaches the channel as text rather than as a mention or a link.
 */
export function escapeSlackText(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

/** A Slack channel, through the incoming webhook that names it. */
export function createSlackSender({
  webhookUrl,
  fetch = globalThis.fetch,
}: SlackSenderOptions): AlertSender {
  return {
    name: "Slack",
    send: async text => await postJson(fetch, "Slack", webhookUrl, { text: escapeSlackText(text) }),
  }
}

/** A Telegram chat, through the bot the token names. Sent without a parse mode, as plain text. */
export function createTelegramSender({
  botToken,
  chatId,
  fetch = globalThis.fetch,
}: TelegramSenderOptions): AlertSender {
  const url = `https://api.telegram.org/bot${botToken}/sendMessage`

  return {
    name: "Telegram",
    send: async text => await postJson(fetch, "Telegram", url, { chat_id: chatId, text }),
  }
}

/** The channels the env turns on. Empty by default, which keeps every alert in the log alone. */
export function getAlertSenders(): AlertSender[] {
  const senders: AlertSender[] = []

  if (env.ALERTS_SLACK_ENABLED && env.ALERTS_SLACK_WEBHOOK_URL !== undefined) {
    senders.push(createSlackSender({ webhookUrl: env.ALERTS_SLACK_WEBHOOK_URL }))
  }

  if (
    env.ALERTS_TELEGRAM_ENABLED &&
    env.ALERTS_TELEGRAM_BOT_TOKEN !== undefined &&
    env.ALERTS_TELEGRAM_CHAT_ID !== undefined
  ) {
    senders.push(
      createTelegramSender({
        botToken: env.ALERTS_TELEGRAM_BOT_TOKEN,
        chatId: env.ALERTS_TELEGRAM_CHAT_ID,
      }),
    )
  }

  return senders
}

/** The channels every job posts to, read from the env once. */
export const ALERT_SENDERS = getAlertSenders()

/**
 * Logs the alert and posts it to every channel. A channel that fails is logged and the others
 * still get it, so one broken webhook never silences the rest. True when at least one channel
 * took it, or when none is on and the log is the only place it goes.
 */
export async function sendAlert(senders: AlertSender[], text: string) {
  console.warn(`Alert: ${text}`)
  if (senders.length === 0) return true

  const results = await Promise.allSettled(senders.map(sender => sender.send(text)))

  results.forEach((result, index) => {
    if (result.status === "rejected") {
      console.error(`The ${senders[index]?.name} alert failed: ${getErrorMessage(result.reason)}`)
    }
  })

  return results.some(result => result.status === "fulfilled")
}
