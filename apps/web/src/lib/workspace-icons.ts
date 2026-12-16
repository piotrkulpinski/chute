import { findWorkspaceIconVersion, WORKSPACE_ICON_MAX_BYTES } from "@chute/core/workspaces"
import { toBase64 } from "@underpin/utils"
import type { Workspace } from "~/lib/workspaces"

const ICON_SIZE = 128

export function findWorkspaceIconUrl(workspace: Workspace) {
  const version = findWorkspaceIconVersion(workspace)
  if (version) return `/api/workspaces/${workspace.id}/icon?v=${encodeURIComponent(version)}`

  return
}

function loadImage(file: Blob) {
  const url = URL.createObjectURL(file)
  const image = new Image()

  return new Promise<HTMLImageElement>((resolve, reject) => {
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error("That file is not an image this browser can read."))
    image.src = url
  }).finally(() => URL.revokeObjectURL(url))
}

function encodeCanvas(canvas: HTMLCanvasElement, type: string) {
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.9))
}

/**
 * Crops an image to its centre square and scales it to the stored size, so any image the browser
 * can read uploads as a small raster. An SVG comes out as plain pixels, with no script left in it.
 */
export async function getScaledWorkspaceIcon(file: Blob) {
  const image = await loadImage(file)
  const side = Math.min(image.naturalWidth, image.naturalHeight)

  if (!side) {
    throw new Error("That image has no size.")
  }

  const canvas = document.createElement("canvas")
  canvas.width = ICON_SIZE
  canvas.height = ICON_SIZE
  const context = canvas.getContext("2d")

  if (!context) {
    throw new Error("This browser cannot scale images.")
  }

  context.imageSmoothingQuality = "high"
  context.drawImage(
    image,
    (image.naturalWidth - side) / 2,
    (image.naturalHeight - side) / 2,
    side,
    side,
    0,
    0,
    ICON_SIZE,
    ICON_SIZE,
  )

  // Safari cannot encode WebP and hands back a PNG. A noisy photo as a PNG can pass the size limit,
  // so that case goes out as a JPEG instead, which loses only the transparency.
  let blob = await encodeCanvas(canvas, "image/webp")

  if (blob && blob.size > WORKSPACE_ICON_MAX_BYTES) {
    blob = await encodeCanvas(canvas, "image/jpeg")
  }

  if (!blob || blob.size > WORKSPACE_ICON_MAX_BYTES) {
    throw new Error("This browser could not scale that image.")
  }

  return await toBase64(blob)
}
