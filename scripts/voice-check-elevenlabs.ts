/**
 * Checks the ElevenLabs setup: key, model, every persona voice, and saves samples to listen to.
 * Run: VOICE_PROVIDER=elevenlabs npm run voice:check
 */
import { mkdir, writeFile } from "node:fs/promises";
import { PERSONAS, personaVoiceId } from "../src/server/agents/personas.ts";

const API = "https://api.elevenlabs.io";
const key = process.env.ELEVENLABS_API_KEY;
const model = process.env.ELEVENLABS_MODEL || "eleven_v4";
const OUT = ".voice-samples";

if (!key) {
  console.error("✗ ELEVENLABS_API_KEY is not set in .env");
  process.exit(1);
}
const headers = { "xi-api-key": key };

async function get(path: string) {
  const res = await fetch(API + path, { headers });
  return { status: res.status, body: res.ok ? await res.json() : await res.text() };
}

let problems = 0;
const fail = (msg: string) => {
  problems++;
  console.log(`✗ ${msg}`);
};

// 1. Models (needs the "Models" permission).
const models = await get("/v1/models");
if (models.status === 200) {
  const list = models.body as { model_id: string; languages?: { language_id: string }[] }[];
  const ukrainian = list
    .filter((m) => m.languages?.some((l) => l.language_id === "uk"))
    .map((m) => m.model_id);
  console.log(`✓ Key works. Models with Ukrainian: ${ukrainian.join(", ") || "none listed"}`);
  if (!list.some((m) => m.model_id === model))
    fail(`Model ${model} (ELEVENLABS_MODEL) is not available on this account`);
  else if (!ukrainian.includes(model))
    console.log(`! ${model} does not list Ukrainian; consider one of the above`);
} else if (models.status === 401) {
  fail(`Key rejected or no "Models" permission (401): ${String(models.body).slice(0, 200)}`);
} else {
  console.log(`! Could not list models (${models.status}); skipping the model check`);
}

// 2. Voices (needs "Voices: Read").
for (const p of PERSONAS) {
  const v = await get(`/v1/voices/${personaVoiceId(p, "elevenlabs")}`);
  if (v.status === 200) {
    const { name, category } = v.body as { name: string; category?: string };
    if (category && !["premade", "cloned", "generated"].includes(category)) {
      fail(`${p.names.uk}: "${name}" is a ${category} (library) voice: needs a paid plan for API use`);
    } else console.log(`✓ ${p.names.uk}: voice "${name}" (${category ?? "?"})`);
  } else if (v.status === 401) {
    console.log(`! No "Voices: Read" permission; skipping the voice list`);
    break;
  } else fail(`${p.names.uk}: voice ${personaVoiceId(p, "elevenlabs")} not found (${v.status})`);
}

// 3. Short samples: two by default (~250 credits), every persona with --all (~1500 credits).
await mkdir(OUT, { recursive: true });
const all = process.argv.includes("--all");
const LINES = {
  male: "Добрий вечір, колеги. Мені не сподобалось, як сьомий ухилився від питання. Виставляю гравця номер сім.",
  female: "Я мирна, і мені нічого приховувати. Третій, поясни, чому ти вчора голосував проти шерифа.",
};
const samples = all
  ? PERSONAS.map((persona) => ({ persona, text: LINES[persona.gender] }))
  : [
      {
        persona: PERSONAS.find((p) => p.gender === "male"),
        text: "Добрий вечір, колеги. Я уважно слухав сьомого гравця, і мені не сподобалось, як він ухилився від питання. Виставляю гравця номер сім.",
      },
      {
        persona: PERSONAS.find((p) => p.gender === "female"),
        text: "Я мирна, і мені нічого приховувати. Третій, ти вчора голосував проти шерифа. Поясни, будь ласка, чому.",
      },
    ];
for (const { persona, text } of samples) {
  if (!persona) continue;
  const res = await fetch(
    `${API}/v1/text-to-speech/${personaVoiceId(persona, "elevenlabs")}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ text, model_id: model, apply_text_normalization: "on" }),
    },
  );
  if (!res.ok) {
    fail(
      `Text to speech failed for ${persona.names.uk} (${res.status}): ${(await res.text()).slice(0, 300)}`,
    );
    continue;
  }
  const file = `${OUT}/${persona.id}-${model}.mp3`;
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
  console.log(`✓ Sample saved: ${file}`);
}

console.log(problems ? `\n${problems} problem(s) found.` : "\nElevenLabs is ready.");
process.exit(problems ? 1 : 0);
