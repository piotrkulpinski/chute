interface Mailbox {
  address: string
  /** The display name exactly as the header carries it: quoted, or as RFC 2047 encoded words. */
  name?: string
}

interface NameToken {
  text: string
  isDecodedWord: boolean
}

// An unquoted local part of dot-separated atoms, and a domain of two or more labels whose last
// starts with a letter. Stricter than RFC 5322, which also allows quoted local parts and
// address literals, so no character in the address can start a second mailbox, and every
// address names a host a mail server can look up. A label starts and ends with a letter or a
// digit, as RFC 1035 asks.
const LOCAL_ATOM = "[\\w!#$%&'*+/=?^`{|}~-]+"
export const DOMAIN_LABEL_SOURCE = "[a-z\\d](?:[a-z\\d-]{0,61}[a-z\\d])?"
const TOP_LEVEL_LABEL = "[a-z](?:[a-z\\d-]{0,61}[a-z\\d])?"
const DOMAIN_SOURCE = `(?:${DOMAIN_LABEL_SOURCE}\\.)+${TOP_LEVEL_LABEL}`
const ADDRESS_PATTERN = new RegExp(`^${LOCAL_ATOM}(?:\\.${LOCAL_ATOM})*@${DOMAIN_SOURCE}$`, "i")
const DOMAIN_PATTERN = new RegExp(`^${DOMAIN_SOURCE}$`, "i")

// RFC 5321's limits: 64 octets for the local part and 254 for a whole address in a path. A
// domain fits in 253.
const LOCAL_PART_MAX_LENGTH = 64
const ADDRESS_MAX_LENGTH = 254
const DOMAIN_MAX_LENGTH = 253

// A display name, then the address in angle brackets. The name is a quoted string, or a phrase
// without the characters that end a mailbox or start another (`,`, `;`, `:`, `@`, `<`, `>`), so a
// value such as `a@evil.example, Name <x@own.example>` names one mailbox or none.
const NAMED_ADDRESS_PATTERN = /^("(?:[^"\\]|\\.)*"|[^",;:@<>()[\]\\]*)\s*<([^<>]+)>$/

// An RFC 2047 encoded word, such as `=?UTF-8?B?6JKL?=`: a charset (with an optional `*language`),
// the encoding (`B` for base64, `Q` for quoted-printable) and the encoded text.
const ENCODED_WORD_PATTERN = /=\?([^?*\s]+)(?:\*[^?\s]*)?\?([bq])\?([^?\s]*)\?=/gi
const WHOLE_ENCODED_WORD_PATTERN = new RegExp(`^${ENCODED_WORD_PATTERN.source}$`, "i")

// oxlint-disable-next-line no-control-regex
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/

// Control characters and the bidirectional overrides and isolates, which a decoded name could
// use to break a line or reverse how the text around it reads.
const UNSAFE_NAME_CHARACTER_PATTERN = /[\p{Cc}‪-‮⁦-⁩]/gu

function getEncodedWordBytes(encoding: string, text: string) {
  if (encoding.toUpperCase() === "B") {
    return Uint8Array.from(atob(text), character => character.charCodeAt(0))
  }

  const binary = text
    .replaceAll("_", " ")
    .replaceAll(/=([\da-f]{2})/gi, (_match, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}

function decodeEncodedWord(word: string, charset: string, encoding: string, text: string) {
  try {
    const decoder = new TextDecoder(charset, { fatal: true })
    return decoder.decode(getEncodedWordBytes(encoding, text))
  } catch {
    // An unknown charset, bad base64 or bytes the charset cannot read keep the word as sent.
    return word
  }
}

/**
 * Decodes every encoded word in a name. RFC 2047 says a reader drops the whitespace between two
 * encoded words, so a name split across several reads as one. The whitespace stays next to a
 * word that did not decode, so the word keeps its place as sent.
 */
function decodeEncodedWords(name: string) {
  const tokens: NameToken[] = name.split(/(\s+)/).map(token => {
    const text = token.replaceAll(ENCODED_WORD_PATTERN, decodeEncodedWord)
    return { text, isDecodedWord: text !== token && WHOLE_ENCODED_WORD_PATTERN.test(token) }
  })

  return tokens
    .filter((token, index) => {
      const isBetweenDecodedWords =
        tokens[index - 1]?.isDecodedWord === true && tokens[index + 1]?.isDecodedWord === true
      return !(token.text.trim() === "" && isBetweenDecodedWords)
    })
    .map(token => token.text)
    .join("")
}

/**
 * The form an email address is stored and compared in. A contact is unique per workspace by
 * this form, and a suppression matches on it, so `Jane@Example.com ` and `jane@example.com` are
 * one recipient.
 */
export function normalizeEmail(email: string) {
  return email.trim().toLowerCase()
}

/**
 * Whether a value holds a control character. A header value with a line break could add a
 * header of its own, so a subject or an address with one is refused.
 */
export function hasControlCharacter(value: string) {
  return CONTROL_CHARACTER_PATTERN.test(value)
}

/**
 * Whether a value is a bare address a mail server accepts, such as a contact's email, with
 * nothing around it and within RFC 5321's length limits.
 */
export function isEmailAddress(value: string) {
  if (value.length > ADDRESS_MAX_LENGTH || !ADDRESS_PATTERN.test(value)) return false

  return value.lastIndexOf("@") <= LOCAL_PART_MAX_LENGTH
}

/** Whether a value is a domain name of two or more labels, such as `example.com`. */
export function isDomainName(value: string) {
  return value.length <= DOMAIN_MAX_LENGTH && DOMAIN_PATTERN.test(value)
}

/** The lowercased domain of a bare address, or undefined for a value without one. */
export function findEmailDomain(email: string) {
  const index = email.lastIndexOf("@")
  if (index === -1) return

  // An address ending in `@` has no domain, so the empty string falls back too.
  return email.slice(index + 1).toLowerCase() || undefined
}

/**
 * Splits a mailbox such as `Name <hello@example.com>` into its address and display name, or
 * returns undefined when the value is no single mailbox. Neither part changes case: the address
 * is normalized by the caller, and an encoded name is case-sensitive.
 */
export function parseMailbox(value: string): Mailbox | undefined {
  if (hasControlCharacter(value)) return

  const trimmed = value.trim()
  const match = trimmed.match(NAMED_ADDRESS_PATTERN)
  const address = (match?.[2] ?? trimmed).trim()
  if (!isEmailAddress(address)) return

  const name = match?.[1]?.trim()
  return name ? { address, name } : { address }
}

/**
 * A display name as a person reads it: quotes and escapes removed, RFC 2047 encoded words
 * (`=?UTF-8?B?6JKL5bCP5piO?=`) decoded, and control and bidirectional characters removed. A word
 * that does not decode stays as sent.
 */
export function formatDisplayName(name: string) {
  const trimmed = name.trim()
  const isQuoted = trimmed.length > 1 && trimmed.startsWith('"') && trimmed.endsWith('"')
  // Some senders quote encoded words, which RFC 2047 forbids, so a quoted name is decoded too.
  const unquoted = isQuoted ? trimmed.slice(1, -1).replaceAll(/\\(.)/g, "$1") : trimmed

  return decodeEncodedWords(unquoted).replaceAll(UNSAFE_NAME_CHARACTER_PATTERN, "").trim()
}

/** A mailbox as a person reads it, `Name <hello@example.com>`, or the address alone. */
export function formatMailbox(address: string, name?: string | null) {
  const displayName = name ? formatDisplayName(name) : ""
  return displayName ? `${displayName} <${address}>` : address
}

/**
 * Whether a value is exactly one mailbox for a `From` or `Reply-To` header: a bare address
 * (`hello@example.com`) or one with a display name (`Example <hello@example.com>` or
 * `"Example, Inc." <hello@example.com>`), with no control character.
 */
export function isMailbox(value: string) {
  return parseMailbox(value) !== undefined
}

/** The lowercased domain of a mailbox's address, or undefined when the value is no mailbox. */
export function findMailboxDomain(value: string) {
  const address = parseMailbox(value)?.address
  return address === undefined ? undefined : findEmailDomain(address)
}
