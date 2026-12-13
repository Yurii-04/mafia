import type { GameConfig } from "./config";
import type { ActionKind, ActionRequest, GameEvent, Stage } from "./events";
import { type GroupId, inGroup, teamOf } from "./roles";
import type { RoleId, Seat, Team } from "./types";

export interface SeatState {
  seat: Seat;
  role: RoleId;
  alive: boolean;
}

/** One night group's conversation (the latest one per group is kept). */
export interface ChatState {
  round: number;
  order: Seat[];
  /** Messages sent so far. */
  sent: number;
  /** Each member's latest proposal. */
  latest: Record<Seat, { target: Seat | null; ready: boolean }>;
  /** Set when the chat is over. */
  outcome: { agreed: boolean; target: Seat | null } | null;
}

/** Full (server-side) game state. Derived only from the event log. */
export interface GameState {
  config: GameConfig;
  seats: SeatState[];
  stage: Stage;
  /** Requests the game is waiting for; the game moves on when this is empty. */
  awaiting: ActionRequest[];
  /** Seats still to speak in the current discussion / defense / last words. */
  speechQueue: Seat[];
  /** Today's nominees in nomination order. */
  nominees: Seat[];
  votes: Record<Seat, Seat | null>;
  eliminateAllVotes: Record<Seat, boolean>;
  shots: Record<Seat, Seat | null>;
  /** The Doctor's heals: tonight's, last night's (cannot repeat) and whether they healed themself. */
  heal: { tonight: Seat | null; lastNight: Seat | null; selfUsed: boolean };
  chats: Partial<Record<GroupId, ChatState>>;
  /** Open discussion: answers to the current hand raise. */
  hands: Record<Seat, boolean>;
  /** Open discussion: who has the floor in the current turn. */
  floor: Seat | null;
  /** Open discussion: replies per seat today. */
  talks: Record<Seat, number>;
  /** Open discussion: the latest reply today. */
  lastTalk: { seat: Seat; replyTo: Seat | null } | null;
  /** Who opened the most recent day (the next day starts one seat further). */
  firstSpeaker: Seat | null;
  winner: Team | null;
  /** Number of events applied. */
  version: number;
}

export function seatState(state: GameState, seat: Seat): SeatState | undefined {
  return state.seats[seat - 1];
}

export function isAlive(state: GameState, seat: Seat): boolean {
  return seatState(state, seat)?.alive === true;
}

export function livingSeats(state: GameState): Seat[] {
  return state.seats.filter((s) => s.alive).map((s) => s.seat);
}

export function livingWithRole(state: GameState, role: RoleId): Seat[] {
  return state.seats.filter((s) => s.alive && s.role === role).map((s) => s.seat);
}

export function livingOfTeam(state: GameState, team: Team): Seat[] {
  return state.seats.filter((s) => s.alive && teamOf(s.role) === team).map((s) => s.seat);
}

export function livingInGroup(state: GameState, group: GroupId): Seat[] {
  return state.seats.filter((s) => s.alive && inGroup(s.role, group)).map((s) => s.seat);
}

export function roleOf(state: GameState, seat: Seat): RoleId {
  const s = seatState(state, seat);
  if (!s) throw new Error(`No seat ${seat}`);
  return s.role;
}

/** Town wins when no mafia remain; mafia wins when it is at least as large as the town. */
export function checkWinner(state: GameState): Team | null {
  const mafia = livingOfTeam(state, "mafia").length;
  const town = livingOfTeam(state, "town").length;
  if (mafia === 0) return "town";
  if (mafia >= town) return "mafia";
  return null;
}

function fulfil(state: GameState, seat: Seat, kind: ActionKind): void {
  const index = state.awaiting.findIndex((r) => r.seat === seat && r.kind === kind);
  if (index === -1) throw new Error(`Event answers no pending ${kind} request of seat ${seat}`);
  state.awaiting.splice(index, 1);
}

function startState(event: Extract<GameEvent, { type: "gameStarted" }>): GameState {
  const { config, roles } = event.payload;
  return {
    config,
    seats: roles.map((role, i) => ({ seat: i + 1, role, alive: true })),
    stage: { kind: "setup" },
    awaiting: [],
    speechQueue: [],
    nominees: [],
    votes: {},
    eliminateAllVotes: {},
    shots: {},
    heal: { tonight: null, lastNight: null, selfUsed: false },
    chats: {},
    hands: {},
    floor: null,
    talks: {},
    lastTalk: null,
    firstSpeaker: null,
    winner: null,
    version: 1,
  };
}

/** Applies one event in place. Only for states the caller owns. */
function applyInPlace(state: GameState, event: GameEvent): void {
  state.version += 1;
  switch (event.type) {
    case "gameStarted":
      throw new Error("gameStarted must be the first event");

    case "stageStarted": {
      const stage = event.payload.stage;
      state.stage = stage;
      switch (stage.kind) {
        case "discussion":
          state.speechQueue = [...stage.order];
          state.nominees = [];
          state.firstSpeaker = stage.order[0] ?? null;
          break;
        case "debate":
          state.hands = {};
          state.floor = null;
          if (stage.turn === 1) {
            state.talks = {};
            state.lastTalk = null;
          }
          break;
        case "night":
          // Nominations belong to one day (day 2+ opens with the discussion, before any speech).
          state.nominees = [];
          break;
        case "defense":
          state.speechQueue = [...stage.candidates];
          break;
        case "lastWords":
          state.speechQueue = [...stage.seats];
          break;
        case "voting":
          state.votes = {};
          break;
        case "eliminateAllVote":
          state.eliminateAllVotes = {};
          break;
        case "shooting":
          state.shots = {};
          break;
        case "teamChat":
          state.chats[stage.group] = {
            round: stage.round,
            order: [...stage.order],
            sent: 0,
            latest: {},
            outcome: null,
          };
          break;
        default:
          break;
      }
      return;
    }

    case "actionRequested":
      state.awaiting.push(event.payload.request);
      return;

    case "speechGiven": {
      const { seat } = event.payload;
      fulfil(state, seat, "speech");
      if (state.speechQueue[0] === seat) state.speechQueue.shift();
      if (event.payload.speech === "debate") {
        state.talks[seat] = (state.talks[seat] ?? 0) + 1;
        state.lastTalk = { seat, replyTo: event.payload.replyTo ?? null };
      }
      return;
    }

    case "handRaised":
      fulfil(state, event.payload.seat, "handRaise");
      state.hands[event.payload.seat] = event.payload.raise;
      return;

    case "floorGiven":
      state.floor = event.payload.seat;
      return;

    case "playerNominated":
      state.nominees.push(event.payload.nominee);
      return;

    case "voteCast":
      fulfil(state, event.payload.seat, "vote");
      state.votes[event.payload.seat] = event.payload.target;
      return;

    case "eliminateAllVoteCast":
      fulfil(state, event.payload.seat, "eliminateAll");
      state.eliminateAllVotes[event.payload.seat] = event.payload.eliminate;
      return;

    case "chatMessageSent": {
      const { seat, group, target, ready } = event.payload;
      fulfil(state, seat, "chatMessage");
      const chat = state.chats[group];
      if (chat) {
        chat.sent += 1;
        chat.latest[seat] = { target, ready };
      }
      return;
    }

    case "teamChatEnded": {
      const chat = state.chats[event.payload.group];
      if (chat) chat.outcome = { agreed: event.payload.agreed, target: event.payload.target };
      return;
    }

    case "shotFired":
      fulfil(state, event.payload.seat, "shot");
      state.shots[event.payload.seat] = event.payload.target;
      return;

    case "doctorHealed":
      fulfil(state, event.payload.seat, "doctorHeal");
      state.heal.tonight = event.payload.target;
      if (event.payload.target === event.payload.seat) state.heal.selfUsed = true;
      return;

    case "donChecked":
      fulfil(state, event.payload.seat, "donCheck");
      return;

    case "sheriffChecked":
      fulfil(state, event.payload.seat, "sheriffCheck");
      return;

    case "playerEliminated": {
      const s = seatState(state, event.payload.seat);
      if (s) s.alive = false;
      return;
    }

    case "gameOver":
      state.stage = { kind: "gameOver", winner: event.payload.winner };
      state.winner = event.payload.winner;
      state.awaiting = [];
      return;

    case "roleRevealed":
    case "mafiaRevealed":
    case "voteResolved":
    case "votingSkipped":
    case "eliminateAllResolved":
    case "agentNote":
      return;

    case "nightResolved":
      state.heal.lastNight = state.heal.tonight;
      state.heal.tonight = null;
      return;
  }
}

/** Pure reducer: returns a new state. */
export function reduce(state: GameState, event: GameEvent): GameState {
  const next = structuredClone(state);
  applyInPlace(next, event);
  return next;
}

/** Rebuilds the state from a complete event log (first event must be `gameStarted`). */
export function replay(events: readonly GameEvent[]): GameState {
  const [first, ...rest] = events;
  if (first?.type !== "gameStarted") throw new Error("Event log must start with gameStarted");
  const state = startState(first);
  for (const event of rest) applyInPlace(state, event);
  return state;
}
