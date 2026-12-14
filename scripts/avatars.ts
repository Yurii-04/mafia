/**
 * Faces of AI players (services/media/avatar.py on Modal).
 *
 *   npm run avatars:warm   start a container: right after a deploy this builds the GPU snapshot (minutes)
 *   npm run avatars:idle   fetch each portrait's idle loop into public/avatars/<persona>/idle.mp4
 *                          (--force to redo the ones already there)
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const base = process.env.AVATAR_URL;
const token = process.env.AVATAR_TOKEN;
if (!base || !token) {
  console.error("Set AVATAR_URL and AVATAR_TOKEN in .env (see .env.example).");
  process.exit(1);
}
const headers = { Authorization: `Bearer ${token}` };

async function get(pathname: string): Promise<Response> {
  const response = await fetch(new URL(pathname, base), { headers });
  if (!response.ok) throw new Error(`${pathname}: ${response.status} ${await response.text()}`);
  return response;
}

async function warm(): Promise<string[]> {
  const started = Date.now();
  const { personas, gpu } = (await (await get("/warm")).json()) as { personas: string[]; gpu: string };
  console.log(
    `up in ${((Date.now() - started) / 1000).toFixed(1)} s on ${gpu}; portraits: ${personas.join(", ")}`,
  );
  return personas;
}

async function idle(force: boolean): Promise<void> {
  for (const persona of await warm()) {
    const file = path.join("public", "avatars", persona, "idle.mp4");
    if (existsSync(file) && !force) {
      console.log(`${persona}: kept ${file}`);
      continue;
    }
    const video = new Uint8Array(
      await (await get(`/idle?persona=${encodeURIComponent(persona)}`)).arrayBuffer(),
    );
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, video);
    console.log(`${persona}: ${file} (${(video.length / 1024).toFixed(0)} KiB)`);
  }
}

const [command] = process.argv.slice(2);
if (command === "warm") await warm();
else if (command === "idle") await idle(process.argv.includes("--force"));
else {
  console.error("Usage: node --env-file=.env scripts/avatars.ts warm | idle [--force]");
  process.exit(1);
}
