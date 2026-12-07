import { useQuery } from "@tanstack/react-query"
import { Card, CardHeader, CardPanel } from "@underpin/ui/card"
import { SegmentedControl, SegmentedControlItem } from "@underpin/ui/segmented-control"
import { useState } from "react"
import { orpc } from "~/lib/api"
import { sortErrors } from "~/lib/form-errors"
import { useDebouncedValue } from "~/lib/use-debounced-value"

interface PreviewContent {
  subject: string
  preheader: string
  body: string
}

interface BroadcastPreviewProps {
  /** The workspace's id, whose layout renders the content. */
  workspace: string
  content: PreviewContent
}

type PreviewFormat = "html" | "text"

// Long enough that typing renders once a pause, short enough to feel live.
const RENDER_DELAY_MS = 400

/** Why the preview did not render: the first input issue the server named, or its message. */
function formatRenderError(error: unknown) {
  const { message, fields } = sortErrors(error, ["subject", "preheader", "body"])
  return Object.values(fields)[0] ?? message
}

/**
 * The content as the workspace's layout renders it, refreshed a moment after typing stops. The
 * HTML renders in a sandboxed frame with no scripts, forms or same-origin access, so a body
 * cannot reach the app or its session.
 */
export function BroadcastPreview({ workspace, content }: BroadcastPreviewProps) {
  const [format, setFormat] = useState<PreviewFormat>("html")
  const settled = useDebouncedValue(content, RENDER_DELAY_MS)
  const subject = settled.subject.trim()
  const canRender = subject !== "" && settled.body.trim() !== ""

  const preview = useQuery({
    ...orpc.broadcasts.render.queryOptions({
      input: {
        workspace,
        subject,
        // An empty field means the broadcast has no preheader.
        // oxlint-disable-next-line typescript/prefer-nullish-coalescing
        preheader: settled.preheader.trim() || null,
        body: settled.body,
      },
    }),
    enabled: canRender,
    placeholderData: previous => previous,
    retry: false,
  })

  return (
    <Card>
      <CardHeader
        size="panel"
        title="Preview"
        className="px-5 pt-4"
        actions={
          <SegmentedControl<PreviewFormat>
            size="sm"
            aria-label="Preview format"
            value={format}
            onValueChange={setFormat}
          >
            <SegmentedControlItem value="html">HTML</SegmentedControlItem>
            <SegmentedControlItem value="text">Text</SegmentedControlItem>
          </SegmentedControl>
        }
      />
      <CardPanel className="border-t-0">
        {!canRender && (
          <p className="text-ink-muted text-sm">Write a subject and a body to see them here.</p>
        )}
        {canRender && preview.isError && (
          <p className="text-ink-muted text-sm">
            The preview could not render: {formatRenderError(preview.error)}
          </p>
        )}
        {canRender && !preview.isError && preview.data && format === "html" && (
          <iframe
            title="Broadcast preview"
            sandbox=""
            srcDoc={preview.data.html}
            className="h-[36rem] w-full rounded-md border bg-white"
          />
        )}
        {canRender && !preview.isError && preview.data && format === "text" && (
          <pre className="max-h-[36rem] overflow-auto whitespace-pre-wrap break-words text-sm">
            {preview.data.text}
          </pre>
        )}
      </CardPanel>
    </Card>
  )
}
