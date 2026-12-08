import type { Tone } from "@underpin/ui/tone"

/** A state as a badge or a timeline shows it: its words and the tone that colours them. */
export interface ToneLabel {
  label: string
  tone: Tone
}
