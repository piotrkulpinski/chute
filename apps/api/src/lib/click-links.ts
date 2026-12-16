import { findBroadcastClick, recordBroadcastClick } from "@chute/database/broadcast-results"
import { redactQueryError } from "@chute/database/errors"
import { findWorkspaceTokenSecret } from "@chute/database/workspaces"
import { createClickToken, verifyClickToken } from "./link-tokens"

/**
 * The tracked links of a broadcast's copy. The copy is rendered once with a numbered placeholder
 * in place of each content link, `{{click:<number>}}`, and the broadcast lists the URLs in that
 * order. Each reader's copy fills every placeholder with `/click/<token>` on the marketing domain,
 * where the token names the reader's copy and the link's number, and the redirect forwards to the
 * listed URL.
 */

/** A copy's link placeholders, and the URLs they stand for. */
export interface LinkTracker {
  /** The URLs in the order the placeholders number them. */
  links: string[]
  /** The placeholder of a URL, numbering a URL the first time it is seen. */
  trackLink: (url: string) => string
}

/** What a reader's copy needs to fill its link placeholders. */
export interface CopyLinks {
  domain: string
  secret: string
  /** How many links the broadcast lists. A placeholder past them is left as written. */
  count: number
}

const CLICK_PLACEHOLDER = /\{\{click:(\d+)\}\}/g

/**
 * A tracker that starts from the links an earlier cohort listed, so a number a sent copy carries
 * keeps naming the same URL. The same URL twice shares one number.
 */
export function createLinkTracker(existing: readonly string[] = []): LinkTracker {
  const links = [...existing]

  return {
    links,
    trackLink(url) {
      let index = links.indexOf(url)
      if (index === -1) index = links.push(url) - 1

      return `{{click:${index}}}`
    },
  }
}

/** The click redirect of a token on the workspace's marketing domain. */
export function getClickUrl(domain: string, token: string) {
  return `https://${domain}/click/${token}`
}

/** A body with each link placeholder replaced by the reader's own redirect URL. */
export function fillClickUrls(
  body: string,
  messageId: string,
  { domain, secret, count }: CopyLinks,
) {
  return body.replace(CLICK_PLACEHOLDER, (placeholder, number: string) => {
    const linkIndex = Number(number)
    if (linkIndex >= count) return placeholder

    return getClickUrl(domain, createClickToken(secret, { messageId, linkIndex }))
  })
}

/**
 * The URL a click token sends its reader to, after recording the click, or undefined for a token
 * the workspace did not sign or a link its copy did not carry. A failed record still forwards:
 * the reader asked for the page, and a lost click costs only a count. `isRecorded` false only
 * looks the link up, for a `HEAD` request that checks the link without a reader behind it.
 */
export async function followClickLink(workspaceId: string, token: string, isRecorded = true) {
  const secret = await findWorkspaceTokenSecret(workspaceId)
  if (secret === undefined) return

  const target = verifyClickToken(secret, token)
  if (!target) return

  const click = await findBroadcastClick({ workspaceId, ...target })
  if (!click) return

  if (isRecorded) {
    try {
      await recordBroadcastClick(click)
    } catch (error) {
      console.error(`The click on ${target.messageId} was not recorded`, redactQueryError(error))
    }
  }

  return click.url
}
