import { Link, Text } from "@react-email/components"
import type { CSSProperties } from "react"

interface LayoutFooterLinksProps {
  webVersionUrl?: string
  unsubscribeUrl?: string
  textStyle: CSSProperties
  linkStyle: CSSProperties
}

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
