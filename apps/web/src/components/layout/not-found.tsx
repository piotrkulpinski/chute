import { Link } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { FileIcon } from "@underpin/ui/icons"
import { NotFound as NotFoundCard } from "@underpin/ui/not-found"

export function NotFound() {
  return (
    <NotFoundCard
      icon={<FileIcon />}
      action={<Button render={<Link to="/" />}>Go to your workspaces</Button>}
    />
  )
}
