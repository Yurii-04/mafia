import {
  PCM_CONTENT_TYPE,
  PCM_SAMPLE_RATE,
  type SpeakInput,
  type SpokenAudio,
  type VoiceProvider,
  VoiceSynthesisError,
  VoiceUnavailableError,
} from "./provider.ts";
import { referenceFor, type VoiceReference } from "./references.ts";
import { decodeWav, pcmBytes, resample } from "./wav.ts";

/**
 * Fish Audio S2-Pro through a local s2.cpp server (`s2 --server`, github.com/rodrigomatta/s2.cpp).
 * A voice id names a reference clip (see `references.ts`) sent with every request (encoding it
 * costs well under a second); without one the model picks a random voice. The server runs one
 * synthesis at a time and answers 503 to the rest, so requests are queued here.
 */
export function s2Url(): string | null {
  return process.env.S2_URL || null;
}

export const s2: VoiceProvider = {
  id: "s2",
  inlineCues: true,
  configured: () => s2Url() !== null,
  hostVoiceId: () => process.env.S2_HOST_VOICE || "host",
  speak: (input) => serialized(() => speak(input)),
};

let queueTail: Promise<unknown> = Promise.resolve();

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queueTail.then(task, task);
  queueTail = run.catch(() => undefined);
  return run;
}

const BUSY_RETRIES = 5;
const BUSY_DELAY_MS = 500;
// Clips are not streamed, so the codec decodes the whole clip in one pass instead of overlapping
// 16-frame windows: ~8× faster decoding on an RTX 3060.
const GENERATION_PARAMS = JSON.stringify({ stream_decode_stride_frames: 4096 });

async function speak({ text, voiceId, output, signal }: SpeakInput): Promise<SpokenAudio> {
  signal?.throwIfAborted();
  const wav = await generate(text, await referenceFor(voiceId), signal);
  if (output !== "pcm16k") return { body: wav, contentType: "audio/wav" };

  const audio = decodeWav(wav);
  return {
    body: pcmBytes(resample(audio.samples, audio.sampleRate, PCM_SAMPLE_RATE)),
    contentType: PCM_CONTENT_TYPE,
  };
}

async function generate(
  text: string,
  reference: VoiceReference | null,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const base = s2Url();
  if (!base) throw new Error("S2_URL is not set");

  for (let attempt = 0; ; attempt++) {
    const form = new FormData();
    form.set("text", text);
    form.set("params", GENERATION_PARAMS);
    // s2.cpp rejects a reference clip without its transcript.
    if (reference?.text) {
      form.set("reference", reference.audio, reference.name);
      form.set("reference_text", reference.text);
    }

    let response: Response;
    try {
      response = await fetch(new URL("/generate", base), { method: "POST", body: form, signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new VoiceUnavailableError("offline", `s2.cpp is unreachable at ${base}`, { cause: error });
    }

    // Busy with a request from outside this process (another app or a CLI run).
    if (response.status === 503 && attempt < BUSY_RETRIES) {
      await new Promise((resolve) => setTimeout(resolve, BUSY_DELAY_MS * (attempt + 1)));
      continue;
    }
    if (!response.ok) {
      throw new VoiceSynthesisError("s2", response.status, await response.text().catch(() => ""));
    }
    return new Uint8Array(await response.arrayBuffer());
  }
}
