/** Delivery cues the voice engine acts on, e.g. `[laughing]`, `[whisper]`, `[pause]`. */
const CUE = /\s*\[[^[\]\n]{1,40}\]\s*/g;

/** The speech as a reader should see it: cues removed, spacing and punctuation tidied. */
export function withoutVoiceCues(text: string): string {
  return text
    .replace(CUE, " ")
    .replace(/\s+([,.!?;:…])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}
