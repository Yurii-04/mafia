/**
 * Russian bake-off clips in the game's own voices (VOICE_PROVIDER from .env), as 16 kHz mono wav in
 * inputs/audio/. Run from the repo root:
 *   node --env-file=.env experiments/avatar-bakeoff/make_audio.ts
 */
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { PERSONAS, personaVoiceId } from "../../src/server/agents/personas.ts";
import { voiceProvider } from "../../src/server/voice/index.ts";

const OUT = "experiments/avatar-bakeoff/inputs/audio";

const CLIPS = [
  // Many lip closures (м, п, б) and rounded vowels: the hardest case for lip sync.
  {
    name: "ru_bilabial",
    persona: "iryna",
    text: "Мама, папа и бабушка пообедали, а потом мы побежали по полю к большому мосту.",
  },
  // A typical table line, fast and argumentative.
  {
    name: "ru_debate",
    persona: "andriy",
    text: "Коллеги, вчера третий и пятый голосовали одинаково, а сегодня вдруг разошлись. Выставляю пятого!",
  },
  // Emotion: wide mouth, quick changes.
  {
    name: "ru_emotional",
    persona: "olena",
    text: "Да вы что, серьёзно? Я всю ночь спала, а вы меня в мафию записали! Ну уж нет, проверьте лучше седьмого.",
  },
];

const provider = voiceProvider();
if (!provider?.configured()) {
  console.error("✗ No configured VOICE_PROVIDER in .env");
  process.exit(1);
}
await mkdir(OUT, { recursive: true });

for (const clip of CLIPS) {
  const persona = PERSONAS.find((p) => p.id === clip.persona);
  if (!persona) throw new Error(`No persona ${clip.persona}`);
  const audio = await provider.speak({
    text: clip.text,
    voiceId: personaVoiceId(persona, provider.id),
    output: "playback",
    language: "ru",
  });
  const bytes =
    audio.body instanceof Uint8Array
      ? audio.body
      : new Uint8Array(await new Response(audio.body).arrayBuffer());
  const raw = `${OUT}/${clip.name}.src`;
  await writeFile(raw, bytes);
  execFileSync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-i",
    raw,
    "-ac",
    "1",
    "-ar",
    "16000",
    "-c:a",
    "pcm_s16le",
    `${OUT}/${clip.name}.wav`,
  ]);
  execFileSync("rm", [raw]);
  console.log(`✓ ${clip.name} (${persona.names.ru}, ${provider.id})`);
}
