/**
 * Checks the Fish Speech setup: the server, a reference for every persona and the host, and saves
 * samples to listen to. Run: VOICE_PROVIDER=fish npm run voice:check (every persona with voice:check:all)
 */
import { mkdir, writeFile } from "node:fs/promises";
import { PERSONAS, personaVoiceId } from "../src/server/agents/personas.ts";
import { fishSpeech, fishSpeechHeaders } from "../src/server/voice/fish.ts";
import { decodeWav } from "../src/server/voice/wav.ts";

const base = process.env.FISH_SPEECH_URL;
const OUT = ".voice-samples";

if (!base) {
  console.error("✗ FISH_SPEECH_URL is not set in .env");
  process.exit(1);
}

let problems = 0;
const fail = (msg: string) => {
  problems++;
  console.log(`✗ ${msg}`);
};

async function request(path: string, init: RequestInit = {}): Promise<Response | null> {
  try {
    return await fetch(new URL(path, base), {
      ...init,
      headers: fishSpeechHeaders({
        Accept: "application/json",
        ...Object.fromEntries(new Headers(init.headers)),
      }),
    });
  } catch {
    return null;
  }
}

// 1. The server is up and the key (if any) is accepted.
const health = await request("/v1/health");
if (!health) {
  console.error(`✗ Fish Speech is unreachable at ${base}. Is tools/api_server.py running?`);
  process.exit(1);
}
if (health.status === 401) {
  console.error("✗ Fish Speech rejected the key: check FISH_SPEECH_API_KEY against --api-key");
  process.exit(1);
}
console.log(`✓ Fish Speech is up at ${base}`);

// 2. A reference for every voice.
const voices = [
  ...PERSONAS.map((p) => ({ label: p.names.uk, voiceId: personaVoiceId(p, "fish") })),
  { label: "Ведучий", voiceId: fishSpeech.hostVoiceId() },
];
const listed = await request("/v1/references/list");
const body: unknown = listed?.ok ? await listed.json() : null;
const references = referenceIds(body);
if (!references) {
  fail(`Could not list references (${listed?.status ?? "no response"})`);
} else {
  for (const { label, voiceId } of voices) {
    if (references.includes(voiceId)) console.log(`✓ ${label}: reference "${voiceId}"`);
    else fail(`${label}: no reference "${voiceId}" (npm run voice:references)`);
  }
}

// 3. Samples, timed: two by default, every voice with --all.
await mkdir(OUT, { recursive: true });
const LINES = {
  male: "Добрий вечір, колеги. Я уважно слухав сьомого гравця, і мені не сподобалось, як він ухилився від питання. Виставляю гравця номер сім.",
  female:
    "Я мирна, і мені нічого приховувати. Третій, ти вчора голосував проти шерифа. Поясни, будь ласка, чому.",
};
const all = process.argv.includes("--all");
const samples = (
  all ? PERSONAS : [PERSONAS.find((p) => p.gender === "male"), PERSONAS.find((p) => p.gender === "female")]
)
  .filter((persona) => persona !== undefined)
  .filter((persona) => references?.includes(personaVoiceId(persona, "fish")) ?? true);

for (const persona of samples) {
  const started = performance.now();
  const res = await request("/v1/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: LINES[persona.gender],
      reference_id: personaVoiceId(persona, "fish"),
      format: "wav",
    }),
  });
  if (!res?.ok) {
    fail(
      `Text to speech failed for ${persona.names.uk} (${res?.status}): ${(await res?.text())?.slice(0, 300)}`,
    );
    continue;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const seconds = (performance.now() - started) / 1000;
  const { sampleRate, samples: pcm } = decodeWav(bytes);
  const duration = pcm.length / sampleRate;
  const file = `${OUT}/${persona.id}-fish.wav`;
  await writeFile(file, bytes);
  console.log(
    `✓ Sample saved: ${file} (${duration.toFixed(1)} s of audio at ${sampleRate} Hz in ${seconds.toFixed(1)} s)`,
  );
}

console.log(problems ? `\n${problems} problem(s) found.` : "\nFish Speech is ready.");
process.exit(problems ? 1 : 0);

function referenceIds(value: unknown): string[] | null {
  if (typeof value !== "object" || value === null || !("reference_ids" in value)) return null;
  const ids = value.reference_ids;
  return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : null;
}
