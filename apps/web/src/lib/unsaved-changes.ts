import { createContext, useContext, useEffect } from "react"

// The signed-in layout owns navigation and sign-out. Only the active editor can block them.
export const UnsavedChangesContext = createContext<((hasChanges: boolean) => void) | null>(null)

export function useUnsavedChanges(hasChanges: boolean) {
  const setHasChanges = useContext(UnsavedChangesContext)

  useEffect(() => {
    if (!hasChanges || !setHasChanges) return
    setHasChanges(true)
    return () => setHasChanges(false)
  }, [hasChanges, setHasChanges])
}
