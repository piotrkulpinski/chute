import { describe, expect, test } from "bun:test"
import type { GetAccountCommand, GetAccountResponse } from "@aws-sdk/client-sesv2"
import {
  createSesAccount,
  getSesAccounts,
  parseAccountResponse,
  parseEnforcementStatus,
} from "./ses-account"

/** A stand-in for the SES v2 client that answers `GetAccount` and records each command. */
function createFakeClient(response: GetAccountResponse) {
  const commands: GetAccountCommand[] = []

  return {
    commands,
    send: async (command: GetAccountCommand) => {
      commands.push(command)
      return response
    },
  }
}

describe("parseEnforcementStatus", () => {
  test("reads SES's statuses and keeps an unknown one as unknown", () => {
    expect(parseEnforcementStatus("HEALTHY")).toBe("healthy")
    expect(parseEnforcementStatus("PROBATION")).toBe("probation")
    expect(parseEnforcementStatus("SHUTDOWN")).toBe("shutdown")
    expect(parseEnforcementStatus("SOMETHING_NEW")).toBe("unknown")
    expect(parseEnforcementStatus("toString")).toBe("unknown")
    expect(parseEnforcementStatus(undefined)).toBe("unknown")
  })
})

describe("parseAccountResponse", () => {
  test("reads the sending status, the enforcement status and the quota", () => {
    expect(
      parseAccountResponse({
        SendingEnabled: true,
        ProductionAccessEnabled: true,
        EnforcementStatus: "PROBATION",
        SendQuota: { Max24HourSend: 50_000, MaxSendRate: 14, SentLast24Hours: 1234 },
      }),
    ).toEqual({
      sendingEnabled: true,
      productionAccessEnabled: true,
      enforcementStatus: "probation",
      max24HourSend: 50_000,
      maxSendRate: 14,
      sentLast24Hours: 1234,
    })
  })

  test("reads a missing figure as zero and a missing flag as off", () => {
    expect(parseAccountResponse({})).toEqual({
      sendingEnabled: false,
      productionAccessEnabled: false,
      enforcementStatus: "unknown",
      max24HourSend: 0,
      maxSendRate: 0,
      sentLast24Hours: 0,
    })
  })
})

describe("createSesAccount", () => {
  test("reads the account with one GetAccount call", async () => {
    const client = createFakeClient({ SendingEnabled: true, EnforcementStatus: "HEALTHY" })
    const account = createSesAccount({ stream: "transactional", region: "eu-central-1", client })

    const status = await account.getStatus()

    expect(status).toMatchObject({ sendingEnabled: true, enforcementStatus: "healthy" })
    expect(client.commands).toHaveLength(1)
    expect(client.commands[0]?.constructor.name).toBe("GetAccountCommand")
  })
})

describe("getSesAccounts", () => {
  test("configures no account without an SES region, so nothing reaches AWS", () => {
    expect(getSesAccounts()).toEqual([])
  })
})
