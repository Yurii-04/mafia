/**
 * Orders a game's speech synthesis. The client asks for the clip being played and a few ahead (voice
 * streams and talking videos) at once; given to the engine together they share its GPU and each one
 * finishes late, the one needed now included (four at once: 60–77 s each for a speech). A speech
 * video now streams while it is synthesized, so the one playing must keep its GPU to itself (alone
 * the voice runs ~1.2–1.5x real time, two at once ~0.75x each and the video would stall). So a game
 * runs one synthesis at a time, and a waiting one with an earlier seq goes first: the next clip is
 * always the next to be ready, and since it is made faster than it plays, the one after it starts
 * before it ends. Games do not wait for one another.
 */
const PER_GAME = 1;

/**
 * How long a free turn waits for other requests before it goes to the earliest of them. The client
 * asks for several clips at once, and they reach this point in any order (each first loads the game).
 */
export const GATHER_MS = 100;

interface Waiter {
  seq: number;
  start: () => void;
}

interface GameQueue {
  running: number;
  waiting: Waiter[];
  gathering: boolean;
}

const games = new Map<string, GameQueue>();

function dispatch(gameId: string, q: GameQueue): void {
  while (q.running < PER_GAME && q.waiting.length > 0) q.waiting.shift()?.start();
  if (q.running === 0 && q.waiting.length === 0 && !q.gathering) games.delete(gameId);
}

/**
 * Waits for the game's turn to synthesize the clip of event `seq`; resolves with a release function
 * (safe to call more than once) to call when the engine is done with it. Rejects if `signal` aborts
 * while waiting.
 */
export function voiceTurn(gameId: string, seq: number, signal?: AbortSignal): Promise<() => void> {
  let queue = games.get(gameId);
  if (!queue) {
    queue = { running: 0, waiting: [], gathering: false };
    games.set(gameId, queue);
  }
  const q = queue;

  const once = () => {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      q.running--;
      dispatch(gameId, q);
    };
  };

  return new Promise((resolve, reject) => {
    const waiter: Waiter = {
      seq,
      start: () => {
        signal?.removeEventListener("abort", onAbort);
        q.running++;
        resolve(once());
      },
    };
    const onAbort = () => {
      const i = q.waiting.indexOf(waiter);
      if (i >= 0) q.waiting.splice(i, 1);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
      dispatch(gameId, q);
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const at = q.waiting.findIndex((w) => w.seq > seq);
    q.waiting.splice(at < 0 ? q.waiting.length : at, 0, waiter);
    if (q.running < PER_GAME && !q.gathering) {
      q.gathering = true;
      setTimeout(() => {
        q.gathering = false;
        dispatch(gameId, q);
      }, GATHER_MS);
    }
  });
}

/** `body`, calling `release` once it has been read to the end, fails or is cancelled. */
export function releasedWhenDone(
  body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>,
  release: () => void,
): ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer> {
  if (!(body instanceof ReadableStream)) {
    release();
    return body;
  }
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          release();
          controller.close();
        } else controller.enqueue(value);
      } catch (error) {
        release();
        controller.error(error);
      }
    },
    cancel(reason) {
      release();
      return reader.cancel(reason);
    },
  });
}
