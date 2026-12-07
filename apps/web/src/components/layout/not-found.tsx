import { Link } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { NotFound as NotFoundCard } from "@underpin/ui/not-found"
import { FileIcon } from "~/lib/icons"

/** The page for a URL no route or workspace answers. */
export function NotFound() {
  return (
    <NotFoundCard
      icon={<FileIcon />}
      action={<Button render={<Link to="/" />}>Go to your workspaces</Button>}
    />
  )
}
