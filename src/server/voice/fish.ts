import {
  PCM_CONTENT_TYPE,
  PCM_SAMPLE_RATE,
  type SpeakInput,
  type SpokenAudio,
  type VoiceProvider,
  VoiceSynthesisError,
  VoiceUnavailableError,
} from "./provider.ts";
import { decodeWav, pcmBytes, resample } from "./wav.ts";

/**
 * Fish Speech text-to-speech through a local server (`tools/api_server.py` from fishaudio/fish-speech).
 * Voices are references registered on that server; a voice id is a `reference_id`.
 * The language is detected from the text, so `language` is not sent.
 */
export function fishSpeechUrl(): string | null {
  return process.env.FISH_SPEECH_URL || null;
}

export function fishSpeechHeaders(headers: Record<string, string> = {}): Record<string, string> {
  const key = process.env.FISH_SPEECH_API_KEY;
  return key ? { ...headers, Authorization: `Bearer ${key}` } : headers;
}

export const fishSpeech: VoiceProvider = {
  id: "fish",
  inlineCues: false,
  configured: () => fishSpeechUrl() !== null,
  hostVoiceId: () => process.env.FISH_SPEECH_HOST_VOICE || "host",
  speak,
};

async function speak({ text, voiceId, output, signal }: SpeakInput): Promise<SpokenAudio> {
  if (output !== "pcm16k") {
    const response = await synthesize(text, voiceId, "mp3", signal);
    if (!response.body) throw new VoiceSynthesisError("fish", response.status, "empty body");
    return { body: response.body, contentType: "audio/mpeg" };
  }

  // Fish's own `pcm` comes at the decoder's rate (44.1 kHz), so it is resampled here from a WAV.
  const response = await synthesize(text, voiceId, "wav", signal);
  const wav = decodeWav(new Uint8Array(await response.arrayBuffer()));
  return {
    body: pcmBytes(resample(wav.samples, wav.sampleRate, PCM_SAMPLE_RATE)),
    contentType: PCM_CONTENT_TYPE,
  };
}

async function synthesize(
  text: string,
  referenceId: string,
  format: "wav" | "mp3",
  signal?: AbortSignal,
): Promise<Response> {
  const base = fishSpeechUrl();
  if (!base) throw new Error("FISH_SPEECH_URL is not set");

  let response: Response;
  try {
    response = await fetch(new URL("/v1/tts", base), {
      method: "POST",
      headers: fishSpeechHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        text,
        reference_id: referenceId,
        format,
        // Keeps the encoded reference in GPU memory between requests of the same voice.
        use_memory_cache: "on",
        normalize: true,
      }),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new VoiceUnavailableError("offline", `Fish Speech is unreachable at ${base}`, { cause: error });
  }

  if (!response.ok) {
    throw new VoiceSynthesisError("fish", response.status, await response.text().catch(() => ""));
  }
  return response;
}
