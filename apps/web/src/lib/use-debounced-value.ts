import { useEffect, useState } from "react"

/**
 * A value that follows another after it has held still for `delay` milliseconds. A generic hook
 * that belongs in `@underpin/utils`.
 */
export function useDebouncedValue<T>(value: T, delay: number) {
  const [debounced, setDebounced] = useState(value)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])

  return debounced
}
