import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { EmailFrame } from "~/components/email-frame"
import type { MessageDetail } from "~/lib/messages"

interface MessageBodyProps {
  message: Pick<MessageDetail, "html" | "text">
}

export function MessageBody({ message }: MessageBodyProps) {
  return (
    <Card>
      <CardHeader size="panel" title="Content" />
      <CardPanel>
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
