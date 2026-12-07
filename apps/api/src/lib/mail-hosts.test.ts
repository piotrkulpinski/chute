import { describe, expect, test } from "bun:test"
import { FAKE_MAIL_HOST_RESOLVER, lookupMailHost, type MailHostResolver } from "./mail-hosts"

interface Answers {
  mx?: { exchange: string; priority: number }[] | string
  a?: string[] | string
  aaaa?: string[] | string
}

/** A resolver that answers each query with records, or fails it with the given error code. */
function createResolver({ mx = "ENOTFOUND", a = "ENOTFOUND", aaaa = "ENOTFOUND" }: Answers) {
  function answer<T>(value: T[] | string) {
    if (typeof value !== "string") return Promise.resolve(value)
    return Promise.reject(Object.assign(new Error(value), { code: value }))
  }

  return {
    resolveMx: () => answer(mx),
    resolve4: () => answer(a),
    resolve6: () => answer(aaaa),
  } satisfies MailHostResolver
}

const MX = [{ exchange: "mx.example.com", priority: 10 }]

describe("lookupMailHost", () => {
  test("finds a domain with an MX record", async () => {
    expect(await lookupMailHost("example.com", createResolver({ mx: MX }))).toBe("found")
  })

  test("falls back to an A or AAAA record when the domain has no MX", async () => {
    expect(await lookupMailHost("example.com", createResolver({ a: ["192.0.2.1"] }))).toBe("found")
    expect(
      await lookupMailHost("example.com", createResolver({ mx: "ENODATA", aaaa: ["2001:db8::1"] })),
    ).toBe("found")
  })

  test("misses a domain that does not exist or has no MX, A or AAAA record", async () => {
    expect(await lookupMailHost("example.com", createResolver({}))).toBe("missing")
    expect(
      await lookupMailHost("example.com", createResolver({ mx: [], a: "ENODATA", aaaa: [] })),
    ).toBe("missing")
  })

  test("misses a domain with a null MX, even with an A record", async () => {
    const resolver = createResolver({ mx: [{ exchange: "", priority: 0 }], a: ["192.0.2.1"] })
    expect(await lookupMailHost("example.com", resolver)).toBe("missing")
  })

  test("answers unknown for a server failure, so the send goes ahead", async () => {
    expect(await lookupMailHost("example.com", createResolver({ mx: "ESERVFAIL" }))).toBe("unknown")
    expect(await lookupMailHost("example.com", createResolver({ a: "ETIMEOUT" }))).toBe("unknown")
  })

  test("answers unknown when DNS takes longer than the timeout", async () => {
    const resolver: MailHostResolver = {
      ...createResolver({}),
      resolveMx: () => new Promise(resolve => setTimeout(() => resolve(MX), 1000)),
    }

    expect(await lookupMailHost("example.com", resolver, 20)).toBe("unknown")
  })
})

describe("FAKE_MAIL_HOST_RESOLVER", () => {
  test("finds every domain but one under .invalid", async () => {
    expect(await lookupMailHost("example.com", FAKE_MAIL_HOST_RESOLVER)).toBe("found")
    expect(await lookupMailHost("nowhere.invalid", FAKE_MAIL_HOST_RESOLVER)).toBe("missing")
  })
})
