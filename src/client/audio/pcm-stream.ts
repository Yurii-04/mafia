/**
 * Plays raw mono PCM16 (`audio/pcm;rate=N`) while it is still being generated: chunks are read as
 * they arrive and scheduled back to back on a Web Audio graph. The engine runs a little slower than
 * real time (~0.87× on an RTX 3060), so playback waits for a lead that covers that deficit over the
 * expected length of the clip, and pauses to rebuffer if it still runs dry.
 */

const MIN_LEAD_S = 1.5;
const MAX_LEAD_S = 6;
/** Share of the clip's length the engine falls behind by, with a margin. */
const GENERATION_DEFICIT = 0.16;
const REBUFFER_LEAD_S = 0.75;
/** Spoken characters per second, to estimate a clip's length from its text. */
const CHARS_PER_SECOND = 13;

/** Seconds of audio to buffer before playing a clip of this text. */
export function startLead(text: string): number {
  const expected = text.length / CHARS_PER_SECOND;
  return Math.min(MAX_LEAD_S, Math.max(MIN_LEAD_S, expected * GENERATION_DEFICIT));
}
const SCHEDULE_MARGIN_S = 0.05;

/** The sample rate of a `audio/pcm;rate=N` content type, or null for any other audio. */
export function pcmRate(contentType: string | null): number | null {
  if (!contentType?.startsWith("audio/pcm")) return null;
  const rate = Number(/rate=(\d+)/.exec(contentType)?.[1]);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/** Reads a PCM16 response into float chunks, from the moment it is created. */
export class PcmStream {
  readonly chunks: Float32Array<ArrayBuffer>[] = [];
  done = false;
  failed = false;
  private carry: number | null = null;
  private readonly listeners = new Set<() => void>();
  readonly sampleRate: number;
  private readonly reader: ReadableStreamDefaultReader<Uint8Array> | null;

  constructor(response: Response, sampleRate: number) {
    this.sampleRate = sampleRate;
    this.reader = response.body?.getReader() ?? null;
    void this.read();
  }

  /** Seconds of audio in chunks from `index` on. */
  secondsFrom(index: number): number {
    let samples = 0;
    for (let i = index; i < this.chunks.length; i++) samples += this.chunks[i]?.length ?? 0;
    return samples / this.sampleRate;
  }

  /** Called on every new chunk and at the end. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  cancel() {
    void this.reader?.cancel().catch(() => undefined);
  }

  private async read() {
    if (!this.reader) return this.end(true);
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        const chunk = this.decode(value);
        if (chunk.length === 0) continue;
        this.chunks.push(chunk);
        this.notify();
      }
      this.end(false);
    } catch {
      this.end(true);
    }
  }

  private decode(bytes: Uint8Array): Float32Array<ArrayBuffer> {
    const joined = this.carry === null ? bytes : prepend(this.carry, bytes);
    const usable = joined.length - (joined.length % 2);
    this.carry = usable < joined.length ? (joined[usable] ?? null) : null;
    const view = new DataView(joined.buffer, joined.byteOffset, usable);
    const samples = new Float32Array(usable / 2);
    for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
    return samples;
  }

  private end(failed: boolean) {
    this.done = true;
    this.failed = failed;
    this.notify();
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }
}

function prepend(byte: number, bytes: Uint8Array): Uint8Array {
  const joined = new Uint8Array(bytes.length + 1);
  joined[0] = byte;
  joined.set(bytes, 1);
  return joined;
}

export interface PcmPlayback {
  /** Resolves true once everything played, false if the stream failed before any sound. */
  finished: Promise<boolean>;
  /** Seconds from `play` to the first sound, once known. */
  firstSoundAfter: Promise<number>;
  stop(): void;
}

export function playPcm(
  context: AudioContext,
  destination: AudioNode,
  stream: PcmStream,
  lead = MIN_LEAD_S,
): PcmPlayback {
  const sources = new Set<AudioBufferSourceNode>();
  const startedAt = performance.now();
  let index = 0;
  let cursor = 0;
  let started = false;
  let stopped = false;
  let resolveFinished: (ok: boolean) => void = () => undefined;
  let resolveFirstSound: (seconds: number) => void = () => undefined;
  const finished = new Promise<boolean>((resolve) => {
    resolveFinished = resolve;
  });
  const firstSoundAfter = new Promise<number>((resolve) => {
    resolveFirstSound = resolve;
  });

  const finish = (ok: boolean) => {
    if (stopped) return;
    stopped = true;
    unsubscribe();
    resolveFinished(ok);
  };

  const checkEnd = () => {
    if (stream.done && index >= stream.chunks.length && sources.size === 0) finish(started || !stream.failed);
  };

  const schedule = () => {
    if (stopped) return;
    const now = context.currentTime;
    // Nothing left to play (start or underrun): wait for a lead before (re)starting.
    if (cursor - now < SCHEDULE_MARGIN_S) {
      const needed = started ? REBUFFER_LEAD_S : lead;
      if (stream.secondsFrom(index) < needed && !stream.done) return;
      cursor = now + SCHEDULE_MARGIN_S;
      if (!started && stream.secondsFrom(index) > 0) {
        started = true;
        resolveFirstSound((performance.now() - startedAt) / 1000 + SCHEDULE_MARGIN_S);
      }
    }
    for (; index < stream.chunks.length; index++) {
      const data = stream.chunks[index];
      if (!data) continue;
      const buffer = context.createBuffer(1, data.length, stream.sampleRate);
      buffer.copyToChannel(data, 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(destination);
      source.onended = () => {
        sources.delete(source);
        checkEnd();
      };
      source.start(cursor);
      cursor += buffer.duration;
      sources.add(source);
    }
    checkEnd();
  };

  const unsubscribe = stream.subscribe(schedule);
  void context.resume().then(schedule);

  return {
    finished,
    firstSoundAfter,
    stop() {
      for (const source of sources) source.stop();
      sources.clear();
      stream.cancel();
      finish(true);
    },
  };
}

/** The whole stream as a WAV file, to replay it once it is done. */
export function pcmStreamToWav(stream: PcmStream): Blob {
  const length = stream.chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const bytes = new Uint8Array(44 + length * 2);
  const view = new DataView(bytes.buffer);
  const tag = (offset: number, text: string) => {
    for (let i = 0; i < 4; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  tag(0, "RIFF");
  view.setUint32(4, 36 + length * 2, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, stream.sampleRate, true);
  view.setUint32(28, stream.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, length * 2, true);
  let offset = 44;
  for (const chunk of stream.chunks) {
    for (const sample of chunk) {
      view.setInt16(offset, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true);
      offset += 2;
    }
  }
  return new Blob([bytes], { type: "audio/wav" });
}
