import { cn } from "@underpin/ui/variants"

interface EmailFrameProps {
  /** The frame's accessible name. */
  title: string
  html: string
  /** The frame's height. */
  className?: string
}

/**
 * An email's HTML in a sandboxed frame with no scripts, forms or same-origin access, so a body
 * cannot reach the app or its session.
 */
export function EmailFrame({ title, html, className }: EmailFrameProps) {
  return (
    <iframe
      title={title}
      sandbox=""
      srcDoc={html}
      className={cn("w-full rounded-md border bg-white", className)}
    />
  )
}
