/**
 * Speech-to-text behind one interface, so the engine can be swapped with `STT_PROVIDER`.
 * No TS parameter properties here: the npm scripts load this file with Node's type stripping.
 */
export type SttProviderId = "whisper";

export interface TranscribeInput {
  /** 16 kHz mono 16-bit WAV, recorded and converted in the browser. */
  audio: Blob;
  /** ISO 639-1, e.g. "ru". */
  language: string;
  /** Words the speaker is likely to say (player names, game terms), to steer spelling. */
  prompt: string;
  signal?: AbortSignal;
}

export interface SttProvider {
  id: SttProviderId;
  configured(): boolean;
  transcribe(input: TranscribeInput): Promise<string>;
}

/** The engine cannot be reached; the client falls back to typing. */
export class SttUnavailableError extends Error {}

export class SttFailedError extends Error {
  readonly status: number;
  constructor(provider: SttProviderId, status: number, detail: string) {
    super(`${provider} speech-to-text failed (${status}): ${detail.slice(0, 200)}`);
    this.status = status;
  }
}
