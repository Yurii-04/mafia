import { type GameConfig, validateGameConfig } from "./config";
import {
  type ActionRequest,
  type GameEvent,
  groupVisibility,
  type PlayerAction,
  type SpeechKind,
  type Stage,
  seatVisibility,
  type VoteTally,
} from "./events";
import { createRng, shuffle } from "./rng";
import { type GroupId, ROLE_IDS, ROLES, teamOf } from "./roles";
import {
  checkWinner,
  type GameState,
  isAlive,
  livingInGroup,
  livingOfTeam,
  livingSeats,
  livingWithRole,
  reduce,
  replay,
  roleOf,
} from "./state";
import type { RoleId, Seat } from "./types";

export const MAX_TEXT_LENGTH = 4000;

// ---------------------------------------------------------------------------
// Event builders

const stage = (s: Stage): GameEvent => ({
  type: "stageStarted",
  visibility: "public",
  payload: { stage: s },
});

function request(r: ActionRequest): GameEvent {
  const isPublic =
    r.kind === "speech" || r.kind === "vote" || r.kind === "eliminateAll" || r.kind === "handRaise";
  return {
    type: "actionRequested",
    visibility: isPublic ? "public" : seatVisibility(r.seat),
    payload: { request: r },
  };
}

const eliminated = (seat: Seat, reason: "vote" | "night"): GameEvent => ({
  type: "playerEliminated",
  visibility: "public",
  payload: { seat, reason },
});

// ---------------------------------------------------------------------------
// Start

export interface StartGameInput {
  config: GameConfig;
  seed: number;
  /** Fixed seating of roles (index = seat - 1). Random from `seed` when omitted. */
  roles?: RoleId[];
}

export function dealRoles(config: GameConfig, seed: number): RoleId[] {
  const deck = ROLE_IDS.flatMap((id) => Array.from({ length: config.roles[id] ?? 0 }, () => id));
  return shuffle(deck, createRng(seed));
}

/** Creates the opening events and runs the game up to the first request. */
export function startGame({ config, seed, roles }: StartGameInput): GameEvent[] {
  const errors = validateGameConfig(config);
  if (errors.length > 0) throw new Error(`Invalid game config: ${errors.join("; ")}`);

  const dealt = roles ?? dealRoles(config, seed);
  const expected = [...dealRoles(config, 0)].sort();
  if (dealt.length !== config.playerCount || [...dealt].sort().join() !== expected.join()) {
    throw new Error("Roles do not match the config");
  }

  const opening: GameEvent[] = [
    { type: "gameStarted", visibility: "system", payload: { config, roles: dealt, seed } },
    ...dealt.map(
      (role, i): GameEvent => ({
        type: "roleRevealed",
        visibility: seatVisibility(i + 1),
        payload: { seat: i + 1, role },
      }),
    ),
    {
      type: "mafiaRevealed",
      visibility: groupVisibility("mafia"),
      payload: {
        members: dealt.flatMap((role, i) => (teamOf(role) === "mafia" ? [{ seat: i + 1, role }] : [])),
      },
    },
  ];

  return [...opening, ...progress(replay(opening)).events];
}

// ---------------------------------------------------------------------------
// Actions

export type SubmitResult = { ok: true; events: GameEvent[]; state: GameState } | { ok: false; error: string };

/**
 * Validates one seat's answer to a pending request, records it and, once nothing else is
 * pending, advances the game to the next set of requests.
 */
export function submitAction(state: GameState, seat: Seat, action: PlayerAction): SubmitResult {
  const req = state.awaiting.find((r) => r.seat === seat && r.kind === action.kind);
  if (!req) return { ok: false, error: `Seat ${seat} has no pending ${action.kind} request` };

  const built = answerEvents(state, req, action);
  if (typeof built === "string") return { ok: false, error: built };

  let next = state;
  for (const event of built) next = reduce(next, event);
  const advanced = progress(next);
  return { ok: true, events: [...built, ...advanced.events], state: advanced.state };
}

/** What a seat does when it runs out of time or leaves. */
export function defaultAction(req: ActionRequest): PlayerAction {
  switch (req.kind) {
    case "speech":
      return { kind: "speech", text: "" };
    case "vote":
      return { kind: "vote", target: null };
    case "handRaise":
      return { kind: "handRaise", raise: false };
    case "eliminateAll":
      return { kind: "eliminateAll", eliminate: false };
    case "chatMessage":
      return { kind: "chatMessage", text: "", target: null, ready: true };
    case "shot":
      return { kind: "shot", target: null };
    case "doctorHeal":
      return { kind: "doctorHeal", target: null };
    case "donCheck":
      return { kind: "donCheck", target: null };
    case "sheriffCheck":
      return { kind: "sheriffCheck", target: null };
  }
}

function seatExists(state: GameState, seat: Seat): boolean {
  return Number.isInteger(seat) && seat >= 1 && seat <= state.seats.length;
}

function cleanText(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  return trimmed.length <= MAX_TEXT_LENGTH ? trimmed : null;
}

function checkTarget(state: GameState, seat: Seat, target: Seat | null): string | null {
  if (target === null) return null;
  if (target === seat) return "Cannot check yourself";
  if (!isAlive(state, target)) return `Seat ${target} is not in the game`;
  return null;
}

/** Returns the events for a valid answer, or an error message. */
function answerEvents(state: GameState, req: ActionRequest, action: PlayerAction): GameEvent[] | string {
  const seat = req.seat;
  const own = seatVisibility(seat);

  switch (action.kind) {
    case "speech": {
      if (req.kind !== "speech") return "Mismatched request";
      const text = cleanText(action.text);
      if (text === null) return `Speech must be text up to ${MAX_TEXT_LENGTH} characters`;
      const replyTo = action.replyTo ?? null;
      if (replyTo !== null && (replyTo === seat || !seatExists(state, replyTo)))
        return `Cannot reply to seat ${replyTo}`;
      const events: GameEvent[] = [
        {
          type: "speechGiven",
          visibility: "public",
          payload:
            replyTo === null
              ? { seat, speech: req.speech, text }
              : { seat, speech: req.speech, text, replyTo },
        },
      ];
      const nominee = action.nominate ?? null;
      if (nominee !== null) {
        if (!req.canNominate) return "Nominations are not allowed in this speech";
        if (!isAlive(state, nominee)) return `Seat ${nominee} is not in the game`;
        if (state.nominees.includes(nominee)) return `Seat ${nominee} is already nominated`;
        events.push({ type: "playerNominated", visibility: "public", payload: { by: seat, nominee } });
      }
      return events;
    }

    case "vote": {
      if (req.kind !== "vote") return "Mismatched request";
      if (action.target !== null && !req.candidates.includes(action.target)) {
        return `Seat ${action.target} is not a candidate`;
      }
      return [{ type: "voteCast", visibility: own, payload: { seat, target: action.target } }];
    }

    case "handRaise":
      if (req.kind !== "handRaise") return "Mismatched request";
      return [{ type: "handRaised", visibility: "public", payload: { seat, raise: action.raise === true } }];

    case "eliminateAll":
      if (typeof action.eliminate !== "boolean") return "eliminate must be a boolean";
      return [
        { type: "eliminateAllVoteCast", visibility: own, payload: { seat, eliminate: action.eliminate } },
      ];

    case "chatMessage": {
      if (req.kind !== "chatMessage") return "Mismatched request";
      const text = cleanText(action.text);
      if (text === null) return `Message must be text up to ${MAX_TEXT_LENGTH} characters`;
      if (action.target !== null && !isAlive(state, action.target)) {
        return `Seat ${action.target} is not in the game`;
      }
      if (typeof action.ready !== "boolean") return "ready must be a boolean";
      const { group } = req;
      // The first night is only for getting acquainted and planning: nobody can be targeted yet.
      const firstNight = state.stage.kind === "teamChat" && state.stage.round === 0;
      const target = firstNight ? null : action.target;
      return [
        {
          type: "chatMessageSent",
          visibility: groupVisibility(group),
          payload: { seat, group, text, target, ready: action.ready },
        },
      ];
    }

    case "shot":
      if (action.target !== null && !isAlive(state, action.target)) {
        return `Seat ${action.target} is not in the game`;
      }
      return [
        { type: "shotFired", visibility: groupVisibility("mafia"), payload: { seat, target: action.target } },
      ];

    case "doctorHeal": {
      const target = action.target;
      if (target !== null) {
        if (!isAlive(state, target)) return `Seat ${target} is not in the game`;
        if (target === state.heal.lastNight) return "Cannot heal the same player two nights in a row";
        if (target === seat && state.heal.selfUsed) return "You can heal yourself only once a game";
      }
      return [{ type: "doctorHealed", visibility: own, payload: { seat, target } }];
    }

    case "donCheck": {
      const error = checkTarget(state, seat, action.target);
      if (error) return error;
      const isSheriff = action.target === null ? null : roleOf(state, action.target) === "sheriff";
      return [{ type: "donChecked", visibility: own, payload: { seat, target: action.target, isSheriff } }];
    }

    case "sheriffCheck": {
      const error = checkTarget(state, seat, action.target);
      if (error) return error;
      const isMafia =
        action.target === null ? null : ROLES[roleOf(state, action.target)].sheriffSees === "black";
      return [{ type: "sheriffChecked", visibility: own, payload: { seat, target: action.target, isMafia } }];
    }
  }
}

// ---------------------------------------------------------------------------
// Flow

/** Runs automatic steps until the game waits for someone or is over. */
export function progress(initial: GameState): { state: GameState; events: GameEvent[] } {
  let state = initial;
  const events: GameEvent[] = [];
  for (let guard = 0; state.awaiting.length === 0 && state.stage.kind !== "gameOver"; guard++) {
    if (guard > 1000) throw new Error("Game flow did not settle");
    for (const event of nextEvents(state)) {
      state = reduce(state, event);
      events.push(event);
    }
  }
  return { state, events };
}

/** Called when nothing is pending: decides what happens next in the current stage. */
function nextEvents(state: GameState): GameEvent[] {
  const st = state.stage;
  const { speech } = state.config;

  switch (st.kind) {
    case "setup":
      return [stage({ kind: "night", round: 0 })];

    case "night":
      return startChat(state, st.round, "mafia");

    case "teamChat": {
      const chat = state.chats[st.group];
      if (!chat) throw new Error(`No chat state for ${st.group}`);
      if (chat.outcome === null) {
        const done = chatResult(state, st.group);
        if (done)
          return [
            {
              type: "teamChatEnded",
              visibility: groupVisibility(st.group),
              payload: { group: st.group, ...done },
            },
          ];
        const next = st.order[chat.sent % st.order.length] as Seat;
        return [request({ kind: "chatMessage", seat: next, group: st.group })];
      }
      if (st.group === "mafia") {
        if (st.round === 0) return startDay(state, 1);
        return [
          stage({ kind: "shooting", round: st.round }),
          ...livingOfTeam(state, "mafia").map((seat) => request({ kind: "shot", seat })),
        ];
      }
      return sheriffCheck(state, st.round);
    }

    case "shooting":
      if ((state.config.roles.doctor ?? 0) > 0) {
        return [
          stage({ kind: "doctorHeal", round: st.round }),
          ...livingWithRole(state, "doctor").map((seat) => request({ kind: "doctorHeal", seat })),
        ];
      }
      return donCheck(state, st.round);

    case "doctorHeal":
      return donCheck(state, st.round);

    case "donCheck":
      // Several sheriffs talk first; a single sheriff (the usual table) goes straight to the check.
      return (state.config.roles.sheriff ?? 0) > 1
        ? startChat(state, st.round, "sheriff")
        : sheriffCheck(state, st.round);

    case "sheriffCheck":
      return resolveNight(state, st.round);

    case "discussion": {
      const next = state.speechQueue[0];
      if (next !== undefined) return [speechRequest(next, "main", speech.mainSeconds, true)];
      return resolveDiscussion(state, st.round);
    }

    case "debate":
      return debateStep(state, st);

    case "defense": {
      const next = state.speechQueue[0];
      if (next !== undefined) return [speechRequest(next, "defense", speech.defenseSeconds, false)];
      return startVoting(state, st.round, st.candidates, st.attempt);
    }

    case "voting":
      return resolveVoting(state, st);

    case "eliminateAllVote":
      return resolveEliminateAll(state, st);

    case "lastWords": {
      const next = state.speechQueue[0];
      if (next !== undefined) return [speechRequest(next, "lastWord", speech.lastWordSeconds, false)];
      const winner = checkWinner(state);
      if (winner) {
        return [
          {
            type: "gameOver",
            visibility: "public",
            payload: { winner, roles: state.seats.map((s) => s.role) },
          },
        ];
      }
      return st.next === "day" ? startDay(state, st.round) : [stage({ kind: "night", round: st.round })];
    }

    case "gameOver":
      return [];
  }
}

function donCheck(state: GameState, round: number): GameEvent[] {
  return [
    stage({ kind: "donCheck", round }),
    ...livingWithRole(state, "don").map((seat) => request({ kind: "donCheck", seat })),
  ];
}

function sheriffCheck(state: GameState, round: number): GameEvent[] {
  return [
    stage({ kind: "sheriffCheck", round }),
    ...livingWithRole(state, "sheriff").map((seat) => request({ kind: "sheriffCheck", seat })),
  ];
}

/** Leader first (the Don for the mafia), then by seat. */
function groupOrder(state: GameState, group: GroupId): Seat[] {
  const members = livingInGroup(state, group);
  const leader = group === "mafia" ? mafiaLeader(state) : (members[0] ?? null);
  return leader === null ? members : [leader, ...members.filter((s) => s !== leader)];
}

/** The stage is always announced (so nothing leaks); a lone member has nobody to talk to. */
function startChat(state: GameState, round: number, group: GroupId): GameEvent[] {
  const members = groupOrder(state, group);
  return [stage({ kind: "teamChat", round, group, order: members.length > 1 ? members : [] })];
}

/**
 * The chat ends when every member is ready and (except on night 0) all propose the same target,
 * or when everyone has used up their messages. Returns null while it should go on.
 */
function chatResult(state: GameState, group: GroupId): { agreed: boolean; target: Seat | null } | null {
  const chat = state.chats[group];
  if (!chat) return null;
  if (chat.order.length === 0) return { agreed: true, target: null };

  const latest = chat.order.map((s) => chat.latest[s]);
  const allReady = latest.every((l) => l?.ready === true);
  const first = latest[0]?.target ?? null;
  const sameTarget = latest.every((l) => (l?.target ?? null) === first);
  if (allReady && (chat.round === 0 || sameTarget)) {
    return { agreed: true, target: chat.round === 0 ? null : first };
  }
  if (chat.sent >= chat.order.length * state.config.nightChat.maxRounds) {
    const leader = chat.order[0] as Seat;
    return { agreed: false, target: chat.latest[leader]?.target ?? null };
  }
  return null;
}

/**
 * What a group member should act on after the night chat: the agreed target, otherwise the
 * leader's last proposal. Agents use it; humans are free to do otherwise.
 */
export function groupTarget(state: GameState, group: GroupId): Seat | null {
  return state.chats[group]?.outcome?.target ?? null;
}

const speechRequest = (seat: Seat, speech: SpeechKind, maxSeconds: number, canNominate: boolean) =>
  request({ kind: "speech", seat, speech, maxSeconds, canNominate });

/** The Don leads the mafia; without a living Don, the lowest living mafia seat does. */
function mafiaLeader(state: GameState): Seat | null {
  return livingWithRole(state, "don")[0] ?? livingOfTeam(state, "mafia")[0] ?? null;
}

/** Living seats clockwise, starting from `from` (inclusive) or the next living seat after it. */
function clockwiseFrom(state: GameState, from: Seat): Seat[] {
  const living = livingSeats(state);
  const start = living.findIndex((s) => s >= from);
  if (start <= 0) return living;
  return [...living.slice(start), ...living.slice(0, start)];
}

/** Day 1 starts with seat 1; each next day starts one seat further (skipping eliminated players). */
function dayOrder(state: GameState): Seat[] {
  const from = state.firstSpeaker === null ? 1 : state.firstSpeaker + 1;
  return clockwiseFrom(state, from > state.config.playerCount ? 1 : from);
}

/** Day 1 goes straight to the speeches; later days open with the open discussion. */
function startDay(state: GameState, round: number): GameEvent[] {
  const { maxTurns } = state.config.debate;
  if (round > 1 && maxTurns > 0) return [stage({ kind: "debate", round, turn: 1, maxTurns })];
  return startSpeeches(state, round);
}

function startSpeeches(state: GameState, round: number): GameEvent[] {
  return [stage({ kind: "discussion", round, order: dayOrder(state) })];
}

/**
 * One turn of the open discussion: ask who wants the floor, give it to one of them, take the reply.
 * The floor goes to the player the previous reply addressed, else to whoever spoke least today,
 * else to the next one clockwise after the previous speaker.
 */
function debateStep(state: GameState, st: Extract<Stage, { kind: "debate" }>): GameEvent[] {
  const { debate, speech } = state.config;
  const last = state.lastTalk;

  if (state.floor !== null) {
    // The reply has been given.
    if (st.turn >= st.maxTurns) return startSpeeches(state, st.round);
    return [stage({ ...st, turn: st.turn + 1 })];
  }

  const eligible = livingSeats(state).filter(
    (s) => (state.talks[s] ?? 0) < debate.maxPerPlayer && s !== last?.seat,
  );
  const asked = Object.keys(state.hands).length > 0;
  if (!asked) {
    if (eligible.length === 0) return startSpeeches(state, st.round);
    return eligible.map((seat) => request({ kind: "handRaise", seat }));
  }

  const raised = eligible.filter((s) => state.hands[s] === true);
  if (raised.length === 0) return startSpeeches(state, st.round);
  const after = last ? last.seat + 1 : (dayOrder(state)[0] ?? 1);
  const clockwise = clockwiseFrom(state, after > state.config.playerCount ? 1 : after);
  const addressed = last?.replyTo ?? null;
  const seat =
    addressed !== null && raised.includes(addressed)
      ? addressed
      : [...raised].sort(
          (a, b) =>
            (state.talks[a] ?? 0) - (state.talks[b] ?? 0) || clockwise.indexOf(a) - clockwise.indexOf(b),
        )[0];
  if (seat === undefined) return startSpeeches(state, st.round);
  return [
    { type: "floorGiven", visibility: "public", payload: { seat } },
    speechRequest(seat, "debate", speech.debateSeconds, false),
  ];
}

function resolveNight(state: GameState, round: number): GameEvent[] {
  const shooters = livingOfTeam(state, "mafia");
  const targets = shooters.map((seat) => state.shots[seat] ?? null);
  const first = targets[0] ?? null;
  const hit = first !== null && targets.every((t) => t === first) && isAlive(state, first) ? first : null;
  // The Doctor's heal saves the target; the table only learns that nobody died.
  const killed = hit !== null && hit === state.heal.tonight ? null : hit;

  const events: GameEvent[] = [{ type: "nightResolved", visibility: "public", payload: { killed } }];
  if (killed === null) return [...events, ...startDay(state, round + 1)];
  return [
    ...events,
    eliminated(killed, "night"),
    stage({ kind: "lastWords", round: round + 1, seats: [killed], next: "day" }),
  ];
}

function resolveDiscussion(state: GameState, round: number): GameEvent[] {
  const nominees = state.nominees;
  const night = stage({ kind: "night", round });

  if (nominees.length === 0) {
    return [{ type: "votingSkipped", visibility: "public", payload: { reason: "noNominees" } }, night];
  }

  const [single] = nominees;
  if (nominees.length === 1 && single !== undefined) {
    if (round === 1 && state.config.rules.firstDaySingleNomineeSkip) {
      return [
        { type: "votingSkipped", visibility: "public", payload: { reason: "singleNomineeFirstDay" } },
        night,
      ];
    }
    return [
      {
        type: "voteResolved",
        visibility: "public",
        payload: {
          candidates: [single],
          tally: [],
          leaders: [single],
          eliminated: [single],
          unopposed: true,
        },
      },
      ...eliminateAndSpeak(round, [single]),
    ];
  }

  return startVoting(state, round, nominees, 1);
}

function eliminateAndSpeak(round: number, seats: Seat[]): GameEvent[] {
  return [
    ...seats.map((seat) => eliminated(seat, "vote")),
    stage({ kind: "lastWords", round, seats, next: "night" }),
  ];
}

function startVoting(state: GameState, round: number, candidates: Seat[], attempt: number): GameEvent[] {
  return [
    stage({ kind: "voting", round, candidates, attempt }),
    ...livingSeats(state).map((seat) => request({ kind: "vote", seat, candidates })),
  ];
}

function sameSet(a: readonly Seat[], b: readonly Seat[]): boolean {
  return a.length === b.length && a.every((s) => b.includes(s));
}

function resolveVoting(state: GameState, st: Extract<Stage, { kind: "voting" }>): GameEvent[] {
  const { round, candidates, attempt } = st;
  const last = candidates[candidates.length - 1] as Seat;

  const tally: VoteTally[] = candidates.map((candidate) => ({ candidate, voters: [] }));
  for (const voter of livingSeats(state)) {
    const target = state.votes[voter] ?? last;
    tally.find((t) => t.candidate === target)?.voters.push(voter);
  }
  const most = Math.max(...tally.map((t) => t.voters.length));
  const leaders = tally.filter((t) => t.voters.length === most).map((t) => t.candidate);

  type Outcome = "eliminate" | "nobody" | "defense" | "eliminateAll";
  let outcome: Outcome;
  if (leaders.length === 1) outcome = "eliminate";
  else if (state.config.rules.tieBreak === "nobody") outcome = "nobody";
  else if (attempt >= 2 && sameSet(leaders, candidates)) outcome = "eliminateAll";
  else outcome = "defense";

  const out = outcome === "eliminate" ? leaders : [];
  const resolved: GameEvent = {
    type: "voteResolved",
    visibility: "public",
    payload: { candidates, tally, leaders, eliminated: out, unopposed: false },
  };

  switch (outcome) {
    case "eliminate":
      return [resolved, ...eliminateAndSpeak(round, out)];
    case "nobody":
      return [resolved, stage({ kind: "night", round })];
    case "defense":
      return [resolved, stage({ kind: "defense", round, candidates: leaders, attempt: attempt + 1 })];
    case "eliminateAll":
      return [
        resolved,
        stage({ kind: "eliminateAllVote", round, candidates: leaders }),
        ...livingSeats(state).map((seat) => request({ kind: "eliminateAll", seat, candidates: leaders })),
      ];
  }
}

/** "Eliminate all tied?" passes with more than half of the living players. */
function resolveEliminateAll(
  state: GameState,
  st: Extract<Stage, { kind: "eliminateAllVote" }>,
): GameEvent[] {
  const living = livingSeats(state);
  const yes = living.filter((s) => state.eliminateAllVotes[s] === true);
  const no = living.filter((s) => state.eliminateAllVotes[s] !== true);
  const passed = yes.length * 2 > living.length;
  const out = passed ? st.candidates : [];

  const resolved: GameEvent = {
    type: "eliminateAllResolved",
    visibility: "public",
    payload: { candidates: st.candidates, yes, no, eliminated: out },
  };
  return passed
    ? [resolved, ...eliminateAndSpeak(st.round, out)]
    : [resolved, stage({ kind: "night", round: st.round })];
}
