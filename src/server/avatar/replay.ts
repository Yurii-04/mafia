/**
 * Bytes from one producer for any number of readers, each from the first byte, while they are still
 * coming: every player of a game watches the same live speech video, whenever they asked for it.
 */
export class Replay {
  private readonly chunks: Uint8Array<ArrayBuffer>[] = [];
  private end: { error?: unknown } | null = null;
  private waiting = new Set<() => void>();

  push(chunk: Uint8Array<ArrayBuffer>): void {
    this.chunks.push(chunk);
    this.wake();
  }

  /** No more bytes; with an error, readers see it after the bytes that came before. */
  finish(error?: unknown): void {
    this.end = error === undefined ? {} : { error };
    this.wake();
  }

  reader(): ReadableStream<Uint8Array<ArrayBuffer>> {
    let next = 0;
    return new ReadableStream({
      pull: async (controller) => {
        while (next >= this.chunks.length && !this.end) await new Promise<void>((r) => this.waiting.add(r));
        if (next < this.chunks.length) controller.enqueue(this.chunks[next++]);
        else if (this.end && "error" in this.end) controller.error(this.end.error);
        else controller.close();
      },
    });
  }

  private wake(): void {
    const waiting = this.waiting;
    this.waiting = new Set();
    for (const resolve of waiting) resolve();
  }
}
