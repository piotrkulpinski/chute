import { Link, Text } from "@react-email/components"
import type { CSSProperties } from "react"

interface LayoutFooterLinksProps {
  /** The broadcast's web version, linked when given. */
  webVersionUrl?: string
  /** The reader's unsubscribe link, linked when given. */
  unsubscribeUrl?: string
  textStyle: CSSProperties
  linkStyle: CSSProperties
}

/** The footer's links every layout shows: the web version, then the unsubscribe link. */
export function LayoutFooterLinks({
  webVersionUrl,
  unsubscribeUrl,
  textStyle,
  linkStyle,
}: LayoutFooterLinksProps) {
  return (
    <>
      {webVersionUrl && (
        <Text style={textStyle}>
          <Link href={webVersionUrl} style={linkStyle}>
            View in your browser
          </Link>
        </Text>
      )}
      {unsubscribeUrl && (
        <Text style={textStyle}>
          <Link href={unsubscribeUrl} style={linkStyle}>
            Unsubscribe
          </Link>
        </Text>
      )}
    </>
  )
}
