/**
 * ElevenLabs text-to-speech over plain HTTP (keys stay on the server).
 * `pcm_16000` is what Simli expects for lip-sync; `mp3_44100_128` is for plain playback.
 */
export type AudioFormat = "pcm_16000" | "mp3_44100_128";

export const ELEVENLABS_API = "https://api.elevenlabs.io";

export function elevenLabsKey(): string | null {
  return process.env.ELEVENLABS_API_KEY || null;
}

export function ttsModel(): string {
  return process.env.ELEVENLABS_MODEL || "eleven_v4";
}

/** The host's voice: a premade voice no persona uses (Daniel, a steady broadcaster). */
export function hostVoiceId(): string {
  return process.env.ELEVENLABS_HOST_VOICE || "onwK4e9ZLuTAKqWW03F9";
}

/** Only these models accept an enforced `language_code`. */
const LANGUAGE_ENFORCING = new Set(["eleven_flash_v2_5", "eleven_turbo_v2_5"]);

export interface SpeakInput {
  text: string;
  voiceId: string;
  format?: AudioFormat;
  /** ISO 639-1, e.g. "uk". */
  language?: string;
  model?: string;
  signal?: AbortSignal;
}

export class ElevenLabsError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`ElevenLabs ${status}: ${body.slice(0, 300)}`);
  }

  /** The account ran out of credits. */
  get quotaExceeded(): boolean {
    return this.body.includes("quota_exceeded");
  }
}

/** Streams synthesized speech. The response body is the audio stream. */
export async function speak({
  text,
  voiceId,
  format = "pcm_16000",
  language = "uk",
  model = ttsModel(),
  signal,
}: SpeakInput): Promise<Response> {
  const key = elevenLabsKey();
  if (!key) throw new Error("ELEVENLABS_API_KEY is not set");

  const url = new URL(`/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream`, ELEVENLABS_API);
  url.searchParams.set("output_format", format);

  const response = await fetch(url, {
    method: "POST",
    headers: { "xi-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      model_id: model,
      ...(LANGUAGE_ENFORCING.has(model) ? { language_code: language } : {}),
      // Numbers and abbreviations are read out as words.
      apply_text_normalization: "on",
      voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.25, use_speaker_boost: true },
    }),
    signal,
  });

  if (!response.ok || !response.body) {
    throw new ElevenLabsError(response.status, await response.text().catch(() => ""));
  }
  return response;
}
