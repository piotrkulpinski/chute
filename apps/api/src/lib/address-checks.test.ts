import { describe, expect, test } from "bun:test"
import { db } from "@chute/database"
import { mailHostChecks } from "@chute/database/schema"
import {
  createTestBlock,
  createTestDisposableDomain,
  createTestDomain,
} from "@chute/database/test-address-checks"
import { skipWithoutPostgres } from "@chute/database/test-postgres"
import { eq } from "drizzle-orm"
import { checkAddresses, findRejectReason } from "./address-checks"
import { FAKE_MAIL_HOST_RESOLVER, type MailHostResolver } from "./mail-hosts"

/** A resolver whose every query fails with the code, and that lists the domains of its MX queries. */
function createFailingResolver(code: string) {
  const calls: string[] = []

  function fail() {
    return Promise.reject(Object.assign(new Error(code), { code }))
  }

  const resolver: MailHostResolver = {
    resolveMx(domain) {
      calls.push(domain)
      return fail()
    },
    resolve4: fail,
    resolve6: fail,
  }

  return { calls, resolver }
}

describe.skipIf(skipWithoutPostgres)("checkAddresses", () => {
  test("passes an address with a mail server", async () => {
    expect(await findRejectReason(`jane@${createTestDomain()}`)).toBeUndefined()
  })

  test("refuses a malformed address before any lookup", async () => {
    const { calls, resolver } = createFailingResolver("ENOTFOUND")

    expect(await findRejectReason("jane..doe@example.com", { resolver })).toBe("invalid_format")
    expect(calls).toEqual([])
  })

  test("refuses a blocked address and every address on a blocked domain or its subdomains", async () => {
    const domain = createTestDomain()
    await using address = await createTestBlock("address", `jane@${createTestDomain()}`)
    await using _domainBlock = await createTestBlock("domain", domain)

    const rejected = await checkAddresses([
      address.block.value,
      `john@${domain}`,
      `john@mail.${domain}`,
      `john@other${domain}`,
    ])

    expect([...rejected]).toEqual([
      [address.block.value, "blocked"],
      [`john@${domain}`, "blocked"],
      [`john@mail.${domain}`, "blocked"],
    ])
  })

  test("refuses an address on a disposable domain or a subdomain of one", async () => {
    await using disposable = await createTestDisposableDomain()

    expect(await findRejectReason(`jane@${disposable.domain}`)).toBe("disposable")
    expect(await findRejectReason(`jane@x.${disposable.domain}`)).toBe("disposable")
  })

  test("lets an allowed address or domain pass the disposable check, unless it is blocked", async () => {
    await using disposable = await createTestDisposableDomain()
    await using allowedDomain = await createTestDisposableDomain()
    const allowedAddress = `jane@${disposable.domain}`
    const blocked = `john@${allowedDomain.domain}`
    await using _address = await createTestBlock("address", allowedAddress, "allow")
    await using _domain = await createTestBlock("domain", allowedDomain.domain, "allow")
    await using _block = await createTestBlock("address", blocked)

    const rejected = await checkAddresses([
      allowedAddress,
      `john@${disposable.domain}`,
      `jane@mail.${allowedDomain.domain}`,
      blocked,
    ])

    expect(Object.fromEntries(rejected)).toEqual({
      [`john@${disposable.domain}`]: "disposable",
      [blocked]: "blocked",
    })
  })

  test("skips the disposable check when asked, and runs the rest", async () => {
    await using disposable = await createTestDisposableDomain()

    expect(
      await findRejectReason(`jane@${disposable.domain}`, { checkDisposable: false }),
    ).toBeUndefined()
    expect(await findRejectReason("jane@nowhere.invalid", { checkDisposable: false })).toBe(
      "no_mail_host",
    )
  })

  test("refuses an address whose domain has no mail server", async () => {
    expect(await findRejectReason("jane@nowhere.invalid")).toBe("no_mail_host")
  })

  test("lets a domain through once the lookups used up their time", async () => {
    const domains = ["a.invalid", "b.invalid", "c.invalid"]
    const slow: MailHostResolver = {
      ...FAKE_MAIL_HOST_RESOLVER,
      resolveMx: async domain => {
        await Bun.sleep(50)
        return await FAKE_MAIL_HOST_RESOLVER.resolveMx(domain)
      },
    }

    const rejected = await checkAddresses(
      domains.map(domain => `jane@${domain}`),
      { resolver: slow, lookupBudgetMs: 10 },
    )

    expect(rejected.size).toBe(0)
  })

  test("lets an address through when DNS fails, and stores no answer", async () => {
    const domain = createTestDomain()
    const { calls, resolver } = createFailingResolver("ESERVFAIL")

    expect(await findRejectReason(`jane@${domain}`, { resolver, cache: true })).toBeUndefined()
    expect(calls).toEqual([domain])
    expect(await db.$count(mailHostChecks, eq(mailHostChecks.domain, domain))).toBe(0)
  })

  test("stores a definite answer and reads it instead of DNS for a day", async () => {
    const domain = createTestDomain()
    const { calls, resolver } = createFailingResolver("ENOTFOUND")

    try {
      expect(await findRejectReason(`jane@${domain}`, { resolver, cache: true })).toBe(
        "no_mail_host",
      )
      expect(await findRejectReason(`john@${domain}`, { resolver, cache: true })).toBe(
        "no_mail_host",
      )

      expect(calls).toEqual([domain])
      expect(
        (
          await db.select().from(mailHostChecks).where(eq(mailHostChecks.domain, domain)).limit(1)
        )[0],
      ).toMatchObject({
        hasMailHost: false,
      })
    } finally {
      await db.delete(mailHostChecks).where(eq(mailHostChecks.domain, domain))
    }
  })

  test("asks DNS again once the stored answer is a day old", async () => {
    const domain = createTestDomain()
    const { calls, resolver } = createFailingResolver("ESERVFAIL")
    const yesterday = new Date(Date.now() - 25 * 60 * 60 * 1000)
    await db.insert(mailHostChecks).values({ domain, hasMailHost: false, checkedAt: yesterday })

    try {
      expect(await findRejectReason(`jane@${domain}`, { resolver, cache: true })).toBeUndefined()
      expect(calls).toEqual([domain])
    } finally {
      await db.delete(mailHostChecks).where(eq(mailHostChecks.domain, domain))
    }
  })

  test("looks each domain up once, however many addresses share it", async () => {
    const domain = createTestDomain()
    const { calls, resolver } = createFailingResolver("ESERVFAIL")

    await checkAddresses([`a@${domain}`, `b@${domain}`, `c@${domain}`], { resolver })

    expect(calls).toEqual([domain])
  })
})
