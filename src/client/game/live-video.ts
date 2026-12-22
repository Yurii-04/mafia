/**
 * Talking videos that stream while the server makes them (fragmented MP4, about as fast as they
 * play): read from the moment they are asked for, and played through Media Source Extensions once a
 * few seconds are in, so a speech starts ~3 s after it is asked for rather than after a whole render.
 */

const MIN_LEAD_S = 1.5;
const MAX_LEAD_S = 4;
/** Share of the clip's length the video may fall behind by while it plays, with a margin. */
const GENERATION_DEFICIT = 0.08;
/** Spoken characters per second, to estimate a clip's length from its text. */
const CHARS_PER_SECOND = 13;
const POLL_MS = 100;

/** Seconds of video to buffer before playing a speech of this text. */
export function videoLead(text: string): number {
  const expected = text.length / CHARS_PER_SECOND;
  return Math.min(MAX_LEAD_S, Math.max(MIN_LEAD_S, expected * GENERATION_DEFICIT));
}

/** A streamed video response, read into memory as it arrives. */
export class LiveVideo {
  readonly chunks: Uint8Array<ArrayBuffer>[] = [];
  done = false;
  private waiting = new Set<() => void>();
  private readonly reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> | null;

  constructor(
    response: Response,
    readonly codecs: string,
  ) {
    this.reader = response.body?.getReader() ?? null;
    void this.read();
  }

  private async read() {
    try {
      while (this.reader) {
        const { done, value } = await this.reader.read();
        if (done) break;
        this.chunks.push(value);
        this.wake();
      }
    } catch {
      // Cut short: what came still plays.
    }
    this.done = true;
    this.wake();
  }

  /** Resolves when more has come or the stream has ended. */
  next(): Promise<void> {
    if (this.done) return Promise.resolve();
    return new Promise((resolve) => this.waiting.add(resolve));
  }

  cancel() {
    void this.reader?.cancel().catch(() => {});
  }

  private wake() {
    const waiting = this.waiting;
    this.waiting = new Set();
    for (const resolve of waiting) resolve();
  }
}

type MediaSourceClass = typeof MediaSource;

/** Safari on iPhone has only ManagedMediaSource. */
function mediaSourceClass(): MediaSourceClass | null {
  const w = window as unknown as { ManagedMediaSource?: MediaSourceClass; MediaSource?: MediaSourceClass };
  return w.ManagedMediaSource ?? w.MediaSource ?? null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Points `el` at `live` and resolves once `lead` seconds are buffered, the whole video is in, or
 * `deadline` (a performance.now() time) has passed. `ready` is false when there is nothing to play.
 * The caller revokes `url` when done with the element.
 */
export async function openLive(
  el: HTMLVideoElement,
  live: LiveVideo,
  lead: number,
  deadline: number,
): Promise<{ ready: boolean; url: string }> {
  const Source = mediaSourceClass();
  const type = `video/mp4; codecs="${live.codecs}"`;
  if (!Source?.isTypeSupported(type)) {
    // No streaming playback here: wait for the whole file.
    while (!live.done && performance.now() < deadline) await Promise.race([live.next(), sleep(POLL_MS)]);
    const url = URL.createObjectURL(new Blob(live.chunks, { type: "video/mp4" }));
    el.src = url;
    return { ready: live.done && live.chunks.length > 0, url };
  }

  const source = new Source();
  const url = URL.createObjectURL(source);
  (el as HTMLVideoElement & { disableRemotePlayback: boolean }).disableRemotePlayback = true;
  el.src = url;
  await new Promise((resolve) => source.addEventListener("sourceopen", resolve, { once: true }));
  const buffer = source.addSourceBuffer(type);
  let fed = false;
  void (async () => {
    let taken = 0;
    try {
      for (;;) {
        if (taken < live.chunks.length) {
          const parts = live.chunks.slice(taken);
          taken = live.chunks.length;
          buffer.appendBuffer(await new Blob(parts).arrayBuffer());
          await new Promise((resolve) => buffer.addEventListener("updateend", resolve, { once: true }));
        } else if (live.done) break;
        else await live.next();
      }
    } catch {
      // A segment the browser refused: the video ends where it got to.
    }
    fed = true;
    if (source.readyState === "open" && !buffer.updating) source.endOfStream();
  })();

  const buffered = () => {
    try {
      return buffer.buffered.length ? buffer.buffered.end(buffer.buffered.length - 1) : 0;
    } catch {
      return 0; // the source was closed
    }
  };
  while (!fed && buffered() < lead && performance.now() < deadline) await sleep(POLL_MS);
  return { ready: buffered() > 0, url };
}
