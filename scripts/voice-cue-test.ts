/**
 * Tests how reliably the llama.cpp S2-Pro engine acts on delivery cues: every cue the agents may use
 * is rendered in a few takes next to cue-less controls, measured, and written to an HTML report to
 * listen to. Run: node --env-file=.env scripts/voice-cue-test.ts [voiceId] [takes]
 */
import { mkdir, writeFile } from "node:fs/promises";
import { referenceFor } from "../src/server/voice/references.ts";
import { decodeWav } from "../src/server/voice/wav.ts";

const CUES = [
  "laughing",
  "chuckle",
  "sigh",
  "whisper",
  "pause",
  "short pause",
  "emphasis",
  "excited",
  "angry",
  "sad",
  "surprised",
  "clearing throat",
  "low voice",
  "volume up",
];
const BEFORE = "Я внимательно слушала всех за столом.";
const AFTER = "Третий сегодня говорит слишком уверенно, и мне это не нравится.";
const OUT = ".voice-samples/cues";

const base = process.env.LLAMA_TTS_URL;
if (!base) {
  console.error("✗ LLAMA_TTS_URL is not set in .env");
  process.exit(1);
}
const voiceId = process.argv[2] ?? "yulia";
const takes = Number(process.argv[3] ?? 3);
const reference = await referenceFor(voiceId);
if (!reference) console.log(`! No reference clip for "${voiceId}": a random voice per take`);

interface Metrics {
  seconds: number;
  /** Longest silence inside the phrase. */
  longestPause: number;
  /** Mean level of speech frames, dBFS. */
  level: number;
  /** Median zero-crossing rate of speech frames, crossings per second (higher when whispered). */
  zcr: number;
}

interface Take {
  cue: string | null;
  seed: number;
  file: string;
  metrics: Metrics;
}

async function synthesize(text: string, seed: number): Promise<Uint8Array> {
  const form = new FormData();
  form.set("input", text);
  form.set("response_format", "wav");
  form.set("seed", String(seed));
  form.set("n_predict", "1024");
  if (reference) {
    form.set("speaker_ref", reference.audio, reference.name);
    if (reference.text) form.set("speaker_ref_text", reference.text);
  }
  const res = await fetch(new URL("/tts", base), { method: "POST", body: form });
  if (!res.ok) throw new Error(`llama-server ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return new Uint8Array(await res.arrayBuffer());
}

function measure(bytes: Uint8Array): Metrics {
  const { sampleRate, samples } = decodeWav(bytes);
  const frame = Math.round(sampleRate * 0.02);
  const frames: { db: number; zcr: number }[] = [];
  for (let start = 0; start + frame <= samples.length; start += frame) {
    let energy = 0;
    let crossings = 0;
    for (let i = start; i < start + frame; i++) {
      const value = (samples[i] ?? 0) / 32768;
      energy += value * value;
      if (i > start && Math.sign(value) !== Math.sign((samples[i - 1] ?? 0) / 32768)) crossings++;
    }
    frames.push({ db: 10 * Math.log10(energy / frame + 1e-12), zcr: crossings * (sampleRate / frame) });
  }
  const peak = Math.max(...frames.map((f) => f.db));
  const speechFloor = peak - 35;
  const speech = frames.filter((f) => f.db > speechFloor);
  const firstSpeech = frames.findIndex((f) => f.db > speechFloor);
  const lastSpeech = frames.length - 1 - [...frames].reverse().findIndex((f) => f.db > speechFloor);

  let longest = 0;
  let run = 0;
  for (let i = firstSpeech; i <= lastSpeech; i++) {
    run = (frames[i]?.db ?? 0) > speechFloor ? 0 : run + 1;
    longest = Math.max(longest, run);
  }
  const zcrs = speech.map((f) => f.zcr).sort((a, b) => a - b);
  return {
    seconds: samples.length / sampleRate,
    longestPause: (longest * frame) / sampleRate,
    level: speech.reduce((sum, f) => sum + f.db, 0) / Math.max(1, speech.length),
    zcr: zcrs[Math.floor(zcrs.length / 2)] ?? 0,
  };
}

await mkdir(OUT, { recursive: true });
const results: Take[] = [];
const variants: (string | null)[] = [null, ...CUES];
for (const cue of variants) {
  for (let seed = 1; seed <= takes; seed++) {
    const text = cue ? `${BEFORE} [${cue}] ${AFTER}` : `${BEFORE} ${AFTER}`;
    const bytes = await synthesize(text, seed);
    const file = `${(cue ?? "control").replaceAll(" ", "-")}-${seed}.wav`;
    await writeFile(`${OUT}/${file}`, bytes);
    const metrics = measure(bytes);
    results.push({ cue, seed, file, metrics });
    console.log(
      `${(cue ?? "control").padEnd(16)} #${seed}  ${metrics.seconds.toFixed(1)} s  pause ${metrics.longestPause.toFixed(2)} s  level ${metrics.level.toFixed(1)} dB  zcr ${metrics.zcr.toFixed(0)}`,
    );
  }
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
const control = results.filter((r) => r.cue === null).map((r) => r.metrics);
const baseline: Metrics = {
  seconds: mean(control.map((m) => m.seconds)),
  longestPause: mean(control.map((m) => m.longestPause)),
  level: mean(control.map((m) => m.level)),
  zcr: mean(control.map((m) => m.zcr)),
};

const signed = (value: number, digits: number) => `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;
const rows = variants
  .map((cue) => {
    const group = results.filter((r) => r.cue === cue);
    const avg = (pick: (m: Metrics) => number) => mean(group.map((r) => pick(r.metrics)));
    const players = group
      .map(
        (r) =>
          `<div class="take"><audio controls preload="none" src="${r.file}"></audio><label><input type="checkbox" data-cue="${cue ?? "control"}"> works</label></div>`,
      )
      .join("");
    return `<tr><th>${cue ? `[${cue}]` : "control (no cue)"}</th>
      <td>${signed(avg((m) => m.seconds) - baseline.seconds, 2)} s</td>
      <td>${avg((m) => m.longestPause).toFixed(2)} s</td>
      <td>${signed(avg((m) => m.level) - baseline.level, 1)} dB</td>
      <td>${signed(avg((m) => m.zcr) - baseline.zcr, 0)}</td>
      <td>${players}</td></tr>`;
  })
  .join("\n");

await writeFile(
  `${OUT}/index.html`,
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Voice cue test</title>
<style>
  :root { color-scheme: light dark; --bg: #fff; --fg: #1f1f1f; --muted: #666; --line: #ddd; }
  @media (prefers-color-scheme: dark) { :root { --bg: #202124; --fg: #e8eaed; --muted: #9aa0a6; --line: #3c4043; } }
  body { font: 14px/1.4 system-ui, sans-serif; background: var(--bg); color: var(--fg); margin: 24px; }
  table { border-collapse: collapse; } th, td { border-bottom: 1px solid var(--line); padding: 8px; text-align: left; vertical-align: top; }
  .take { display: flex; align-items: center; gap: 8px; margin: 2px 0; } audio { height: 32px; }
  p { color: var(--muted); max-width: 70ch; }
</style></head><body>
<h1>Voice cue test: ${voiceId}</h1>
<p>Phrase: "${BEFORE} [cue] ${AFTER}". ${takes} takes per cue (seeds 1–${takes}); deltas are against the
control takes. Longest pause: the longest silence inside the phrase. Level: mean loudness of speech.
ZCR: zero crossings per second, it rises when speech is whispered.</p>
<table><tr><th>Cue</th><th>Δ length</th><th>Longest pause</th><th>Δ level</th><th>Δ ZCR</th><th>Takes</th></tr>
${rows}
</table>
<p><button id="copy">Copy what works</button> <span id="out"></span></p>
<script>
document.getElementById("copy").onclick = () => {
  const counts = {};
  for (const box of document.querySelectorAll("input[data-cue]")) {
    counts[box.dataset.cue] ??= 0;
    if (box.checked) counts[box.dataset.cue]++;
  }
  const text = Object.entries(counts).map(([cue, n]) => cue + ": " + n + "/${takes}").join(", ");
  navigator.clipboard.writeText(text).catch(() => {});
  document.getElementById("out").textContent = text;
};
</script>
</body></html>
`,
);
console.log(`\nReport: ${OUT}/index.html`);
