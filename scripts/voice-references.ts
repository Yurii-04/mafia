/**
 * Uploads the reference voices to Fish Speech: for every persona and the host, `voices/<id>.<wav|mp3|flac>`
 * (10–30 s of clean speech) with its exact transcript in `voices/<id>.txt`.
 * Existing references are kept; pass --replace to upload them again.
 * Run: npm run voice:references
 */
import { readFile } from "node:fs/promises";
import { PERSONAS, personaVoiceId } from "../src/server/agents/personas.ts";
import { fishSpeech, fishSpeechHeaders } from "../src/server/voice/fish.ts";

const base = process.env.FISH_SPEECH_URL;
const DIR = "voices";
const AUDIO_TYPES: Record<string, string> = { wav: "audio/wav", mp3: "audio/mpeg", flac: "audio/flac" };

if (!base) {
  console.error("✗ FISH_SPEECH_URL is not set in .env");
  process.exit(1);
}

const replace = process.argv.includes("--replace");
const voiceIds = [...new Set([...PERSONAS.map((p) => personaVoiceId(p, "fish")), fishSpeech.hostVoiceId()])];
const api = (path: string, init: RequestInit = {}) =>
  fetch(new URL(path, base), { ...init, headers: fishSpeechHeaders({ Accept: "application/json" }) });

const listed = await api("/v1/references/list").catch(() => null);
if (!listed?.ok) {
  console.error(`✗ Could not list references at ${base} (${listed?.status ?? "unreachable"})`);
  process.exit(1);
}
const existing = referenceIds(await listed.json());

let problems = 0;
for (const id of voiceIds) {
  if (existing.includes(id) && !replace) {
    console.log(`· ${id}: already uploaded`);
    continue;
  }
  const audio = await findAudio(id);
  const text = await readFile(`${DIR}/${id}.txt`, "utf8").catch(() => "");
  if (!audio || !text.trim()) {
    problems++;
    console.log(`✗ ${id}: needs ${DIR}/${id}.wav (or .mp3/.flac) and ${DIR}/${id}.txt`);
    continue;
  }

  if (existing.includes(id)) await remove(id);

  const upload = () => {
    const form = new FormData();
    form.set("id", id);
    form.set("text", text.trim());
    form.set("audio", new Blob([audio.bytes], { type: audio.type }), audio.name);
    return api("/v1/references/add", { method: "POST", body: form });
  };
  let res = await upload();
  // A TTS request with an unknown reference_id leaves an empty folder behind: not listed, yet it blocks adding.
  if (res.status === 409) {
    await remove(id);
    res = await upload();
  }
  if (res.ok) console.log(`✓ ${id}: uploaded ${audio.name}`);
  else {
    problems++;
    console.log(`✗ ${id}: upload failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  }
}

console.log(problems ? `\n${problems} voice(s) missing.` : "\nAll voices are uploaded.");
process.exit(problems ? 1 : 0);

async function remove(id: string) {
  const form = new FormData();
  form.set("reference_id", id);
  await api("/v1/references/delete", { method: "DELETE", body: form });
}

async function findAudio(id: string) {
  for (const [extension, type] of Object.entries(AUDIO_TYPES)) {
    const name = `${id}.${extension}`;
    const bytes = await readFile(`${DIR}/${name}`).catch(() => null);
    if (bytes) return { name, type, bytes };
  }
  return null;
}

function referenceIds(value: unknown): string[] {
  if (typeof value !== "object" || value === null || !("reference_ids" in value)) return [];
  const ids = value.reference_ids;
  return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
}
