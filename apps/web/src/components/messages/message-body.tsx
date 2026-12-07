import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import type { MessageDetail } from "~/lib/messages"

interface MessageBodyProps {
  message: Pick<MessageDetail, "html" | "text">
}

/**
 * The email as it was sent. The HTML renders in a sandboxed frame with no scripts, forms or
 * same-origin access, so a body cannot reach the app or its session.
 */
export function MessageBody({ message }: MessageBodyProps) {
  return (
    <Card>
      <CardHeader size="panel" title="Content" className="px-5 pt-4" />
      <CardPanel className="border-t-0">
        {message.html !== null ? (
          <iframe
            title="Email content"
            sandbox=""
            srcDoc={message.html}
            className="h-96 w-full rounded-md border bg-white"
          />
        ) : (
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-sm">
            {message.text ?? ""}
          </pre>
        )}
      </CardPanel>
    </Card>
  )
}
