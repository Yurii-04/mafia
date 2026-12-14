import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Talking faces for AI players: SoulX-FlashHead Lite on Modal (`services/media/avatar.py`).
 *
 * Nothing here starts or stops the service. Modal starts a container on the first request (~5 s from
 * its GPU snapshot) and stops it after a few idle minutes, so any number of games share it without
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
let lastWarm = 0;

/**
 * Starts a container if none is up, at most once a minute for the whole server. Called when a game
 * is created and while one is being watched, so the first speech does not wait for a cold start.
 */
export function warmAvatar(): void {
  if (!avatarConfigured() || Date.now() - lastWarm < WARM_EVERY_MS) return;
  lastWarm = Date.now();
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

async function cachedOrRender(
  key: string,
  personaId: string,
  speech: () => Promise<Uint8Array<ArrayBuffer>>,
): Promise<Uint8Array<ArrayBuffer>> {
  const file = path.join(CACHE_DIR, `${key.replace(/[^\w-]/g, "_")}.mp4`);
  const cached = await readFile(file).catch(() => null);
  if (cached) return new Uint8Array(cached);

  const audio = await speech();
  const response = await call(`/render?persona=${encodeURIComponent(personaId)}`, {
    method: "POST",
    body: audio,
    headers: { "Content-Type": "application/octet-stream" },
  });
  const video = new Uint8Array(await response.arrayBuffer());
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(`${file}.tmp`, video);
  await rename(`${file}.tmp`, file);
  void pruneCache();
  return video;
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
