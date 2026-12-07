import { describe, expect, test } from "bun:test"
import {
  findMissingSendKey,
  findReaderKeyPair,
  findSenderKeyPair,
  findMissingReaderKey,
  getMarketingIssues,
  getMissingAlertSettings,
  isLocalStage,
  isSesRegionMissing,
} from "./env"

const READER_KEYS = {
  TRANSACTIONAL_AWS_ACCESS_KEY_ID: "reader-id",
  TRANSACTIONAL_AWS_SECRET_ACCESS_KEY: "reader-secret",
}

const SEND_KEYS = {
  TRANSACTIONAL_SEND_AWS_ACCESS_KEY_ID: "sender-id",
  TRANSACTIONAL_SEND_AWS_SECRET_ACCESS_KEY: "sender-secret",
}

describe("isLocalStage", () => {
  test("counts only development and the tests as local", () => {
    expect(isLocalStage("development")).toBe(true)
    expect(isLocalStage("test")).toBe(true)

    for (const nodeEnv of ["production", "staging", "prod", undefined]) {
      expect(isLocalStage(nodeEnv)).toBe(false)
    }
  })
})

describe("isSesRegionMissing", () => {
  test("requires a region outside development and the tests", () => {
    for (const NODE_ENV of ["production", "staging", undefined]) {
      expect(isSesRegionMissing({ NODE_ENV })).toBe(true)
      expect(isSesRegionMissing({ NODE_ENV, TRANSACTIONAL_SES_REGION: "eu-central-1" })).toBe(false)
    }
  })

  test("lets development and the tests run on the fake transport", () => {
    expect(isSesRegionMissing({ NODE_ENV: "development" })).toBe(false)
    expect(isSesRegionMissing({ NODE_ENV: "test" })).toBe(false)
  })
})

describe("findReaderKeyPair", () => {
  test("reads the reader pair and ignores the send-only one", () => {
    expect(findReaderKeyPair({ ...READER_KEYS, ...SEND_KEYS }, "transactional")).toEqual({
      accessKeyId: "reader-id",
      secretAccessKey: "reader-secret",
    })
  })

  test("leaves credentials to the AWS SDK without a whole pair", () => {
    expect(findReaderKeyPair({}, "transactional")).toBeUndefined()
    expect(
      findReaderKeyPair({ TRANSACTIONAL_AWS_ACCESS_KEY_ID: "reader-id" }, "transactional"),
    ).toBeUndefined()
    expect(findReaderKeyPair(SEND_KEYS, "transactional")).toBeUndefined()
  })
})

describe("findSenderKeyPair", () => {
  test("sends with the send-only pair when it is set", () => {
    expect(findSenderKeyPair({ ...READER_KEYS, ...SEND_KEYS }, "transactional")).toEqual({
      accessKeyId: "sender-id",
      secretAccessKey: "sender-secret",
    })
    expect(findSenderKeyPair(SEND_KEYS, "transactional")).toEqual({
      accessKeyId: "sender-id",
      secretAccessKey: "sender-secret",
    })
  })

  test("falls back to the reader pair without the send-only one", () => {
    expect(findSenderKeyPair(READER_KEYS, "transactional")).toEqual({
      accessKeyId: "reader-id",
      secretAccessKey: "reader-secret",
    })
  })

  test("leaves credentials to the AWS SDK without any pair", () => {
    expect(findSenderKeyPair({}, "transactional")).toBeUndefined()
  })
})

describe("findMissingSendKey", () => {
  test("accepts both halves of the send-only pair, or neither", () => {
    expect(findMissingSendKey({}, "transactional")).toBeUndefined()
    expect(findMissingSendKey(SEND_KEYS, "transactional")).toBeUndefined()
  })

  test("names the missing half", () => {
    expect(
      findMissingSendKey({ TRANSACTIONAL_SEND_AWS_ACCESS_KEY_ID: "sender-id" }, "transactional"),
    ).toBe("TRANSACTIONAL_SEND_AWS_SECRET_ACCESS_KEY")
    expect(
      findMissingSendKey(
        { TRANSACTIONAL_SEND_AWS_SECRET_ACCESS_KEY: "sender-secret" },
        "transactional",
      ),
    ).toBe("TRANSACTIONAL_SEND_AWS_ACCESS_KEY_ID")
  })
})

const MARKETING_KEYS = {
  MARKETING_SES_REGION: "eu-west-1",
  MARKETING_AWS_ACCESS_KEY_ID: "marketing-reader-id",
  MARKETING_AWS_SECRET_ACCESS_KEY: "marketing-reader-secret",
}

const QUEUE_URL = "https://sqs.eu-west-1.amazonaws.com/000000000000/events"

describe("the marketing key pairs", () => {
  test("read and send with the marketing pairs, never the transactional ones", () => {
    const values = { ...READER_KEYS, ...SEND_KEYS, ...MARKETING_KEYS }

    expect(findReaderKeyPair(values, "marketing")).toEqual({
      accessKeyId: "marketing-reader-id",
      secretAccessKey: "marketing-reader-secret",
    })
    expect(findSenderKeyPair(values, "marketing")).toEqual({
      accessKeyId: "marketing-reader-id",
      secretAccessKey: "marketing-reader-secret",
    })
    expect(
      findSenderKeyPair(
        {
          ...values,
          MARKETING_SEND_AWS_ACCESS_KEY_ID: "marketing-sender-id",
          MARKETING_SEND_AWS_SECRET_ACCESS_KEY: "marketing-sender-secret",
        },
        "marketing",
      ),
    ).toEqual({ accessKeyId: "marketing-sender-id", secretAccessKey: "marketing-sender-secret" })
  })

  test("leave the marketing stream without a pair when only transactional keys are set", () => {
    expect(findSenderKeyPair({ ...READER_KEYS, ...SEND_KEYS }, "marketing")).toBeUndefined()
    expect(findMissingSendKey({ MARKETING_SEND_AWS_ACCESS_KEY_ID: "id" }, "marketing")).toBe(
      "MARKETING_SEND_AWS_SECRET_ACCESS_KEY",
    )
  })
})

describe("getMarketingIssues", () => {
  test("accepts a stream that is off, and one that is on with its reader pair", () => {
    expect(getMarketingIssues({})).toEqual([])
    expect(getMarketingIssues({ ...MARKETING_KEYS, NODE_ENV: "development" })).toEqual([])
    expect(getMarketingIssues({ ...MARKETING_KEYS, MARKETING_SQS_QUEUE_URL: QUEUE_URL })).toEqual(
      [],
    )
  })

  test("needs the reader pair once the region is set", () => {
    const issues = getMarketingIssues({ MARKETING_SES_REGION: "eu-west-1", NODE_ENV: "test" })
    expect(issues.map(issue => issue.name)).toEqual(["MARKETING_AWS_ACCESS_KEY_ID"])
  })

  test("leaves a half reader pair to the check every pair gets", () => {
    expect(
      getMarketingIssues({
        ...MARKETING_KEYS,
        MARKETING_AWS_SECRET_ACCESS_KEY: undefined,
        NODE_ENV: "test",
      }),
    ).toEqual([])
    expect(findMissingReaderKey({ MARKETING_AWS_ACCESS_KEY_ID: "id" }, "marketing")).toBe(
      "MARKETING_AWS_SECRET_ACCESS_KEY",
    )
    expect(
      findMissingReaderKey({ TRANSACTIONAL_AWS_SECRET_ACCESS_KEY: "secret" }, "transactional"),
    ).toBe("TRANSACTIONAL_AWS_ACCESS_KEY_ID")
  })

  test("needs the event queue once the stream is on in a deployed stage", () => {
    const issues = getMarketingIssues({ ...MARKETING_KEYS, NODE_ENV: "production" })
    expect(issues.map(issue => issue.name)).toEqual(["MARKETING_SQS_QUEUE_URL"])
    expect(getMarketingIssues({ ...MARKETING_KEYS, NODE_ENV: "development" })).toEqual([])
  })

  test("needs the region for the queue", () => {
    const issues = getMarketingIssues({ MARKETING_SQS_QUEUE_URL: QUEUE_URL })
    expect(issues.map(issue => issue.name)).toEqual(["MARKETING_SES_REGION"])
  })

  test("refuses the transactional stream's queue or keys", () => {
    const issues = getMarketingIssues({
      ...READER_KEYS,
      ...SEND_KEYS,
      MARKETING_SES_REGION: "eu-west-1",
      MARKETING_AWS_ACCESS_KEY_ID: "reader-id",
      MARKETING_AWS_SECRET_ACCESS_KEY: "reader-secret",
      MARKETING_SEND_AWS_ACCESS_KEY_ID: "sender-id",
      MARKETING_SEND_AWS_SECRET_ACCESS_KEY: "sender-secret",
      TRANSACTIONAL_SQS_QUEUE_URL: QUEUE_URL,
      MARKETING_SQS_QUEUE_URL: QUEUE_URL,
    })
    expect(issues.map(issue => issue.name)).toEqual([
      "MARKETING_SQS_QUEUE_URL",
      "MARKETING_AWS_ACCESS_KEY_ID",
      "MARKETING_SEND_AWS_ACCESS_KEY_ID",
    ])
  })
})

describe("getMissingAlertSettings", () => {
  test("asks nothing of a channel that is off", () => {
    expect(getMissingAlertSettings({})).toEqual([])
    expect(getMissingAlertSettings({ ALERTS_SLACK_ENABLED: false })).toEqual([])
  })

  test("names what an enabled channel lacks", () => {
    expect(getMissingAlertSettings({ ALERTS_SLACK_ENABLED: true })).toEqual([
      "ALERTS_SLACK_WEBHOOK_URL",
    ])
    expect(
      getMissingAlertSettings({ ALERTS_TELEGRAM_ENABLED: true, ALERTS_TELEGRAM_CHAT_ID: "42" }),
    ).toEqual(["ALERTS_TELEGRAM_BOT_TOKEN"])
  })

  test("accepts an enabled channel with its settings", () => {
    expect(
      getMissingAlertSettings({
        ALERTS_SLACK_ENABLED: true,
        ALERTS_SLACK_WEBHOOK_URL: "https://hooks.slack.test/services/1",
        ALERTS_TELEGRAM_ENABLED: true,
        ALERTS_TELEGRAM_BOT_TOKEN: "token",
        ALERTS_TELEGRAM_CHAT_ID: "42",
      }),
    ).toEqual([])
  })
})

describe("the env", () => {
  /** Loads `env.ts` in a fresh process with only the given variables, and its exit code. */
  function loadEnv(variables: Record<string, string>) {
    const { exitCode } = Bun.spawnSync(["bun", "-e", `await import("${import.meta.dir}/env.ts")`], {
      env: {
        PATH: Bun.env.PATH ?? "",
        DATABASE_URL: "postgresql://localhost/chute",
        BETTER_AUTH_SECRET: "x".repeat(32),
        ...variables,
      },
      stdout: "ignore",
      stderr: "ignore",
    })

    return exitCode
  }

  test("refuses to load in production without an SES region", () => {
    expect(loadEnv({ NODE_ENV: "production" })).not.toBe(0)
    expect(loadEnv({ NODE_ENV: "production", TRANSACTIONAL_SES_REGION: "eu-central-1" })).toBe(0)
    expect(loadEnv({ NODE_ENV: "development" })).toBe(0)
  })

  test("refuses to load with an alert channel on and its settings missing", () => {
    expect(loadEnv({ NODE_ENV: "development", ALERTS_SLACK_ENABLED: "true" })).not.toBe(0)
    expect(loadEnv({ NODE_ENV: "development", ALERTS_SLACK_ENABLED: "false" })).toBe(0)
  })

  test("refuses to load with half of the send-only key pair", () => {
    expect(
      loadEnv({ NODE_ENV: "development", TRANSACTIONAL_SEND_AWS_ACCESS_KEY_ID: "sender-id" }),
    ).not.toBe(0)
    expect(loadEnv({ NODE_ENV: "development", ...SEND_KEYS })).toBe(0)
  })

  test("refuses to load with the marketing stream on and its reader pair missing", () => {
    expect(loadEnv({ NODE_ENV: "development", MARKETING_SES_REGION: "eu-west-1" })).not.toBe(0)
    expect(loadEnv({ NODE_ENV: "development", ...MARKETING_KEYS })).toBe(0)
    expect(
      loadEnv({
        NODE_ENV: "production",
        TRANSACTIONAL_SES_REGION: "eu-central-1",
        MARKETING_SQS_QUEUE_URL: QUEUE_URL,
      }),
    ).not.toBe(0)
  })

  test("refuses to load with half of the transactional reader pair", () => {
    expect(
      loadEnv({ NODE_ENV: "development", TRANSACTIONAL_AWS_ACCESS_KEY_ID: "reader-id" }),
    ).not.toBe(0)
    expect(loadEnv({ NODE_ENV: "development", ...READER_KEYS })).toBe(0)
  })

  test("refuses to load with a blank send-only key", () => {
    expect(
      loadEnv({
        NODE_ENV: "development",
        TRANSACTIONAL_SEND_AWS_ACCESS_KEY_ID: "",
        TRANSACTIONAL_SEND_AWS_SECRET_ACCESS_KEY: "sender-secret",
      }),
    ).not.toBe(0)
    expect(
      loadEnv({
        NODE_ENV: "development",
        TRANSACTIONAL_SEND_AWS_ACCESS_KEY_ID: "",
        TRANSACTIONAL_SEND_AWS_SECRET_ACCESS_KEY: "",
      }),
    ).not.toBe(0)
  })
})
