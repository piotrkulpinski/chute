import type { NamedWorkspaceBranding } from "@chute/core/workspaces"
import { Button, Heading, render, Text } from "@react-email/components"
import { DEFAULT_ACCENT_COLOR, DefaultLayout } from "./default-layout"

/** The email that asks a person to confirm a subscription, the second step of double opt-in. */

interface ConfirmSubscriptionEmailProps {
  branding: NamedWorkspaceBranding
  /** The confirmation link. It opens a page whose button confirms the subscription. */
  confirmUrl: string
  expiresInDays: number
}

const TEXT_STYLE = { color: "#27272a", fontSize: "15px", lineHeight: "24px", margin: "0 0 16px" }

function getRequestSentence(name: string) {
  return `You signed up for emails from ${name}. Confirm your subscription to start getting them.`
}

function getIgnoreSentence(expiresInDays: number) {
  return `This link expires in ${expiresInDays} days. If you didn't sign up, ignore this email and you won't be subscribed.`
}

function ConfirmSubscriptionEmail({
  branding,
  confirmUrl,
  expiresInDays,
}: ConfirmSubscriptionEmailProps) {
  const textStyle = { ...TEXT_STYLE, color: branding.textColor ?? TEXT_STYLE.color }

  return (
    <DefaultLayout
      preview={`Confirm to start getting emails from ${branding.name}.`}
      branding={branding}
    >
      <Heading
        as="h1"
        style={{ color: branding.headingColor, fontSize: "22px", margin: "0 0 16px" }}
      >
        Confirm your subscription
      </Heading>
      <Text style={textStyle}>{getRequestSentence(branding.name)}</Text>
      <Button
        href={confirmUrl}
        style={{
          backgroundColor: branding.buttonColor ?? branding.accentColor ?? DEFAULT_ACCENT_COLOR,
          borderRadius: "6px",
          color: branding.buttonTextColor ?? "#ffffff",
          fontSize: "15px",
          fontWeight: "600",
          margin: "8px 0 24px",
          padding: "12px 20px",
        }}
      >
        Confirm subscription
      </Button>
      <Text style={{ ...TEXT_STYLE, color: "#71717a", fontSize: "13px" }}>
        {getIgnoreSentence(expiresInDays)}
      </Text>
    </DefaultLayout>
  )
}

/**
 * The confirmation email as an HTML and a plain-text body. The text body is written out rather
 * than derived from the HTML, so the link stands on its own line.
 */
export async function renderConfirmSubscriptionEmail(props: ConfirmSubscriptionEmailProps) {
  const { branding, confirmUrl, expiresInDays } = props
  const html = await render(<ConfirmSubscriptionEmail {...props} />)
  const text = [
    getRequestSentence(branding.name),
    `Confirm your subscription: ${confirmUrl}`,
    getIgnoreSentence(expiresInDays),
    [branding.name, branding.footerAddress].filter(Boolean).join("\n"),
  ].join("\n\n")

  return { subject: `Confirm your subscription to ${branding.name}`, html, text }
}
