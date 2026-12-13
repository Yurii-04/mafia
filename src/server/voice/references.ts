import { readFile } from "node:fs/promises";
import path from "node:path";

/** A clip to clone a voice from, with its exact transcript when there is one. */
export interface VoiceReference {
  audio: Blob;
  name: string;
  /** What the clip says; cloning is closer with it. */
  text: string | null;
}

const AUDIO_TYPES: Record<string, string> = { wav: "audio/wav", mp3: "audio/mpeg" };

/** Where local engines find `<voice id>.wav|mp3` and `<voice id>.txt` (`VOICE_REFERENCE_DIR`). */
export function voiceReferenceDir(): string {
  return process.env.VOICE_REFERENCE_DIR || "voices";
}

/** The reference clip for a voice id, or null when there is none (the engine then picks a random voice). */
export async function referenceFor(voiceId: string): Promise<VoiceReference | null> {
  const dir = voiceReferenceDir();
  const text = (await readFile(path.join(dir, `${voiceId}.txt`), "utf8").catch(() => "")).trim();

  for (const [extension, type] of Object.entries(AUDIO_TYPES)) {
    const name = `${voiceId}.${extension}`;
    const bytes = await readFile(path.join(dir, name)).catch(() => null);
    if (bytes) return { audio: new Blob([bytes], { type }), name, text: text || null };
  }
  return null;
}
