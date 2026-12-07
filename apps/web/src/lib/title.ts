import { PRODUCT_NAME } from "@chute/core/product"
import { useEffect } from "react"

/**
 * Names the browser tab after the page on screen, followed by the product. Unmounting restores
 * the product's name, so a page that sets none never inherits the last one's.
 */
export function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return
    document.title = `${title} · ${PRODUCT_NAME}`
    return () => {
      document.title = PRODUCT_NAME
    }
  }, [title])
}
