import type { GroupId, RoleId, Seat, SpeechKind, Stage, StoredEvent, Team } from "@/core";
import { type HostLine, hostLine } from "@/lib/host-line";
import { withoutVoiceCues } from "@/lib/voice-cues";

export { type HostLine, hostLine };

export interface Caption {
  seq: number;
  seat: Seat;
  text: string;
  speech: SpeechKind;
  replyTo: Seat | null;
}

export interface ChatLine {
  seq: number;
  seat: Seat;
  group: GroupId;
  text: string;
  target: Seat | null;
  ready: boolean;
}

export type CheckResult = "red" | "black" | "sheriff" | "notSheriff" | "healed";

export type ChronicleEntry =
  | { seq: number; kind: "host"; line: HostLine }
  /** A private result for you, shown in brackets: your check, heal or your team's shots. */
  | { seq: number; kind: "note"; line: HostLine }
  | { seq: number; kind: "speech"; seat: Seat; text: string; speech: SpeechKind; replyTo: Seat | null };

/** What the player has seen so far: built only from events already presented. */
export interface TableState {
  stage: Stage | null;
  out: Seat[];
  nominees: Seat[];
  speaker: Seat | null;
  caption: Caption | null;
  host: HostLine | null;
  /** Votes per candidate after the last vote, cleared at the next stage. */
  tally: Record<Seat, number> | null;
  myRole: RoleId | null;
  team: Seat[];
  checks: { target: Seat; result: CheckResult }[];
  /** Your latest check result, for a toast; cleared when history is fast-forwarded. */
  notice: { seq: number; target: Seat; result: CheckResult } | null;
  chat: ChatLine[];
  /** Open discussion: who raised a hand for the current turn. */
  hands: Seat[];
  /** The target your team settled on in the latest night chat. */
  teamTarget: Seat | null;
  chronicle: ChronicleEntry[];
  winner: Team | null;
  roles: RoleId[] | null;
}

export const EMPTY_TABLE: TableState = {
  stage: null,
  out: [],
  nominees: [],
  speaker: null,
  caption: null,
  host: null,
  tally: null,
  myRole: null,
  team: [],
  checks: [],
  notice: null,
  chat: [],
  teamTarget: null,
  hands: [],
  chronicle: [],
  winner: null,
  roles: null,
};

export const NIGHT_STAGES = new Set<Stage["kind"]>([
  "night",
  "teamChat",
  "shooting",
  "doctorHeal",
  "donCheck",
  "sheriffCheck",
]);

const NOTE_KEYS: Record<CheckResult, string> = {
  red: "noteRed",
  black: "noteBlack",
  sheriff: "noteSheriff",
  notSheriff: "noteNotSheriff",
  healed: "noteHealed",
};

/** The bracketed chronicle line for a private night result (a message key in `room`). */
function privateNote(event: StoredEvent): HostLine | null {
  switch (event.type) {
    case "sheriffChecked":
    case "donChecked":
    case "doctorHealed": {
      const target = event.payload.target;
      if (target === null) return { key: "noteNone" };
      const result: CheckResult =
        event.type === "sheriffChecked"
          ? event.payload.isMafia
            ? "black"
            : "red"
          : event.type === "donChecked"
            ? event.payload.isSheriff
              ? "sheriff"
              : "notSheriff"
            : "healed";
      return { key: NOTE_KEYS[result], params: { seat: target } };
    }
    case "shotFired":
      return event.payload.target === null
        ? { key: "noteNoShot", params: { by: event.payload.seat } }
        : { key: "noteShot", params: { by: event.payload.seat, seat: event.payload.target } };
    default:
      return null;
  }
}

/** Applies one presented event to what the player sees. Pure. */
export function applyToTable(table: TableState, event: StoredEvent): TableState {
  const t: TableState = { ...table };
  const line = hostLine(event);
  if (line) {
    t.host = line;
    t.chronicle = [...t.chronicle, { seq: event.seq, kind: "host", line }];
  }

  const note = privateNote(event);
  if (note) t.chronicle = [...t.chronicle, { seq: event.seq, kind: "note", line: note }];

  switch (event.type) {
    case "roleRevealed":
      t.myRole = event.payload.role;
      break;
    case "mafiaRevealed":
      t.team = event.payload.members.map((m) => m.seat);
      break;
    case "stageStarted": {
      const s = event.payload.stage;
      t.stage = s;
      t.hands = [];
      t.speaker = null;
      t.caption = null;
      if (s.kind !== "voting") t.tally = null;
      // Nominations belong to one day: they are gone by nightfall.
      if (s.kind === "night") t.nominees = [];
      break;
    }
    case "speechGiven": {
      const { seat, speech } = event.payload;
      const text = withoutVoiceCues(event.payload.text);
      const replyTo = event.payload.replyTo ?? null;
      // A pass in the open discussion: no spotlight, no chronicle line.
      if (!text) break;
      t.speaker = seat;
      t.host = null;
      t.caption = { seq: event.seq, seat, text, speech, replyTo };
      t.chronicle = [...t.chronicle, { seq: event.seq, kind: "speech", seat, text, speech, replyTo }];
      break;
    }
    case "handRaised":
      if (event.payload.raise) t.hands = [...t.hands, event.payload.seat];
      break;
    case "floorGiven":
      t.hands = [];
      break;
    case "playerNominated":
      t.nominees = [...t.nominees, event.payload.nominee];
      break;
    case "voteResolved":
      t.tally = Object.fromEntries(event.payload.tally.map((x) => [x.candidate, x.voters.length]));
      break;
    case "playerEliminated":
      t.out = [...t.out, event.payload.seat];
      break;
    case "chatMessageSent": {
      const m = event.payload;
      t.chat = [
        ...t.chat,
        { seq: event.seq, seat: m.seat, group: m.group, text: m.text, target: m.target, ready: m.ready },
      ];
      break;
    }
    case "teamChatEnded":
      t.teamTarget = event.payload.target;
      break;
    case "donChecked":
      if (event.payload.target !== null) {
        const check = {
          target: event.payload.target,
          result: event.payload.isSheriff ? ("sheriff" as const) : ("notSheriff" as const),
        };
        t.checks = [...t.checks, check];
        t.notice = { seq: event.seq, ...check };
      }
      break;
    case "doctorHealed":
      if (event.payload.target !== null) {
        // Only the latest heal matters for the mark on the tile.
        t.checks = [
          ...t.checks.filter((c) => c.result !== "healed"),
          { target: event.payload.target, result: "healed" },
        ];
      }
      break;
    case "sheriffChecked":
      if (event.payload.target !== null) {
        const check = {
          target: event.payload.target,
          result: event.payload.isMafia ? ("black" as const) : ("red" as const),
        };
        t.checks = [...t.checks, check];
        t.notice = { seq: event.seq, ...check };
      }
      break;
    case "gameOver":
      t.winner = event.payload.winner;
      t.roles = event.payload.roles;
      t.speaker = null;
      t.caption = null;
      break;
    default:
      break;
  }
  return t;
}
