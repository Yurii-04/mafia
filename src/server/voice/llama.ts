import {
  PCM_CONTENT_TYPE,
  PCM_SAMPLE_RATE,
  type SpeakInput,
  type SpokenAudio,
  type VoiceProvider,
  VoiceSynthesisError,
  VoiceUnavailableError,
} from "./provider.ts";
import { referenceFor } from "./references.ts";
import { decodeWav, pcmBytes, resample } from "./wav.ts";

/**
 * Text-to-speech through llama.cpp's `llama-server` `/tts` (e.g. Fish Audio S2-Pro GGUF + mmproj).
 * A voice id names a reference clip (see `references.ts`) sent with every request; without one the
 * model picks a random voice. The server queues requests itself.
 */
export function llamaTtsUrl(): string | null {
  return process.env.LLAMA_TTS_URL || null;
}

/** `LLAMA_TTS_API_KEY`: llama-server's `--api-key`, or the token of the Modal media service. */
function authHeaders(): Record<string, string> {
  const key = process.env.LLAMA_TTS_API_KEY;
  return key ? { Authorization: `Bearer ${key}` } : {};
}

/** Frames are ~46 ms; the server's default of 512 would cut a speech at ~23 s. */
const MAX_FRAMES = 2048;

export const llama: VoiceProvider = {
  id: "llama",
  inlineCues: true,
  configured: () => llamaTtsUrl() !== null,
  hostVoiceId: () => process.env.LLAMA_TTS_HOST_VOICE || "host",
  speak,
};

async function speak({ text, voiceId, output, signal }: SpeakInput): Promise<SpokenAudio> {
  if (output === "stream") {
    const response = await request(text, voiceId, { stream: true, format: "pcm16" }, signal);
    if (!response.body) throw new VoiceSynthesisError("llama", response.status, "empty body");
    return { body: response.body, contentType: response.headers.get("content-type") ?? "audio/pcm" };
  }

  const response = await request(text, voiceId, { stream: false, format: "wav" }, signal);
  const wav = new Uint8Array(await response.arrayBuffer());
  if (output === "playback") return { body: wav, contentType: "audio/wav" };

  const audio = decodeWav(wav);
  return {
    body: pcmBytes(resample(audio.samples, audio.sampleRate, PCM_SAMPLE_RATE)),
    contentType: PCM_CONTENT_TYPE,
  };
}

export interface RequestOptions {
  stream: boolean;
  /** `pcm16` is headerless signed 16-bit; the rate comes in the content type. */
  format: "wav" | "pcm16";
}

/** The `/tts` request for a text in a voice. */
export async function ttsForm(
  text: string,
  voiceId: string,
  { stream, format }: RequestOptions,
): Promise<FormData> {
  const form = new FormData();
  form.set("input", text);
  form.set("response_format", format);
  form.set("stream", String(stream));
  form.set("n_predict", String(MAX_FRAMES));
  const reference = await referenceFor(voiceId);
  if (reference) {
    form.set("speaker_ref", reference.audio, reference.name);
    if (reference.text) form.set("speaker_ref_text", reference.text);
  }
  return form;
}

async function request(
  text: string,
  voiceId: string,
  options: RequestOptions,
  signal?: AbortSignal,
): Promise<Response> {
  const base = llamaTtsUrl();
  if (!base) throw new Error("LLAMA_TTS_URL is not set");
  const form = await ttsForm(text, voiceId, options);

  let response: Response;
  try {
    response = await fetch(new URL("/tts", base), {
      method: "POST",
      body: form,
      headers: authHeaders(),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new VoiceUnavailableError("offline", `llama-server is unreachable at ${base}`, { cause: error });
  }
  if (!response.ok) {
    throw new VoiceSynthesisError("llama", response.status, await response.text().catch(() => ""));
  }
  return response;
}
