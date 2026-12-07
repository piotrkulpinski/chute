import { describe, expect, test } from "bun:test"
import { findRejection } from "@chute/database/test-workspace"
import {
  MIN_DISPOSABLE_DOMAINS,
  parseDisposableDomains,
  refreshDisposableDomains,
} from "./refresh-disposable-domains"

const LIST_URL = "https://list.example/domains.txt"

/** A list file with this many domains. */
function createList(count: number) {
  return Array.from({ length: count }, (_, index) => `throwaway-${index}.example`).join("\n")
}

/** A fetch that answers the text with the status, and a store that records what it got. */
function createFakes(text: string, status = 200) {
  const stored: (readonly string[])[] = []

  return {
    stored,
    fetch: async () => new Response(text, { status }),
    replace: async (domains: readonly string[]) => {
      stored.push(domains)
      return { added: domains.length, removed: 0 }
    },
  }
}

describe("parseDisposableDomains", () => {
  test("reads one lowercased domain a line and skips blanks, comments and junk", () => {
    expect(
      parseDisposableDomains("Mailinator.com\n\n# A comment\nnot a domain\n10minutemail.com\r\n"),
    ).toEqual(["mailinator.com", "10minutemail.com"])
  })

  test("lists a domain given twice once", () => {
    expect(parseDisposableDomains("a.example\nA.example\n")).toEqual(["a.example"])
  })
})

describe("refreshDisposableDomains", () => {
  test("stores the downloaded list", async () => {
    const fakes = createFakes(createList(MIN_DISPOSABLE_DOMAINS))

    const result = await refreshDisposableDomains({ url: LIST_URL, ...fakes })

    expect(result.total).toBe(MIN_DISPOSABLE_DOMAINS)
    expect(fakes.stored).toHaveLength(1)
  })

  test("keeps the last list when the download fails", async () => {
    const fakes = createFakes("Not found", 404)

    expect(await findRejection(refreshDisposableDomains({ url: LIST_URL, ...fakes }))).toContain(
      "kept the last list",
    )
    expect(fakes.stored).toEqual([])
  })

  test("keeps the last list when the download holds too few domains", async () => {
    const fakes = createFakes(createList(MIN_DISPOSABLE_DOMAINS - 1))

    expect(await findRejection(refreshDisposableDomains({ url: LIST_URL, ...fakes }))).toContain(
      "kept the last list",
    )
    expect(fakes.stored).toEqual([])
  })
})
