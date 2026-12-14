"use client";

import { useEffect } from "react";
import { PcmStream, pcmRate, playPcm, startLead } from "@/client/audio/pcm-stream";
import type { Seat, StoredEvent } from "@/core";
import { type Snapshot, useGame, voiceGone } from "./store";
import { hostLine } from "./table";

const POLL_MS = 1000;
const HOST_LINE_MS = 2400;
const HUMAN_SPEECH_MS = 1500;
const PASS_MS = 700;
const CHAT_MS = 900;
/** How many upcoming clips to synthesize ahead (each takes local GPU time). */
const PREFETCH = 3;

const seenKey = (gameId: string) => `mafia:seen:${gameId}`;

function readingTime(text: string): number {
  return Math.min(20_000, Math.max(2000, (text.length / 14) * 1000));
}

/** Polls the server and presents new events one at a time, voicing AI speeches. */
export function useGameLoop(gameId: string) {
  useEffect(() => {
    const store = useGame.getState();
    store.reset(gameId);
    let stopped = false;
    let first = true;

    async function poll() {
      while (!stopped) {
        try {
          const { received, table } = useGame.getState();
          const res = await fetch(`/api/games/${gameId}?after=${received}`, { cache: "no-store" });
          if (res.status === 401) {
            window.location.href = "/login";
            return;
          }
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const snapshot = (await res.json()) as Snapshot;
          useGame.getState().receive(snapshot);
          if (first) {
            first = false;
            const seen = Number(localStorage.getItem(seenKey(gameId)) ?? 0);
            if (seen > 0) useGame.getState().fastForward(seen);
          }
          if (table.winner && useGame.getState().queue.length === 0) return;
        } catch (error) {
          useGame.getState().setError(String(error));
        }
        await sleep(POLL_MS);
      }
    }

    void poll();
    return () => {
      stopped = true;
    };
  }, [gameId]);
}

/** Runs the presentation loop once the player has joined. */
export function usePresenter(gameId: string) {
  const joined = useGame((s) => s.joined);

  useEffect(() => {
    if (!joined) return;
    let stopped = false;
    const audio = new AudioCache(gameId);
    const video = new VideoCache(gameId);
    audio.setMuted(useGame.getState().muted);
    const unsubscribe = useGame.subscribe((s) => {
      audio.setMuted(s.muted);
      video.setMuted(s.muted);
    });

    async function run() {
      while (!stopped) {
        const { queue } = useGame.getState();
        if (queue.length === 0) {
          await sleep(150);
          continue;
        }
        const upcoming = upcomingVoiced(queue);
        video.prefetch(upcoming.filter(talks));
        audio.prefetch(upcoming.filter((e) => !talks(e)).map((e) => e.seq));
        const event = useGame.getState().present();
        if (!event) continue;
        localStorage.setItem(seenKey(gameId), String(event.seq));
        await dwell(event, audio, video, () => stopped);
      }
    }

    void run();
    return () => {
      stopped = true;
      unsubscribe();
      audio.dispose();
      video.dispose();
    };
  }, [gameId, joined]);
}

/** Skips the current speech or host line. */
export const skipCurrent = () => window.dispatchEvent(new Event("mafia:skip"));

/** Events that get a voice: AI speeches and the host's lines. */
function voiced(event: StoredEvent): boolean {
  const { players, you } = useGame.getState();
  if (event.type === "speechGiven") {
    const agent = players.find((p) => p.seat === event.payload.seat)?.voiceId;
    return Boolean(event.payload.text) && Boolean(agent) && event.payload.seat !== you;
  }
  return hostLine(event) !== null;
}

const voiceOn = () => {
  const { voice, muted, voiceIssue } = useGame.getState();
  return voice && !muted && !voiceGone(voiceIssue);
};

function upcomingVoiced(queue: readonly StoredEvent[]): StoredEvent[] {
  if (!voiceOn()) return [];
  return queue.filter(voiced).slice(0, PREFETCH);
}

/** An AI speech by a player with a face: it comes as a talking video rather than audio alone. */
function talks(event: StoredEvent): boolean {
  const { players, avatar, avatarGone } = useGame.getState();
  if (!avatar || avatarGone || event.type !== "speechGiven") return false;
  return Boolean(players.find((p) => p.seat === event.payload.seat)?.face);
}

async function dwell(
  event: StoredEvent,
  audio: AudioCache,
  video: VideoCache,
  stopped: () => boolean,
): Promise<void> {
  const { you } = useGame.getState();
  const fallback = () => {
    if (event.type === "speechGiven") {
      const { text, seat } = event.payload;
      if (!text) return PASS_MS;
      return seat === you ? HUMAN_SPEECH_MS : readingTime(text);
    }
    if (event.type === "chatMessageSent") return CHAT_MS;
    return hostLine(event) ? HOST_LINE_MS : 0;
  };
  if (event.type !== "gameOver" && voiced(event) && voiceOn() && !stopped()) {
    const text = event.type === "speechGiven" ? event.payload.text : "";
    const label = event.type === "speechGiven" ? `#${event.payload.seat}` : "host";
    if (event.type === "speechGiven" && talks(event) && (await video.play(event.seq, event.payload.seat)))
      return;
    if (await audio.play(event.seq, text, label)) return;
  }
  const ms = fallback();
  if (ms) return wait(ms);
}

/** Waits `ms`, or less if the player skips. */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("mafia:skip", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener("mafia:skip", done);
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Clip = { kind: "file"; url: string } | { kind: "stream"; stream: PcmStream };

function voiceError(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("error" in value)) return null;
  return typeof value.error === "string" ? value.error : null;
}

/**
 * Voice clips, synthesized by the server on request and fetched a little ahead. Engines that stream
 * send raw PCM that plays while it is generated; others send a whole file, fetched as a blob (not
 * plain <audio src>) so that errors such as "out of credits" or "the voice server is down" can be
 * told apart.
 */
class AudioCache {
  private readonly clips = new Map<number, Promise<Clip | null>>();
  private readonly controller = new AbortController();
  private readonly context = new AudioContext();
  private readonly output = this.context.createGain();
  private current: HTMLAudioElement | null = null;

  constructor(private readonly gameId: string) {
    this.output.connect(this.context.destination);
  }

  private clip(seq: number): Promise<Clip | null> {
    let clip = this.clips.get(seq);
    if (!clip) {
      clip = this.load(seq);
      this.clips.set(seq, clip);
    }
    return clip;
  }

  private async load(seq: number): Promise<Clip | null> {
    try {
      const res = await fetch(`/api/games/${this.gameId}/voice/${seq}?format=stream`, {
        signal: this.controller.signal,
      });
      if (!res.ok) {
        const error = voiceError(await res.json().catch(() => null));
        if (error === "quota" || error === "offline") useGame.getState().setVoiceIssue(error);
        else if (res.status !== 404) useGame.getState().setVoiceIssue("failed");
        return null;
      }
      const rate = pcmRate(res.headers.get("content-type"));
      if (rate) return { kind: "stream", stream: new PcmStream(res, rate) };
      return { kind: "file", url: URL.createObjectURL(await res.blob()) };
    } catch {
      return null;
    }
  }

  setMuted(muted: boolean) {
    this.output.gain.value = muted ? 0 : 1;
    if (this.current) this.current.muted = muted;
  }

  prefetch(seqs: number[]) {
    for (const seq of seqs) void this.clip(seq);
  }

  /**
   * Resolves true when the clip played to the end (or was skipped), false if it could not play.
   * `text` sizes the buffer a streamed clip waits for before it starts.
   */
  async play(seq: number, text: string, label: string): Promise<boolean> {
    const presented = performance.now();
    const clip = await this.clip(seq);
    this.clips.delete(seq);
    if (!clip) return false;
    if (clip.kind === "file") return this.playFile(clip.url);
    return this.playStream(clip.stream, startLead(text), (firstSound) => {
      // Diagnostics for slow starts: how long the table sat silent before this clip was heard.
      const waited = (performance.now() - presented) / 1000;
      if (waited > 2) {
        console.info(
          `[voice] ${label} seq ${seq}: silent for ${waited.toFixed(1)} s (stream buffered ${firstSound.toFixed(1)} s, lead ${startLead(text).toFixed(1)} s, ${this.clips.size} clips queued)`,
        );
      }
    });
  }

  private async playStream(
    stream: PcmStream,
    lead: number,
    onFirstSound: (s: number) => void,
  ): Promise<boolean> {
    const playback = playPcm(this.context, this.output, stream, lead);
    void playback.firstSoundAfter.then(onFirstSound);
    const onSkip = () => playback.stop();
    window.addEventListener("mafia:skip", onSkip);
    const ok = await playback.finished;
    window.removeEventListener("mafia:skip", onSkip);
    return ok;
  }

  private playFile(url: string): Promise<boolean> {
    const el = new Audio(url);
    el.playbackRate = useGame.getState().voiceRate;
    el.muted = useGame.getState().muted;
    this.current = el;
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        el.removeEventListener("ended", onEnded);
        el.removeEventListener("error", onError);
        window.removeEventListener("mafia:skip", onSkip);
        URL.revokeObjectURL(url);
        this.current = null;
        resolve(ok);
      };
      const onEnded = () => finish(true);
      const onError = () => finish(false);
      const onSkip = () => {
        el.pause();
        finish(true);
      };
      el.addEventListener("ended", onEnded);
      el.addEventListener("error", onError);
      window.addEventListener("mafia:skip", onSkip);
      el.play().catch(() => finish(false));
    });
  }

  dispose() {
    this.controller.abort();
    this.current?.pause();
    for (const clip of this.clips.values()) {
      void clip.then((loaded) => {
        if (loaded?.kind === "file") URL.revokeObjectURL(loaded.url);
        if (loaded?.kind === "stream") loaded.stream.cancel();
      });
    }
    this.clips.clear();
    void this.context.close();
  }
}

/**
 * Talking videos (mp4 with the speech's audio), rendered by the server's face service and fetched a
 * few speeches ahead. While one plays, the speaker's tile shows it over their idle loop. Any failure
 * falls back to the voice alone; a face service that is down turns videos off for the session.
 */
class VideoCache {
  private readonly clips = new Map<number, Promise<string | null>>();
  private readonly controller = new AbortController();
  private current: HTMLVideoElement | null = null;

  constructor(private readonly gameId: string) {}

  private clip(seq: number): Promise<string | null> {
    let clip = this.clips.get(seq);
    if (!clip) {
      clip = this.load(seq);
      this.clips.set(seq, clip);
    }
    return clip;
  }

  private async load(seq: number): Promise<string | null> {
    try {
      const res = await fetch(`/api/games/${this.gameId}/video/${seq}`, { signal: this.controller.signal });
      if (!res.ok) {
        const error = voiceError(await res.json().catch(() => null));
        if (error === "quota") useGame.getState().setVoiceIssue("quota");
        else if (error === "offline" || res.status === 503) useGame.getState().setAvatarGone();
        return null;
      }
      return URL.createObjectURL(await res.blob());
    } catch {
      return null;
    }
  }

  prefetch(events: StoredEvent[]) {
    for (const event of events) void this.clip(event.seq);
  }

  setMuted(muted: boolean) {
    if (this.current) this.current.muted = muted;
  }

  /** Resolves true when the video played to the end (or was skipped), false if it could not play. */
  async play(seq: number, seat: Seat): Promise<boolean> {
    const url = await this.clip(seq);
    this.clips.delete(seq);
    if (!url) return false;
    const { muted, voiceRate } = useGame.getState();
    const el = document.createElement("video");
    el.src = url;
    el.playsInline = true;
    el.muted = muted;
    el.playbackRate = voiceRate;
    this.current = el;
    useGame.getState().setTalking({ seat, video: el });
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        el.removeEventListener("ended", onEnded);
        el.removeEventListener("error", onError);
        window.removeEventListener("mafia:skip", onSkip);
        el.pause();
        if (useGame.getState().talking?.video === el) useGame.getState().setTalking(null);
        URL.revokeObjectURL(url);
        this.current = null;
        resolve(ok);
      };
      const onEnded = () => finish(true);
      const onError = () => finish(false);
      const onSkip = () => finish(true);
      el.addEventListener("ended", onEnded);
      el.addEventListener("error", onError);
      window.addEventListener("mafia:skip", onSkip);
      el.play().catch(() => finish(false));
    });
  }

  dispose() {
    this.controller.abort();
    this.current?.pause();
    useGame.getState().setTalking(null);
    for (const clip of this.clips.values()) void clip.then((url) => url && URL.revokeObjectURL(url));
    this.clips.clear();
  }
}
