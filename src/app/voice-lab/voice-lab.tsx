"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import * as z from "zod";
import { PcmStream, pcmRate, pcmStreamToWav, playPcm, startLead } from "@/client/audio/pcm-stream";
import { Button } from "@/components/ui/button";

export interface VoiceLabOption {
  voiceId: string;
  label: string;
  gender: "male" | "female" | null;
}

interface Clip {
  id: number;
  label: string;
  text: string;
  url: string;
  /** Seconds until the whole clip was there. */
  took: number;
  /** Seconds until the first sound, for streamed clips (already heard live, so no autoplay). */
  firstSound: number | null;
}

type Sample = "ukMale" | "ukFemale" | "ukHost" | "ruMale" | "ruFemale" | "ruHost";

const SAMPLES: readonly Sample[] = ["ukMale", "ukFemale", "ukHost", "ruMale", "ruFemale", "ruHost"];

const ErrorBody = z.object({ error: z.string().optional(), message: z.string().optional() }).catch({});

let nextClipId = 1;

export function VoiceLab({ voices, rate }: { voices: VoiceLabOption[]; rate: number }) {
  const t = useTranslations("voiceLab");
  const [text, setText] = useState(() => t("samples.ukMale"));
  const [voiceId, setVoiceId] = useState(voices[0]?.voiceId ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clips, setClips] = useState<Clip[]>([]);
  const context = useRef<AudioContext | null>(null);

  async function speak(voice: VoiceLabOption): Promise<boolean> {
    setBusy(voice.label);
    const started = performance.now();
    const res = await fetch("/api/voice-lab", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voiceId: voice.voiceId }),
    }).catch(() => null);

    if (!res?.ok) {
      const body = ErrorBody.parse(await res?.json().catch(() => ({})));
      setError(body.message ?? body.error ?? t("failed"));
      return false;
    }
    const rate = pcmRate(res.headers.get("content-type"));
    const heard = rate ? await playLive(new PcmStream(res, rate), started) : null;
    const url = URL.createObjectURL(heard ? heard.wav : await res.blob());
    const clip: Clip = {
      id: nextClipId++,
      label: voice.label,
      text,
      url,
      took: (performance.now() - started) / 1000,
      firstSound: heard?.firstSound ?? null,
    };
    setClips((current) => [clip, ...current]);
    return true;
  }

  async function playLive(stream: PcmStream, requestedAt: number) {
    context.current ??= new AudioContext();
    const playback = playPcm(context.current, context.current.destination, stream, startLead(text));
    const playStartedAt = performance.now();
    const firstSound = await Promise.race([playback.firstSoundAfter, playback.finished.then(() => 0)]);
    await playback.finished;
    return { wav: pcmStreamToWav(stream), firstSound: (playStartedAt - requestedAt) / 1000 + firstSound };
  }

  async function run(targets: VoiceLabOption[]) {
    setError(null);
    for (const voice of targets) {
      if (!(await speak(voice))) break;
    }
    setBusy(null);
  }

  const selected = voices.find((voice) => voice.voiceId === voiceId);

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-2xl bg-meet-surface p-5">
        <div className="flex flex-wrap gap-2">
          {SAMPLES.map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => setText(t(`samples.${sample}`))}
              className="rounded-full bg-white/10 px-3 py-1 text-xs hover:bg-white/15"
            >
              {t(`sampleLabels.${sample}`)}
            </button>
          ))}
        </div>
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={5}
          maxLength={1000}
          className="w-full resize-y rounded-xl bg-meet-bg p-3 text-sm outline-none focus:ring-2 focus:ring-meet-accent"
        />
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={voiceId}
            onChange={(event) => setVoiceId(event.target.value)}
            className="h-10 rounded-full bg-meet-bg px-4 text-sm"
          >
            {voices.map((voice) => (
              <option key={voice.voiceId} value={voice.voiceId}>
                {voice.label}
              </option>
            ))}
          </select>
          <Button
            onClick={() => selected && run([selected])}
            disabled={busy !== null || !text.trim() || !selected}
          >
            {t("speak")}
          </Button>
          <Button variant="secondary" onClick={() => run(voices)} disabled={busy !== null || !text.trim()}>
            {t("speakAll")}
          </Button>
        </div>
        {busy && <p className="text-sm text-meet-text-muted">{t("busy", { voice: busy })}</p>}
        {error && <p className="text-sm text-meet-danger">{error}</p>}
      </section>

      <section className="space-y-3">
        {clips.map((clip, index) => (
          <article key={clip.id} className="space-y-2 rounded-2xl bg-meet-surface p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">{clip.label}</span>
              <span className="text-meet-text-muted">
                {clip.firstSound !== null && `${t("firstSound", { seconds: clip.firstSound.toFixed(1) })} · `}
                {t("took", { seconds: clip.took.toFixed(1) })}
              </span>
            </div>
            <p className="line-clamp-2 text-xs text-meet-text-muted">{clip.text}</p>
            {/* biome-ignore lint/a11y/useMediaCaption: synthesized speech; the text is shown above. */}
            <audio
              src={clip.url}
              controls
              autoPlay={index === 0 && clip.firstSound === null}
              ref={(el) => {
                if (el) el.playbackRate = rate;
              }}
              className="w-full"
            />
          </article>
        ))}
      </section>
    </div>
  );
}
