import { Button, Heading, render, Text } from "@react-email/components"
import { joinAsSentence } from "@underpin/utils"
import { DEFAULT_ACCENT_COLOR, DefaultLayout, type LayoutBranding } from "./default-layout"

/** The email that asks a person to confirm a subscription, the second step of double opt-in. */

interface ConfirmSubscriptionEmailProps {
  branding: LayoutBranding
  /** The confirmation link. It opens a page whose button confirms the subscription. */
  confirmUrl: string
  /** The names of the topics the person asked for, in the order they were asked. */
  topicNames: string[]
  /** How many days the link works. */
  expiresInDays: number
}

const TEXT_STYLE = { color: "#27272a", fontSize: "15px", lineHeight: "24px", margin: "0 0 16px" }

function getRequestSentence(name: string, topicNames: string[]) {
  const topics = topicNames.length > 0 ? ` (${joinAsSentence(topicNames)})` : ""
  return `Someone, probably you, asked to get email from ${name}${topics}. To confirm it's you, open the confirmation page below and press Confirm subscription there.`
}

function getIgnoreSentence(expiresInDays: number) {
  return `The link works for ${expiresInDays} days. If you didn't ask for this, ignore this email and you won't get anything else from us.`
}

/** The subject line of the confirmation email. */
function getConfirmSubscriptionSubject(branding: LayoutBranding) {
  return `Confirm your subscription to ${branding.name}`
}

function ConfirmSubscriptionEmail({
  branding,
  confirmUrl,
  topicNames,
  expiresInDays,
}: ConfirmSubscriptionEmailProps) {
  const textStyle = { ...TEXT_STYLE, color: branding.textColor ?? TEXT_STYLE.color }

  return (
    <DefaultLayout preview="Confirm your subscription on the next page." branding={branding}>
      <Heading
        as="h1"
        style={{ color: branding.headingColor, fontSize: "22px", margin: "0 0 16px" }}
      >
        Confirm your subscription
      </Heading>
      <Text style={textStyle}>{getRequestSentence(branding.name, topicNames)}</Text>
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
        Open confirmation page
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
  const { branding, confirmUrl, topicNames, expiresInDays } = props
  const html = await render(<ConfirmSubscriptionEmail {...props} />)
  const text = [
    getRequestSentence(branding.name, topicNames),
    `Open the confirmation page: ${confirmUrl}`,
    getIgnoreSentence(expiresInDays),
    [branding.name, branding.footerAddress].filter(Boolean).join("\n"),
  ].join("\n\n")

  return { subject: getConfirmSubscriptionSubject(branding), html, text }
}
