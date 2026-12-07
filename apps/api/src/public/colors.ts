/**
 * The colors of the public pages, and how a workspace's accent color fits them. An accent is any
 * hex color a person picked, so each use is checked against the surface it sits on with the WCAG
 * contrast ratio: 4.5:1 for text and 3:1 for a focus ring. Where the accent falls short, the
 * page's own text color takes its place.
 */

/** The colors an accent is drawn on and falls back to, per color scheme. */
export const PAGE_COLORS = {
  light: {
    text: "#1f2937",
    muted: "#6b7280",
    surface: "#ffffff",
    page: "#f3f4f6",
    border: "#e5e7eb",
  },
  dark: {
    text: "#f3f4f6",
    muted: "#9ca3af",
    surface: "#1f2937",
    page: "#111827",
    border: "#374151",
  },
  /** Dark text for a light accent's button. */
  ink: "#111827",
} as const

const WHITE = "#ffffff"

const BLACK = "#000000"

const TEXT_RATIO = 4.5

const RING_RATIO = 3

/** One color scheme's accent for text and for focus rings. */
interface SchemeAccent {
  text: string
  ring: string
}

/** How the accent is used on the pages. */
interface AccentColors {
  /** The text on a button filled with the accent. */
  onAccent: string
  light: SchemeAccent
  dark: SchemeAccent
}

/** The red, green and blue channels of a `#rgb` or `#rrggbb` color, from 0 to 255. */
function parseHexColor(color: string) {
  const digits = color.replace(/^#/, "")
  const hex =
    digits.length === 3 ? Array.from(digits, digit => `${digit}${digit}`).join("") : digits

  return [0, 2, 4].map(index => Number.parseInt(hex.slice(index, index + 2), 16))
}

/** The relative luminance of a color, as WCAG 2 defines it. */
function getLuminance(color: string) {
  const [red = 0, green = 0, blue = 0] = parseHexColor(color).map(channel => {
    const value = channel / 255
    return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

/** The WCAG 2 contrast ratio of two hex colors, from 1 to 21. */
export function getContrastRatio(first: string, second: string) {
  const luminances = [getLuminance(first), getLuminance(second)]
  return (Math.max(...luminances) + 0.05) / (Math.min(...luminances) + 0.05)
}

function getSchemeAccent(
  accent: string,
  scheme: (typeof PAGE_COLORS)["light" | "dark"],
): SchemeAccent {
  const ratio = getContrastRatio(accent, scheme.surface)

  return {
    text: ratio >= TEXT_RATIO ? accent : scheme.text,
    ring: ratio >= RING_RATIO ? accent : scheme.text,
  }
}

/**
 * The text on a button filled with the accent: white or the page's ink, whichever reads better.
 * A mid-grey accent reaches 4.5:1 with neither, and black then takes the place of the ink:
 * either white or black always reaches it.
 */
function getOnAccent(accent: string) {
  const onWhite = getContrastRatio(accent, WHITE)
  const onInk = getContrastRatio(accent, PAGE_COLORS.ink)
  if (onWhite >= onInk) return onWhite >= TEXT_RATIO ? WHITE : BLACK

  return onInk >= TEXT_RATIO ? PAGE_COLORS.ink : BLACK
}

/** The colors the pages draw an accent with, each one readable where it is used. */
export function getAccentColors(accent: string): AccentColors {
  return {
    onAccent: getOnAccent(accent),
    light: getSchemeAccent(accent, PAGE_COLORS.light),
    dark: getSchemeAccent(accent, PAGE_COLORS.dark),
  }
}
