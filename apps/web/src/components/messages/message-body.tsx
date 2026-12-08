import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { EmailFrame } from "~/components/email-frame"
import type { MessageDetail } from "~/lib/messages"

interface MessageBodyProps {
  message: Pick<MessageDetail, "html" | "text">
}

/** The email as it was sent: its HTML, or its text when it has none. */
export function MessageBody({ message }: MessageBodyProps) {
  return (
    <Card>
      <CardHeader size="panel" title="Content" className="px-5 pt-4" />
      <CardPanel className="border-t-0">
        {message.html !== null ? (
          <EmailFrame title="Email content" html={message.html} className="h-96" />
        ) : (
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-sm">
            {message.text ?? ""}
          </pre>
        )}
      </CardPanel>
    </Card>
  )
}
