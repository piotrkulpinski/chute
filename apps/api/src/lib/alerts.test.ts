import { describe, expect, spyOn, test } from "bun:test"
import { findRejection } from "@chute/database/test-workspace"
import {
  type AlertSender,
  createSlackSender,
  createTelegramSender,
  escapeSlackText,
  getAlertSenders,
  sendAlert,
} from "./alerts"

interface FakeRequest {
  url: string
  body: unknown
}

/** A `fetch` that records each request and answers with the given status. */
function createFakeFetch(status = 200) {
  const requests: FakeRequest[] = []

  async function fetch(url: string, init: RequestInit) {
    requests.push({ url, body: JSON.parse(typeof init.body === "string" ? init.body : "null") })
    return new Response("", { status })
  }

  return { requests, fetch }
}

describe("createSlackSender", () => {
  test("posts the text to the webhook, escaped", async () => {
    const fake = createFakeFetch()
    const sender = createSlackSender({
      webhookUrl: "https://hooks.slack.test/services/1",
      fetch: fake.fetch,
    })

    await sender.send("<!channel> & co: 3% > 2%")

    expect(fake.requests).toEqual([
      {
        url: "https://hooks.slack.test/services/1",
        body: { text: "&lt;!channel&gt; &amp; co: 3% &gt; 2%" },
      },
    ])
  })

  test("rejects when Slack refuses", async () => {
    const sender = createSlackSender({
      webhookUrl: "https://hooks.slack.test/services/1",
      fetch: createFakeFetch(404).fetch,
    })

    expect(await findRejection(sender.send("Hello"))).toBe("Slack answered 404")
  })
})

describe("escapeSlackText", () => {
  test("leaves plain text alone", () => {
    expect(escapeSlackText("Bounce rate 2.4%")).toBe("Bounce rate 2.4%")
  })
})

describe("createTelegramSender", () => {
  test("posts the text to the chat through the bot, as plain text", async () => {
    const fake = createFakeFetch()
    const sender = createTelegramSender({ botToken: "123:abc", chatId: "-42", fetch: fake.fetch })

    await sender.send("<b>not bold</b>")

    expect(fake.requests).toEqual([
      {
        url: "https://api.telegram.org/bot123:abc/sendMessage",
        body: { chat_id: "-42", text: "<b>not bold</b>" },
      },
    ])
  })
})

describe("getAlertSenders", () => {
  test("turns on no channel by default", () => {
    expect(getAlertSenders()).toEqual([])
  })
})

describe("sendAlert", () => {
  test("posts to every channel, even when one fails", async () => {
    const received: string[] = []
    const senders: AlertSender[] = [
      {
        name: "Broken",
        send: async () => {
          throw new Error("Down")
        },
      },
      { name: "Working", send: async text => void received.push(text) },
    ]
    const errors = spyOn(console, "error").mockImplementation(() => {})
    const warnings = spyOn(console, "warn").mockImplementation(() => {})

    try {
      expect(await sendAlert(senders, "Bounce rate 3%")).toBe(true)

      expect(received).toEqual(["Bounce rate 3%"])
      expect(errors).toHaveBeenCalledWith("The Broken alert failed: Down")
    } finally {
      errors.mockRestore()
      warnings.mockRestore()
    }
  })

  test("answers false when every channel failed", async () => {
    const errors = spyOn(console, "error").mockImplementation(() => {})
    const warnings = spyOn(console, "warn").mockImplementation(() => {})
    const broken: AlertSender = {
      name: "Broken",
      send: async () => {
        throw new Error("Down")
      },
    }

    try {
      expect(await sendAlert([broken], "Bounce rate 3%")).toBe(false)
    } finally {
      errors.mockRestore()
      warnings.mockRestore()
    }
  })

  test("answers true with no channel on, since the log is the only place the alert goes", async () => {
    const warnings = spyOn(console, "warn").mockImplementation(() => {})

    try {
      expect(await sendAlert([], "Bounce rate 3%")).toBe(true)
    } finally {
      warnings.mockRestore()
    }
  })
})
