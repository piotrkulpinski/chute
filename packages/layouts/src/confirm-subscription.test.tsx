import { describe, expect, test } from "bun:test"
import { renderConfirmSubscriptionEmail } from "./confirm-subscription"

const CONFIRM_URL = "https://news.example.com/confirm/abc.def"

describe("renderConfirmSubscriptionEmail", () => {
  test("links the confirmation in both bodies and names the workspace", async () => {
    const email = await renderConfirmSubscriptionEmail({
      branding: { name: "Example News", accentColor: "#0f766e", footerAddress: "1 Example St" },
      confirmUrl: CONFIRM_URL,
      expiresInDays: 7,
    })

    expect(email.subject).toBe("Confirm your subscription to Example News")
    expect(email.html).toContain(`href="${CONFIRM_URL}"`)
    expect(email.html).toContain("#0f766e")
    expect(email.html).toContain("You signed up for emails from Example News.")
    expect(email.text).toContain(`Confirm your subscription: ${CONFIRM_URL}`)
    expect(email.text).toContain("7 days")
    expect(email.text).toEndWith("Example News\n1 Example St")
  })

  test("colors the button, text and heading from the branding", async () => {
    const email = await renderConfirmSubscriptionEmail({
      branding: {
        name: "Example News",
        accentColor: "#0f766e",
        buttonColor: "#111827",
        buttonTextColor: "#f9fafb",
        textColor: "#1c1917",
        headingColor: "#0c0a09",
      },
      confirmUrl: CONFIRM_URL,
      expiresInDays: 7,
    })

    expect(email.html).toContain("background-color:#111827")
    expect(email.html).toContain("color:#f9fafb")
    expect(email.html).toContain("color:#1c1917")
    expect(email.html).toContain("color:#0c0a09")
    expect(email.html).not.toContain("background-color:#0f766e")
  })
})
