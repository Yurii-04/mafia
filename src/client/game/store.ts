import { create } from "zustand";
import type { Seat, SeatView, StoredEvent } from "@/core";
import { applyToTable, EMPTY_TABLE, type TableState } from "./table";

export type VoiceIssue = "quota" | "offline" | "failed";

/** Out of credits or the voice server is down: no point asking for more clips this session. */
export const voiceGone = (issue: VoiceIssue | null) => issue === "quota" || issue === "offline";

export interface PlayerInfo {
  seat: Seat;
  name: string;
  /** Idle loop of an AI player's face; null shows the letter avatar. */
  face: string | null;
  voiceId: string | null;
}

export interface Snapshot {
  gameId: string;
  you: Seat;
  players: PlayerInfo[];
  view: SeatView;
  events: StoredEvent[];
  lastSeq: number;
  voice: boolean;
  voiceRate: number;
  stt: boolean;
  avatar: boolean;
  liveVideo: boolean;
}

interface GameStore {
  gameId: string | null;
  you: Seat | null;
  players: PlayerInfo[];
  /** Latest server view: requests, who we are waiting for. Ahead of what has been presented. */
  view: SeatView | null;
  voice: boolean;
  voiceRate: number;
  /** Dictation goes through the server's speech-to-text engine. */
  stt: boolean;
  /** AI speeches come as talking videos for players with a face. */
  avatar: boolean;
  /** Those videos stream while they are made, so they are worth waiting a few seconds for. */
  liveVideo: boolean;
  /** The face service failed this session: speeches are voice-only from now on. */
  avatarGone: boolean;
  /** The speech video playing now, shown over the speaker's idle loop. */
  talking: { seat: Seat; video: HTMLVideoElement } | null;
  /** Received from the server, not yet presented. */
  queue: StoredEvent[];
  /** Highest seq received. */
  received: number;
  /** What the player has seen so far. */
  table: TableState;
  /** The player clicked "join" (also unlocks audio). */
  joined: boolean;
  captions: boolean;
  muted: boolean;
  error: string | null;
  /**
   * Voice trouble seen this session: out of credits or the voice server unreachable (both turn the
   * voice off for good), or synthesis failing.
   */
  voiceIssue: VoiceIssue | null;
  /** Target picking on the table: which tiles can be chosen and the current choice. */
  pick: { allowed: Seat[]; selected: Seat | null } | null;

  reset(gameId: string): void;
  receive(snapshot: Snapshot): void;
  /** Applies events instantly (history the player has already seen). */
  fastForward(uptoSeq: number): void;
  /** Applies the head of the queue. */
  present(): StoredEvent | null;
  join(): void;
  toggleCaptions(): void;
  toggleMuted(): void;
  setError(error: string | null): void;
  setVoiceIssue(issue: VoiceIssue): void;
  setAvatarGone(): void;
  setTalking(talking: { seat: Seat; video: HTMLVideoElement } | null): void;
  setPick(allowed: Seat[] | null, selected?: Seat | null): void;
  choose(seat: Seat | null): void;
}

export const useGame = create<GameStore>((set, get) => ({
  gameId: null,
  you: null,
  players: [],
  view: null,
  voice: false,
  voiceRate: 1,
  stt: false,
  avatar: false,
  liveVideo: false,
  avatarGone: false,
  talking: null,
  queue: [],
  received: 0,
  table: EMPTY_TABLE,
  joined: false,
  captions: true,
  muted: false,
  error: null,
  voiceIssue: null,
  pick: null,

  reset: (gameId) =>
    set({
      gameId,
      you: null,
      players: [],
      view: null,
      queue: [],
      received: 0,
      table: EMPTY_TABLE,
      joined: false,
      error: null,
      voiceIssue: null,
      avatarGone: false,
      talking: null,
      pick: null,
    }),

  receive: (s) => {
    const { received, queue } = get();
    const fresh = s.events.filter((e) => e.seq > received);
    set({
      you: s.you,
      players: s.players,
      view: s.view,
      voice: s.voice,
      voiceRate: s.voiceRate,
      stt: s.stt,
      avatar: s.avatar,
      liveVideo: s.liveVideo,
      queue: fresh.length ? [...queue, ...fresh] : queue,
      received: Math.max(received, s.lastSeq),
      error: null,
    });
  },

  fastForward: (uptoSeq) => {
    let { table, queue } = get();
    while (queue[0] && queue[0].seq <= uptoSeq) {
      table = applyToTable(table, queue[0]);
      queue = queue.slice(1);
    }
    set({ table: { ...table, speaker: null, caption: null, notice: null }, queue });
  },

  present: () => {
    const [head, ...rest] = get().queue;
    if (!head) return null;
    set({ table: applyToTable(get().table, head), queue: rest });
    return head;
  },

  join: () => set({ joined: true }),
  toggleCaptions: () => set((s) => ({ captions: !s.captions })),
  toggleMuted: () => set((s) => ({ muted: !s.muted })),
  setError: (error) => set({ error }),
  setVoiceIssue: (issue) => set((s) => (voiceGone(s.voiceIssue) ? {} : { voiceIssue: issue })),
  setAvatarGone: () => set({ avatarGone: true }),
  setTalking: (talking) => set({ talking }),
  setPick: (allowed, selected = null) => set({ pick: allowed ? { allowed, selected } : null }),
  choose: (seat) =>
    set((s) =>
      s.pick && (seat === null || s.pick.allowed.includes(seat))
        ? { pick: { ...s.pick, selected: seat } }
        : {},
    ),
}));

/** Your pending request, once everything received has been presented. */
export const selectMyRequest = (s: GameStore) =>
  s.queue.length === 0 && s.table.winner === null ? (s.view?.myRequests[0] ?? null) : null;
