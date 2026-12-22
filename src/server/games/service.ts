import { createTranslator } from "next-intl";
import {
  DEFAULT_GAME_CONFIG,
  dealRoles,
  defaultAction,
  type GameConfig,
  type GameEvent,
  type GameState,
  groupTarget,
  isAlive,
  type PlayerAction,
  type RoleId,
  replay,
  roleOf,
  type Seat,
  type SeatView,
  type StoredEvent,
  seatView,
  seatVisibility,
  startGame,
  submitAction,
  viewerFor,
  visibleEvents,
} from "@/core";
import { createRng, shuffle } from "@/core/rng";
import { appLocale } from "@/i18n/locale";
import { messagesFor } from "@/i18n/messages";
import { hostLine, spokenHostText } from "@/lib/host-line";
import { type AgentBrain, type AgentDecision, getBrain, ScriptedBrain } from "../agents/brain";
import { PERSONAS, personaById, personaVoiceId } from "../agents/personas";
import type { AgentContext, AgentTask, TablePlayer } from "../agents/prompt";
import { avatarConfigured, idleUrl, personasWithFaces, warmAvatar } from "../avatar";
import {
  appendGameEvents,
  ConcurrencyError,
  createGameRecord,
  type LoadedGame,
  loadGame,
  type SeatRecord,
  userName,
} from "../db/games";
import { sttProvider } from "../stt";
import { type VoiceProvider, voicePlaybackRate, voiceProvider } from "../voice";

// ---------------------------------------------------------------------------
// Public API

/** `role`: the role the player wants; a random one when omitted. */
export async function createGame(userId: string, role?: RoleId): Promise<string> {
  const config: GameConfig = { ...DEFAULT_GAME_CONFIG, locale: appLocale() };
  const seed = Math.floor(Math.random() * 2 ** 31);
  const roles = dealRoles(config, seed);
  const events = startGame({ config, seed, roles });
  const state = replay(events);

  const random = createRng(seed ^ 0x5bd1e995);
  const seatsWithRole = roles.flatMap((r, i) => (r === role ? [i + 1] : []));
  const humanSeat = seatsWithRole.length
    ? (seatsWithRole[Math.floor(random() * seatsWithRole.length)] as Seat)
    : 1 + Math.floor(random() * config.playerCount);
  // Personas with a face (an idle loop) sit at the table first; the rest fill the empty seats.
  const faces = await personasWithFaces();
  const shuffled = shuffle(PERSONAS, random);
  const personas = [...shuffled.filter((p) => faces.has(p.id)), ...shuffled.filter((p) => !faces.has(p.id))];
  if (personas.length < config.playerCount - 1) throw new Error("Not enough personas for this table");

  const agentPersonas = [...personas];
  const seats: SeatRecord[] = state.seats.map((s): SeatRecord => {
    if (s.seat === humanSeat) return { seat: s.seat, role: s.role, controller: "human", userId };
    const persona = agentPersonas.shift();
    if (!persona) throw new Error("Not enough personas");
    return { seat: s.seat, role: s.role, controller: "agent", personaId: persona.id };
  });

  return createGameRecord({ ownerId: userId, config, seats, events });
}

export interface PlayerInfo {
  seat: Seat;
  name: string;
  /** Present for AI players with a face: their idle loop (talking video comes per speech). */
  face: string | null;
  voiceId: string | null;
}

export interface GameSnapshot {
  gameId: string;
  you: Seat;
  players: PlayerInfo[];
  view: SeatView;
  /** Events visible to you with seq greater than `after`. */
  events: StoredEvent[];
  lastSeq: number;
  /** Speech audio is available (a voice provider is configured). */
  voice: boolean;
  /** Playback speed for voice clips. */
  voiceRate: number;
  /** Dictation goes through the server's speech-to-text engine (otherwise the browser's own). */
  stt: boolean;
  /** AI speeches come as talking videos (`/api/games/:id/video/:seq`) for players with a face. */
  avatar: boolean;
  /** Those videos stream while they are made (they start ~3 s after they are asked for). */
  liveVideo: boolean;
}

export async function getSnapshot(gameId: string, userId: string, after = 0): Promise<GameSnapshot | null> {
  const loaded = await loadGame(gameId, userId);
  if (!loaded) return null;
  const you = humanSeatOf(loaded, userId);
  const state = replay(loaded.events);
  const events = visibleEvents(loaded.events, viewerFor(state, you)).filter(
    (e) => e.seq > after && e.type !== "agentNote",
  );
  if (hasAgentWork(loaded, state)) kickAgents(gameId);

  const names = await tableNames(loaded);
  const voice = voiceProvider();
  const faces = await personasWithFaces();
  const avatar = voice !== null && avatarConfigured();
  // Someone is watching a live game: keep a face container up (at most one call a minute in all).
  if (avatar && loaded.game.status === "active" && !state.winner)
    warmAvatar({ gameId, lastSeq: lastSeq(loaded) });
  return {
    gameId,
    you,
    players: loaded.seats.map((s) => {
      const persona = s.controller === "agent" ? personaById(s.personaId) : undefined;
      return {
        seat: s.seat,
        name: names.find((n) => n.seat === s.seat)?.name ?? `#${s.seat}`,
        face: persona && faces.has(persona.id) ? idleUrl(persona.id) : null,
        voiceId: persona && voice ? personaVoiceId(persona, voice.id) : null,
      };
    }),
    view: seatView(state, you),
    voice: voice !== null,
    voiceRate: voicePlaybackRate(),
    stt: sttProvider() !== null,
    avatar,
    liveVideo: avatar && voice?.id === "llama",
    events,
    lastSeq: lastSeq(loaded),
  };
}

export class GameNotFoundError extends Error {}

/** Applies the human's input; returns an error message for invalid input. */
export async function submitHumanAction(
  gameId: string,
  userId: string,
  action: PlayerAction,
): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const loaded = await loadGame(gameId, userId);
    if (!loaded) throw new GameNotFoundError(gameId);
    const seat = humanSeatOf(loaded, userId);
    const state = replay(loaded.events);
    const result = submitAction(state, seat, action);
    if (!result.ok) return result.error;
    try {
      await appendGameEvents(gameId, lastSeq(loaded), result.events, result.state.winner);
      kickAgents(gameId);
      return null;
    } catch (error) {
      if (!(error instanceof ConcurrencyError)) throw error;
    }
  }
  throw new Error("Could not apply the action: the game is too busy");
}

// ---------------------------------------------------------------------------
// Agent runner: one per game per process; repeats until only humans are awaited.

interface RunnerState {
  running: boolean;
  dirty: boolean;
}

declare global {
  var __mafiaRunners: Map<string, RunnerState> | undefined;
}
globalThis.__mafiaRunners ??= new Map();
const runners: Map<string, RunnerState> = globalThis.__mafiaRunners;

export function kickAgents(gameId: string): void {
  const runner = runners.get(gameId) ?? { running: false, dirty: false };
  runners.set(gameId, runner);
  runner.dirty = true;
  if (runner.running) return;
  runner.running = true;
  void (async () => {
    try {
      while (runner.dirty) {
        runner.dirty = false;
        while (await agentStep(gameId)) runner.dirty = false;
      }
    } catch (error) {
      console.error(`[agents] game ${gameId} stopped:`, error);
    } finally {
      runner.running = false;
      runners.delete(gameId);
    }
  })();
}

const brain: () => AgentBrain = getBrain;
const scripted = new ScriptedBrain();

interface PlannedTask {
  seat: Seat;
  task: AgentTask;
}

/** Runs one batch of agent decisions. Returns false when there is nothing for agents to do. */
async function agentStep(gameId: string): Promise<boolean> {
  const loaded = await loadGame(gameId);
  if (loaded?.game.status !== "active") return false;
  const state = replay(loaded.events);
  if (state.winner) return false;

  const tasks = plannedTasks(loaded, state);
  if (tasks.length === 0) return false;

  const players = await tableNames(loaded);
  const decisions = await Promise.all(
    tasks.map(async (t) => ({ ...t, decision: await decideSafely(loaded, state, players, t) })),
  );

  // Apply against the freshest state; another writer (the human) may have moved first.
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = attempt === 0 ? loaded : await loadGame(gameId);
    if (!current) return false;
    const { events, state: next } = applyDecisions(replay(current.events), decisions);
    if (events.length === 0) return true;
    try {
      await appendGameEvents(gameId, lastSeq(current), events, next.winner);
      return true;
    } catch (error) {
      if (!(error instanceof ConcurrencyError)) throw error;
    }
  }
  throw new Error("Could not append agent decisions");
}

function agentSeats(loaded: LoadedGame): Set<Seat> {
  return new Set(loaded.seats.filter((s) => s.controller === "agent").map((s) => s.seat));
}

function hasAgentWork(loaded: LoadedGame, state: GameState): boolean {
  return !state.winner && plannedTasks(loaded, state).length > 0;
}

function plannedTasks(loaded: LoadedGame, state: GameState): PlannedTask[] {
  const agents = agentSeats(loaded);
  return state.awaiting
    .filter((r) => agents.has(r.seat))
    .map((request) => ({ seat: request.seat, task: { kind: "request", request } }));
}

/** The mafia leader's (first in the chat order) latest proposed target, if still in the game. */
function leaderProposal(state: GameState): Seat | null {
  const chat = state.chats.mafia;
  const leader = chat?.order[0];
  const target = leader === undefined ? null : (chat?.latest[leader]?.target ?? null);
  return target !== null && isAlive(state, target) ? target : null;
}

async function decideSafely(
  loaded: LoadedGame,
  state: GameState,
  players: TablePlayer[],
  { seat, task }: PlannedTask,
): Promise<AgentDecision> {
  if (task.request.kind === "shot") {
    // Agents shoot whomever the mafia agreed on in the night chat, else the leader's last proposal.
    // A lone mafioso has no chat (nobody to talk to) and decides alone below.
    const target = groupTarget(state, "mafia") ?? leaderProposal(state);
    if (target !== null) return { action: { kind: "shot", target }, notes: null };
  }

  const record = loaded.seats.find((s) => s.seat === seat);
  const persona = record?.controller === "agent" ? personaById(record.personaId) : undefined;
  if (!persona) throw new Error(`No persona for seat ${seat}`);

  const ctx: AgentContext = {
    seat,
    role: roleOf(state, seat),
    persona,
    config: state.config,
    players,
    voiceCues: voiceProvider()?.inlineCues ?? false,
  };
  const viewer = viewerFor(state, seat);
  const seen = visibleEvents(loaded.events, viewer);
  const notes =
    [...seen].reverse().find((e): e is Extract<StoredEvent, { type: "agentNote" }> => e.type === "agentNote")
      ?.payload.text ?? null;
  const input = {
    ctx,
    task,
    state,
    events: seen.filter((e) => e.type !== "agentNote"),
    notes,
  };

  // Claude can be briefly overloaded or rate-limited (many agents start at once); back off and retry
  // before falling back to the scripted lines, which sound generic.
  const delays = [0, 2000, 6000, 15000];
  for (const [i, delay] of delays.entries()) {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    try {
      return await brain().decide(input);
    } catch (error) {
      console.error(`[agents] seat ${seat} (${persona.id}) attempt ${i + 1} failed:`, error);
    }
  }
  console.error(`[agents] seat ${seat} (${persona.id}) falls back to the scripted brain`);
  return scripted.decide(input);
}

function applyDecisions(
  initial: GameState,
  decisions: (PlannedTask & { decision: AgentDecision })[],
): { events: GameEvent[]; state: GameState } {
  let state = initial;
  const events: GameEvent[] = [];
  const push = (r: { ok: true; events: GameEvent[]; state: GameState }) => {
    events.push(...r.events);
    state = r.state;
  };

  for (const { seat, task, decision } of decisions) {
    const pending = state.awaiting.find((r) => r.seat === seat && r.kind === task.request.kind);
    if (!pending) continue; // already answered or no longer relevant
    let result = submitAction(state, seat, decision.action ?? defaultAction(pending));
    if (!result.ok) result = submitAction(state, seat, defaultAction(pending));
    if (result.ok) push(result);

    if (decision.notes?.trim()) {
      const note: GameEvent = {
        type: "agentNote",
        visibility: seatVisibility(seat),
        payload: { seat, text: decision.notes.trim() },
      };
      events.push(note);
    }
  }
  // Notes do not change the state, so `state` stays consistent with `events`.
  return { events, state };
}

// ---------------------------------------------------------------------------
// Helpers

function humanSeatOf(loaded: LoadedGame, userId: string): Seat {
  const seat = loaded.seats.find((s) => s.controller === "human" && s.userId === userId)?.seat;
  if (seat === undefined) throw new GameNotFoundError(loaded.game.id);
  return seat;
}

function lastSeq(loaded: LoadedGame): number {
  return loaded.events.at(-1)?.seq ?? 0;
}

const nameCache = new Map<string, string>();

async function tableNames(loaded: LoadedGame): Promise<TablePlayer[]> {
  const { locale } = loaded.game.config;
  return Promise.all(
    loaded.seats.map(async (s) => {
      if (s.controller === "agent")
        return { seat: s.seat, name: personaById(s.personaId)?.names[locale] ?? `#${s.seat}` };
      let name = nameCache.get(s.userId);
      if (!name) {
        name = (await userName(s.userId)) ?? `#${s.seat}`;
        nameCache.set(s.userId, name);
      }
      return { seat: s.seat, name };
    }),
  );
}

// ---------------------------------------------------------------------------
// Speech audio

/** Terms players say a lot; Whisper spells them right more often when it sees them first. */
const STT_TERMS: Record<string, string> = {
  uk: "Мафія, дон, шериф, лікар, мирний, виставляю, голосування, червоний, чорний, перевірка.",
  ru: "Мафия, дон, шериф, доктор, мирный, выставляю, голосование, красный, чёрный, проверка.",
  en: "Mafia, Don, Sheriff, Doctor, civilian, nominate, vote, red, black, check.",
};

/** The language and vocabulary hint for transcribing the player's speech in this game. */
export async function transcriptionHint(
  gameId: string,
  userId: string,
): Promise<{ language: string; prompt: string } | null> {
  const loaded = await loadGame(gameId, userId);
  if (!loaded) return null;
  const locale = loaded.game.config.locale;
  const names = (await tableNames(loaded)).map((p) => p.name);
  return { language: locale, prompt: `${names.join(", ")}. ${STT_TERMS[locale] ?? ""}`.trim() };
}

export interface TextToVoice {
  text: string;
  voiceId: string;
  locale: string;
  /** The AI player speaking; absent for the host. */
  personaId?: string;
}

/**
 * What to voice for an event the user may see: an AI player's speech in their voice, or the
 * host's line in the host voice. Null for anything else.
 */
export async function voiceForUser(
  gameId: string,
  userId: string,
  seq: number,
  provider: VoiceProvider,
): Promise<TextToVoice | null> {
  const loaded = await loadGame(gameId, userId);
  if (!loaded) return null;
  const event = loaded.events.find((e) => e.seq === seq);
  if (!event) return null;
  const state = replay(loaded.events);
  if (visibleEvents([event], viewerFor(state, humanSeatOf(loaded, userId))).length === 0) return null;
  const locale = loaded.game.config.locale;

  if (event.type === "speechGiven") {
    if (!event.payload.text) return null;
    const record = loaded.seats.find((s) => s.seat === event.payload.seat);
    const persona = record?.controller === "agent" ? personaById(record.personaId) : undefined;
    return persona
      ? {
          text: event.payload.text,
          voiceId: personaVoiceId(persona, provider.id),
          locale,
          personaId: persona.id,
        }
      : null;
  }

  const line = hostLine(event);
  if (!line) return null;
  // Host keys are dynamic, so the translator is used untyped here.
  const t = createTranslator({ locale, messages: messagesFor(locale), namespace: "host" }) as unknown as (
    key: string,
    params?: Record<string, string | number>,
  ) => string;
  return { text: spokenHostText(t(line.key, line.params), locale), voiceId: provider.hostVoiceId(), locale };
}
