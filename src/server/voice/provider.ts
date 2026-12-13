/**
 * Text-to-speech behind one interface, so the engine can be swapped with `VOICE_PROVIDER`.
 * No TS parameter properties here: the npm scripts load this file with Node's type stripping.
 */
export type VoiceProviderId = "fish" | "elevenlabs" | "s2" | "llama";

/**
 * - `pcm16k`: Simli's lip-sync input.
 * - `playback`: a whole file the browser plays (mp3 or wav).
 * - `stream`: raw mono PCM16 at the engine's rate, sent while it is generated
 *   (`audio/pcm;rate=N`); engines that cannot stream answer with `playback` audio instead.
 */
export type VoiceOutput = "pcm16k" | "playback" | "stream";

export interface SpeakInput {
  text: string;
  /** Provider-specific: an ElevenLabs voice id or a Fish Speech reference id. */
  voiceId: string;
  output: VoiceOutput;
  /** ISO 639-1, e.g. "uk". */
  language: string;
  signal?: AbortSignal;
}

export interface SpokenAudio {
  body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>;
  contentType: string;
}

export interface VoiceProvider {
  readonly id: VoiceProviderId;
  /** Acts on inline delivery cues such as `[laughing]` or `[whisper]` (Fish Audio S2 models). */
  readonly inlineCues: boolean;
  /** The key or server URL is set. */
  configured(): boolean;
  hostVoiceId(): string;
  speak(input: SpeakInput): Promise<SpokenAudio>;
}

export const PCM_SAMPLE_RATE = 16_000;
export const PCM_CONTENT_TYPE = `audio/pcm;rate=${PCM_SAMPLE_RATE}`;

/**
 * The voice is gone for the rest of the session: out of credits (`quota`) or the server cannot be
 * reached (`offline`). The client stops asking and plays on with captions.
 */
export class VoiceUnavailableError extends Error {
  readonly reason: "quota" | "offline";

  constructor(reason: "quota" | "offline", message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}

/** One clip failed; the next one may work. */
export class VoiceSynthesisError extends Error {
  readonly status: number;

  constructor(provider: VoiceProviderId, status: number, body: string) {
    super(`${provider} ${status}: ${body.slice(0, 300)}`);
    this.status = status;
  }
}
