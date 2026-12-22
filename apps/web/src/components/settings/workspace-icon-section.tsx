import { Avatar } from "@underpin/ui/avatar"
import { Button } from "@underpin/ui/button"
import { FormCard } from "@underpin/ui/form-section"
import { type ChangeEvent, useRef, useTransition } from "react"
import { toast } from "sonner"
import { toastError } from "~/lib/toast"
import { findWorkspaceIconUrl, getScaledWorkspaceIcon } from "~/lib/workspace-icons"
import { type Workspace, useUpdateWorkspace } from "~/lib/workspaces"

interface WorkspaceIconSectionProps {
  workspace: Workspace
}

export function WorkspaceIconSection({ workspace }: WorkspaceIconSectionProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const update = useUpdateWorkspace()
  const [isPending, startTransition] = useTransition()

  function saveIcon(file: File | null) {
    startTransition(async () => {
      try {
        const icon = file ? await getScaledWorkspaceIcon(file) : null
        await update.mutateAsync({ workspace: workspace.id, icon })
        toast.success(file ? "Icon saved" : "Icon removed")
      } catch (error) {
        toastError(error)
      }
    })
  }

  function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Clearing the input lets the same file be picked again after a failure.
    event.target.value = ""
    if (file) saveIcon(file)
  }

  return (
    <FormCard
      title="Workspace icon"
      description="The switcher uses the sender’s favicon when available. Upload a square image to choose your own."
    >
      <div className="flex items-center gap-4 py-4">
        <Avatar
          size="3xl"
          shape="square"
          inset
          name={workspace.name}
          src={findWorkspaceIconUrl(workspace)}
        />
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleFile}
          />
          <Button
            variant="secondary"
            disabled={isPending}
            onClick={() => inputRef.current?.click()}
          >
            {workspace.hasCustomIcon ? "Replace icon…" : "Upload icon…"}
          </Button>
          {workspace.hasCustomIcon && (
            <Button variant="ghost" disabled={isPending} onClick={() => saveIcon(null)}>
              Remove
            </Button>
          )}
        </div>
      </div>
    </FormCard>
  )
}
