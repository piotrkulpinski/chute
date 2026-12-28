import { describe, expect, test } from "bun:test"
import type { Datapoint } from "@aws-sdk/client-cloudwatch"
import type { GetAccountCommand, GetAccountResponse } from "@aws-sdk/client-sesv2"
import {
  createSesAccount,
  getSesAccounts,
  parseAccountResponse,
  parseEnforcementStatus,
  type SesV2Sender,
} from "./ses-account"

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

interface TestAccountOptions {
  client?: SesV2Sender
  /** What CloudWatch answers for each metric. */
  datapoints?: Record<string, Datapoint[]>
}

function createTestAccount({
  client = createFakeClient({}),
  datapoints = {},
}: TestAccountOptions = {}) {
  return createSesAccount({
    stream: "transactional",
    region: "eu-central-1",
    client,
    cloudWatch: {
      send: async ({ input }) => {
        // CloudWatch answers an unknown metric with no data and no error.
        expect(input).toMatchObject({
          Namespace: "AWS/SES",
          Statistics: ["Maximum"],
          Period: 3600,
        })
        return { Datapoints: datapoints[input.MetricName ?? ""] }
      },
    },
  })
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
    const account = createTestAccount({ client })

    const status = await account.getStatus()

    expect(status).toMatchObject({ sendingEnabled: true, enforcementStatus: "healthy" })
    expect(client.commands).toHaveLength(1)
    expect(client.commands[0]?.constructor.name).toBe("GetAccountCommand")
  })

  test("reads the latest hour of each rate, measured when the older one was", async () => {
    const account = createTestAccount({
      datapoints: {
        "Reputation.BounceRate": [
          { Maximum: 0.012, Timestamp: new Date("2026-12-01T10:00:00Z") },
          { Maximum: 0.031, Timestamp: new Date("2026-12-01T12:00:00Z") },
          { Maximum: 0.02, Timestamp: new Date("2026-12-01T11:00:00Z") },
        ],
        "Reputation.ComplaintRate": [
          { Maximum: 0.0004, Timestamp: new Date("2026-12-01T09:00:00Z") },
        ],
      },
    })

    expect(await account.getRates()).toEqual({
      bounceRate: 0.031,
      complaintRate: 0.0004,
      ratesMeasuredAt: new Date("2026-12-01T09:00:00Z"),
    })
  })

  test("answers no rate, never zero, when AWS published none", async () => {
    expect(await createTestAccount().getRates()).toEqual({
      bounceRate: null,
      complaintRate: null,
      ratesMeasuredAt: null,
    })
  })
})

describe("getSesAccounts", () => {
  test("configures no account without an SES region, so nothing reaches AWS", () => {
    expect(getSesAccounts()).toEqual([])
  })
})
