import { describe, expect, test } from "bun:test"
import { getAccentColors, getContrastRatio, PAGE_COLORS } from "./colors"

const TEXT_RATIO = 4.5

const RING_RATIO = 3

describe("getContrastRatio", () => {
  test("measures black on white as 21 and a color on itself as 1", () => {
    expect(getContrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5)
    expect(getContrastRatio("#0f766e", "#0f766e")).toBe(1)
  })

  test("reads three-digit colors and is symmetric", () => {
    expect(getContrastRatio("#fff", "#000")).toBeCloseTo(21, 5)
    expect(getContrastRatio("#0f766e", "#1f2937")).toBe(getContrastRatio("#1f2937", "#0f766e"))
  })
})

describe("getAccentColors", () => {
  test("puts dark text on a light accent and white text on a dark one", () => {
    expect(getAccentColors("#fbbf24").onAccent).toBe(PAGE_COLORS.ink)
    expect(getAccentColors("#0f766e").onAccent).toBe("#ffffff")
  })

  test("falls back to the page's text color where the accent is too faint", () => {
    // The default teal reads on white but not on the dark surface.
    const teal = getAccentColors("#0f766e")
    expect(teal.light.text).toBe("#0f766e")
    expect(teal.dark.text).toBe(PAGE_COLORS.dark.text)

    // Amber reads on the dark surface but not on white.
    const amber = getAccentColors("#fbbf24")
    expect(amber.light.text).toBe(PAGE_COLORS.light.text)
    expect(amber.dark.text).toBe("#fbbf24")
  })

  test("meets 4.5:1 for text and 3:1 for focus rings in both modes, for any accent", () => {
    for (const accent of [
      "#0f766e",
      "#fbbf24",
      "#ffffff",
      "#000000",
      "#2563eb",
      "#f43f5e",
      "#777",
    ]) {
      const colors = getAccentColors(accent)

      expect(getContrastRatio(colors.onAccent, accent)).toBeGreaterThanOrEqual(TEXT_RATIO)
      for (const mode of ["light", "dark"] as const) {
        const surface = PAGE_COLORS[mode].surface
        expect(getContrastRatio(colors[mode].text, surface)).toBeGreaterThanOrEqual(TEXT_RATIO)
        expect(getContrastRatio(colors[mode].ring, surface)).toBeGreaterThanOrEqual(RING_RATIO)
      }
    }
  })
})
