import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Replay } from "./replay";

/**
 * Talking faces for AI players: SoulX-FlashHead Lite on Modal (`services/media/app.py`).
 *
 * Nothing here starts or stops the service. Modal starts a container on the first request (from its
 * GPU snapshot) and stops it after a few idle minutes, so any number of games share it without
 * bookkeeping: a finished game never switches anything off under another one. Games only ask it to
 * warm up ahead of the first speech (`warmAvatar`).
 */
export function avatarUrl(): string | null {
  if ((process.env.AVATAR_PROVIDER || "modal") === "off") return null;
  return (process.env.AVATAR_URL && process.env.AVATAR_TOKEN && process.env.AVATAR_URL) || null;
}

export const avatarConfigured = () => avatarUrl() !== null;

/** Pre-rendered idle loops, served statically: public/avatars/<persona>/idle.mp4 (`npm run avatars:idle`). */
const IDLE_DIR = path.join(process.cwd(), "public", "avatars");
export const idleUrl = (personaId: string) => `/avatars/${personaId}/idle.mp4`;

let idleChecked = 0;
let idlePersonas = new Set<string>();

/** Personas with an idle loop on disk (re-read at most every 30 s). */
export async function personasWithFaces(): Promise<Set<string>> {
  if (Date.now() - idleChecked > 30_000) {
    idleChecked = Date.now();
    const dirs = await readdir(IDLE_DIR).catch(() => []);
    const found = await Promise.all(
      dirs.map(async (d) => ((await stat(path.join(IDLE_DIR, d, "idle.mp4")).catch(() => null)) ? d : null)),
    );
    idlePersonas = new Set(found.filter((d): d is string => d !== null));
  }
  return idlePersonas;
}

/** The service cannot be reached or refuses us: no talking video for a while, voice only. */
export class AvatarUnavailableError extends Error {}

async function call(pathname: string, init: RequestInit = {}): Promise<Response> {
  const base = avatarUrl();
  if (!base) throw new AvatarUnavailableError("AVATAR_URL / AVATAR_TOKEN are not set");
  let response: Response;
  try {
    response = await fetch(new URL(pathname, base), {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${process.env.AVATAR_TOKEN}` },
    });
  } catch (error) {
    throw new AvatarUnavailableError(`avatar service unreachable at ${base}`, { cause: error });
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 200);
    throw new AvatarUnavailableError(`avatar service ${response.status}: ${detail}`);
  }
  return response;
}

const WARM_EVERY_MS = 60_000;
/** A game with no new event for this long is idle (a forgotten tab, a player away): no warm-ups. */
const IDLE_GAME_MS = 10 * 60_000;
let lastWarm = 0;
/** Per watched game: its last event and when that event was first seen. */
const activity = new Map<string, { lastSeq: number; at: number }>();

/**
 * Starts the face (and voice) containers if none are up, at most once a minute for the whole server.
 * Called when a game is created and while one is being watched (with its last event), so the first
 * speech does not wait for a cold start. A watched game that has not moved for IDLE_GAME_MS stops
 * warming, so an open tab alone never keeps GPUs running; its next event warms them again.
 */
export function warmAvatar(game?: { gameId: string; lastSeq: number }): void {
  if (!avatarConfigured()) return;
  const now = Date.now();
  if (game) {
    const seen = activity.get(game.gameId);
    if (!seen || seen.lastSeq !== game.lastSeq) activity.set(game.gameId, { lastSeq: game.lastSeq, at: now });
    else if (now - seen.at > IDLE_GAME_MS) return;
    for (const [id, a] of activity) if (now - a.at > 2 * IDLE_GAME_MS) activity.delete(id);
  }
  if (now - lastWarm < WARM_EVERY_MS) return;
  lastWarm = now;
  call("/warm").catch((error: unknown) => console.warn("[avatar] warm-up failed:", String(error)));
}

/**
 * The speech video (mp4 with the speech's own audio) for one utterance, rendered once and kept on
 * disk, so every player of a game and every retry gets the same file. `speech` produces the audio
 * (wav or mp3) and runs only when the video is not cached yet.
 */
export function speechVideo(
  key: string,
  personaId: string,
  speech: () => Promise<Uint8Array<ArrayBuffer>>,
): Promise<Uint8Array<ArrayBuffer>> {
  let pending = inFlight.get(key);
  if (!pending) {
    pending = cachedOrRender(key, personaId, speech).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending;
}

const inFlight = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
const CACHE_DIR = path.join(process.cwd(), ".cache", "avatar");
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const cacheFile = (key: string) => path.join(CACHE_DIR, `${key.replace(/[^\w-]/g, "_")}.mp4`);

async function keep(file: string, video: Uint8Array): Promise<void> {
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(`${file}.tmp`, video);
  await rename(`${file}.tmp`, file);
  void pruneCache();
}

async function cachedOrRender(
  key: string,
  personaId: string,
  speech: () => Promise<Uint8Array<ArrayBuffer>>,
): Promise<Uint8Array<ArrayBuffer>> {
  const file = cacheFile(key);
  const cached = await readFile(file).catch(() => null);
  if (cached) return new Uint8Array(cached);

  const audio = await speech();
  const response = await call(`/render?persona=${encodeURIComponent(personaId)}`, {
    method: "POST",
    body: audio,
    headers: { "Content-Type": "application/octet-stream" },
  });
  const video = new Uint8Array(await response.arrayBuffer());
  await keep(file, video);
  return video;
}

/** What the face service's live videos are encoded as (`LIVE_CODECS` in services/media/app.py). */
export const LIVE_CODECS = "avc1.4D401F, mp4a.40.2";

export interface LiveSpeech {
  /** Waits for the game's turn to synthesize; the release frees it. */
  turn: () => Promise<() => void>;
  /** The voice's `/tts` request (streamed pcm16), which the face service sends on to the voice. */
  request: () => Promise<FormData>;
}

const live = new Map<string, Promise<Replay>>();

/**
 * The speech video (fragmented MP4, LIVE_CODECS) for one utterance, streamed while the voice is
 * still being synthesized: its first second comes ~3 s after the synthesis starts, and it arrives
 * about as fast as it plays. Started once, read by every player from the first byte; once complete it
 * is kept on disk like a rendered video. Rejects with AvatarUnavailableError when the service refuses.
 */
export async function liveSpeechVideo(
  key: string,
  personaId: string,
  speech: LiveSpeech,
): Promise<ReadableStream<Uint8Array<ArrayBuffer>>> {
  const file = cacheFile(`${key}-live`);
  let pending = live.get(key);
  if (!pending) {
    const cached = await readFile(file).catch(() => null);
    if (cached) return new Response(new Uint8Array(cached)).body as ReadableStream<Uint8Array<ArrayBuffer>>;
    pending = live.get(key) ?? startLive(key, file, personaId, speech);
    live.set(key, pending);
  }
  return (await pending).reader();
}

async function startLive(key: string, file: string, personaId: string, speech: LiveSpeech): Promise<Replay> {
  let release: (() => void) | undefined;
  let response: Response;
  try {
    release = await speech.turn();
    response = await call(`/live?persona=${encodeURIComponent(personaId)}`, {
      method: "POST",
      body: await speech.request(),
    });
  } catch (error) {
    release?.();
    live.delete(key);
    throw error;
  }
  const replay = new Replay();
  void (async () => {
    const parts: Uint8Array<ArrayBuffer>[] = [];
    try {
      // biome-ignore lint/style/noNonNullAssertion: a 200 from fetch has a body
      for await (const chunk of response.body!) {
        const part = new Uint8Array(chunk);
        parts.push(part);
        replay.push(part);
      }
      replay.finish();
      await keep(file, Buffer.concat(parts));
    } catch (error) {
      console.error("[avatar] live video cut short:", String(error));
      replay.finish(error);
    } finally {
      release?.();
      live.delete(key);
    }
  })();
  return replay;
}

let lastPrune = 0;

/** Drops videos older than a day, at most once an hour. */
async function pruneCache(): Promise<void> {
  if (Date.now() - lastPrune < 60 * 60 * 1000) return;
  lastPrune = Date.now();
  for (const name of await readdir(CACHE_DIR).catch(() => [])) {
    const file = path.join(CACHE_DIR, name);
    const info = await stat(file).catch(() => null);
    if (info && Date.now() - info.mtimeMs > CACHE_TTL_MS) await unlink(file).catch(() => {});
  }
}
