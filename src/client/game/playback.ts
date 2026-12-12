"use client";

import { useEffect } from "react";
import type { StoredEvent } from "@/core";
import { type Snapshot, useGame } from "./store";
import { hostLine } from "./table";

const POLL_MS = 1000;
const HOST_LINE_MS = 2400;
const HUMAN_SPEECH_MS = 1500;
const PASS_MS = 700;
const CHAT_MS = 900;
/** How many upcoming clips to synthesize ahead (each costs ElevenLabs credits). */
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
    const unsubscribe = useGame.subscribe((s) => audio.setMuted(s.muted));

    async function run() {
      while (!stopped) {
        const { queue } = useGame.getState();
        if (queue.length === 0) {
          await sleep(150);
          continue;
        }
        audio.prefetch(upcomingVoiced(queue));
        const event = useGame.getState().present();
        if (!event) continue;
        localStorage.setItem(seenKey(gameId), String(event.seq));
        await dwell(event, audio, () => stopped);
      }
    }

    void run();
    return () => {
      stopped = true;
      unsubscribe();
      audio.dispose();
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
  return voice && !muted && voiceIssue !== "quota";
};

function upcomingVoiced(queue: readonly StoredEvent[]): number[] {
  if (!voiceOn()) return [];
  return queue
    .filter(voiced)
    .slice(0, PREFETCH)
    .map((e) => e.seq);
}

async function dwell(event: StoredEvent, audio: AudioCache, stopped: () => boolean): Promise<void> {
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
    if (await audio.play(event.seq)) return;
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

/**
 * Voice clips, synthesized by the server on request and fetched a little ahead. Fetched as blobs
 * (not plain <audio src>) so that errors such as "out of ElevenLabs credits" can be told apart.
 */
class AudioCache {
  private readonly clips = new Map<number, Promise<string | null>>();
  private current: HTMLAudioElement | null = null;
  private readonly controller = new AbortController();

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
      const res = await fetch(`/api/games/${this.gameId}/voice/${seq}?format=mp3`, {
        signal: this.controller.signal,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (body.error === "quota") useGame.getState().setVoiceIssue("quota");
        else if (res.status !== 404) useGame.getState().setVoiceIssue("failed");
        return null;
      }
      return URL.createObjectURL(await res.blob());
    } catch {
      return null;
    }
  }

  setMuted(muted: boolean) {
    if (this.current) this.current.muted = muted;
  }

  prefetch(seqs: number[]) {
    for (const seq of seqs) void this.clip(seq);
  }

  /** Resolves true when the clip played to the end (or was skipped), false if it could not play. */
  async play(seq: number): Promise<boolean> {
    const url = await this.clip(seq);
    this.clips.delete(seq);
    if (!url) return false;
    const el = new Audio(url);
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
    for (const clip of this.clips.values()) void clip.then((url) => url && URL.revokeObjectURL(url));
    this.clips.clear();
  }
}
