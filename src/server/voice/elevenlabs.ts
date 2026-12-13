import {
  PCM_CONTENT_TYPE,
  type SpeakInput,
  type SpokenAudio,
  type VoiceOutput,
  type VoiceProvider,
  VoiceSynthesisError,
  VoiceUnavailableError,
} from "./provider.ts";

/** ElevenLabs text-to-speech over plain HTTP (keys stay on the server). */
export const ELEVENLABS_API = "https://api.elevenlabs.io";

const FORMATS: Record<VoiceOutput, { format: string; contentType: string }> = {
  pcm16k: { format: "pcm_16000", contentType: PCM_CONTENT_TYPE },
  playback: { format: "mp3_44100_128", contentType: "audio/mpeg" },
  stream: { format: "mp3_44100_128", contentType: "audio/mpeg" },
};

/** Only these models accept an enforced `language_code`. */
const LANGUAGE_ENFORCING = new Set(["eleven_flash_v2_5", "eleven_turbo_v2_5"]);

function elevenLabsKey(): string | null {
  return process.env.ELEVENLABS_API_KEY || null;
}

function ttsModel(): string {
  return process.env.ELEVENLABS_MODEL || "eleven_v4";
}

export const elevenLabs: VoiceProvider = {
  id: "elevenlabs",
  inlineCues: false,
  configured: () => elevenLabsKey() !== null,
  /** A premade voice no persona uses (Daniel, a steady broadcaster). */
  hostVoiceId: () => process.env.ELEVENLABS_HOST_VOICE || "onwK4e9ZLuTAKqWW03F9",
  speak,
};

/** Streams synthesized speech. */
async function speak({ text, voiceId, output, language, signal }: SpeakInput): Promise<SpokenAudio> {
  const key = elevenLabsKey();
  if (!key) throw new Error("ELEVENLABS_API_KEY is not set");
  const model = ttsModel();
  const { format, contentType } = FORMATS[output];

  const url = new URL(`/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream`, ELEVENLABS_API);
  url.searchParams.set("output_format", format);

  let response: Response;
  try {
    response = await fetch(url, {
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
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new VoiceUnavailableError("offline", "ElevenLabs is unreachable", { cause: error });
  }

  if (!response.ok || !response.body) {
    const body = await response.text().catch(() => "");
    if (body.includes("quota_exceeded")) {
      throw new VoiceUnavailableError("quota", "ElevenLabs credits ran out");
    }
    throw new VoiceSynthesisError("elevenlabs", response.status, body);
  }
  return { body: response.body, contentType };
}
