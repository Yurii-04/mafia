/**
 * Checks a local engine (VOICE_PROVIDER=s2 or llama): every persona and the host has a reference
 * clip, and timed samples are saved. Run: npm run voice:check (every voice with voice:check:all)
 */
import { mkdir, writeFile } from "node:fs/promises";
import { PERSONAS, personaVoiceId } from "../src/server/agents/personas.ts";
import { voiceProvider } from "../src/server/voice/index.ts";
import { referenceFor, voiceReferenceDir } from "../src/server/voice/references.ts";
import { decodeWav } from "../src/server/voice/wav.ts";

const OUT = ".voice-samples";
const provider = voiceProvider();
if (!provider || (provider.id !== "s2" && provider.id !== "llama")) {
  console.error("✗ VOICE_PROVIDER is not a configured local engine (s2 or llama); check its URL in .env");
  process.exit(1);
}

let problems = 0;
const fail = (msg: string) => {
  problems++;
  console.log(`✗ ${msg}`);
};

interface CheckedVoice {
  id: string;
  label: string;
  voiceId: string;
  gender: "male" | "female";
}

const voices: CheckedVoice[] = [
  { id: "host", label: "Host", voiceId: provider.hostVoiceId(), gender: "male" },
  ...PERSONAS.map((p) => ({
    id: p.id,
    label: p.names.ru,
    voiceId: personaVoiceId(p, provider.id),
    gender: p.gender,
  })),
];

for (const voice of voices) {
  const reference = await referenceFor(voice.voiceId);
  if (reference) {
    const transcript = reference.text ? "with transcript" : "no transcript: add .txt for closer cloning";
    console.log(`✓ ${voice.label}: ${voiceReferenceDir()}/${reference.name} (${transcript})`);
  } else fail(`${voice.label}: no ${voiceReferenceDir()}/${voice.voiceId}.wav|mp3 (random voice for now)`);
}

const LINES = {
  male: "Коллеги, вчера третий и пятый голосовали одинаково, а сегодня вдруг разошлись. Выставляю пятого.",
  female: "Я мирная, и мне нечего скрывать. Третий, объясни, пожалуйста, почему ты голосовал против шерифа.",
};
const all = process.argv.includes("--all");
const samples = all
  ? voices
  : voices.filter((v, i, list) => list.findIndex((o) => o.gender === v.gender) === i);

await mkdir(OUT, { recursive: true });
for (const voice of samples) {
  const started = performance.now();
  try {
    const audio = await provider.speak({
      text: LINES[voice.gender],
      voiceId: voice.voiceId,
      output: "playback",
      language: "ru",
    });
    const bytes =
      audio.body instanceof Uint8Array
        ? audio.body
        : new Uint8Array(await new Response(audio.body).arrayBuffer());
    const { sampleRate, samples: pcm } = decodeWav(bytes);
    const file = `${OUT}/${voice.id}-${provider.id}.wav`;
    await writeFile(file, bytes);
    const took = (performance.now() - started) / 1000;
    console.log(`✓ ${file}: ${(pcm.length / sampleRate).toFixed(1)} s of audio in ${took.toFixed(1)} s`);
  } catch (error) {
    fail(`${voice.label}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log(problems ? `\n${problems} problem(s) found.` : `\n${provider.id} is ready.`);
process.exit(problems ? 1 : 0);
