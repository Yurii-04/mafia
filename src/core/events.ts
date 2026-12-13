import type { GameConfig } from "./config";
import type { GroupId } from "./roles";
import type { RoleId, Seat, Team } from "./types";

/**
 * Who may see an event.
 * - `public`: everyone at the table
 * - `group:G`: members of a night group (e.g. the mafia)
 * - `seat:N`: one seat only
 * - `system`: nobody but the server (e.g. the full role list)
 */
export type Visibility = "public" | "system" | `group:${GroupId}` | `seat:${number}`;

export const seatVisibility = (seat: Seat): Visibility => `seat:${seat}`;
export const groupVisibility = (group: GroupId): Visibility => `group:${group}`;

/** `debate`: a short reply in the open discussion that opens days 2+. */
export type SpeechKind = "main" | "debate" | "defense" | "lastWord";

/** Where the game is. Each stage starts with a public `stageStarted` event. */
export type Stage =
  | { kind: "setup" }
  | { kind: "night"; round: number }
  /** A night group talks privately; `order` is the speaking order (leader first). */
  | { kind: "teamChat"; round: number; group: GroupId; order: Seat[] }
  | { kind: "shooting"; round: number }
  /** The Doctor (if the table has one) heals a player; announced even when the Doctor is out. */
  | { kind: "doctorHeal"; round: number }
  | { kind: "donCheck"; round: number }
  | { kind: "sheriffCheck"; round: number }
  | { kind: "discussion"; round: number; order: Seat[] }
  /** Open discussion, reply `turn` of at most `maxTurns`: raised hands, then one short reply. */
  | { kind: "debate"; round: number; turn: number; maxTurns: number }
  | { kind: "voting"; round: number; candidates: Seat[]; attempt: number }
  /** Tied candidates defend themselves before vote number `attempt`. */
  | { kind: "defense"; round: number; candidates: Seat[]; attempt: number }
  | { kind: "eliminateAllVote"; round: number; candidates: Seat[] }
  /** After the last words the game continues with `next` in `round`. */
  | { kind: "lastWords"; round: number; seats: Seat[]; next: "day" | "night" }
  | { kind: "gameOver"; winner: Team };

export type StageKind = Stage["kind"];

/** Something the game waits for from one seat. */
export type ActionRequest =
  | { kind: "speech"; seat: Seat; speech: SpeechKind; maxSeconds: number; canNominate: boolean }
  | { kind: "vote"; seat: Seat; candidates: Seat[] }
  /** Open discussion: does this player want the floor now? */
  | { kind: "handRaise"; seat: Seat }
  | { kind: "eliminateAll"; seat: Seat; candidates: Seat[] }
  | { kind: "chatMessage"; seat: Seat; group: GroupId }
  | { kind: "shot"; seat: Seat }
  | { kind: "doctorHeal"; seat: Seat }
  | { kind: "donCheck"; seat: Seat }
  | { kind: "sheriffCheck"; seat: Seat };

export type ActionKind = ActionRequest["kind"];

/** What a seat answers to a request of the same kind. `null` targets mean "skip". */
export type PlayerAction =
  /** `replyTo`: whom this speech answers (open discussion). */
  | { kind: "speech"; text: string; nominate?: Seat | null; replyTo?: Seat | null }
  /** `null` = did not vote; counts for the last candidate (FIIM). */
  | { kind: "vote"; target: Seat | null }
  | { kind: "handRaise"; raise: boolean }
  | { kind: "eliminateAll"; eliminate: boolean }
  /** `target`: whom this player proposes to act on; `ready`: agrees to finish talking. */
  | { kind: "chatMessage"; text: string; target: Seat | null; ready: boolean }
  | { kind: "shot"; target: Seat | null }
  /** Not the same player two nights in a row; yourself at most once a game. */
  | { kind: "doctorHeal"; target: Seat | null }
  | { kind: "donCheck"; target: Seat | null }
  | { kind: "sheriffCheck"; target: Seat | null };

export interface VoteTally {
  candidate: Seat;
  voters: Seat[];
}

interface EventOf<T extends string, P> {
  type: T;
  visibility: Visibility;
  payload: P;
}

export type GameEvent =
  | EventOf<"gameStarted", { config: GameConfig; roles: RoleId[]; seed: number }>
  | EventOf<"roleRevealed", { seat: Seat; role: RoleId }>
  | EventOf<"mafiaRevealed", { members: { seat: Seat; role: RoleId }[] }>
  | EventOf<"stageStarted", { stage: Stage }>
  | EventOf<"actionRequested", { request: ActionRequest }>
  | EventOf<"speechGiven", { seat: Seat; speech: SpeechKind; text: string; replyTo?: Seat | null }>
  | EventOf<"handRaised", { seat: Seat; raise: boolean }>
  /** The host gives the floor in the open discussion. */
  | EventOf<"floorGiven", { seat: Seat }>
  | EventOf<"playerNominated", { by: Seat; nominee: Seat }>
  | EventOf<"voteCast", { seat: Seat; target: Seat | null }>
  | EventOf<
      "voteResolved",
      {
        candidates: Seat[];
        tally: VoteTally[];
        leaders: Seat[];
        eliminated: Seat[];
        /** A single nominee leaves without a vote. */
        unopposed: boolean;
      }
    >
  | EventOf<"votingSkipped", { reason: "noNominees" | "singleNomineeFirstDay" }>
  | EventOf<"eliminateAllVoteCast", { seat: Seat; eliminate: boolean }>
  | EventOf<"eliminateAllResolved", { candidates: Seat[]; yes: Seat[]; no: Seat[]; eliminated: Seat[] }>
  | EventOf<
      "chatMessageSent",
      { seat: Seat; group: GroupId; text: string; target: Seat | null; ready: boolean }
    >
  | EventOf<"teamChatEnded", { group: GroupId; agreed: boolean; target: Seat | null }>
  | EventOf<"shotFired", { seat: Seat; target: Seat | null }>
  | EventOf<"doctorHealed", { seat: Seat; target: Seat | null }>
  | EventOf<"donChecked", { seat: Seat; target: Seat | null; isSheriff: boolean | null }>
  | EventOf<"sheriffChecked", { seat: Seat; target: Seat | null; isMafia: boolean | null }>
  | EventOf<"nightResolved", { killed: Seat | null }>
  | EventOf<"playerEliminated", { seat: Seat; reason: "vote" | "night" }>
  | EventOf<"gameOver", { winner: Team; roles: RoleId[] }>
  /** An agent's private memo to itself. Does not change the game state. */
  | EventOf<"agentNote", { seat: Seat; text: string }>;

export type GameEventType = GameEvent["type"];

/** An event as stored in the log. */
export type StoredEvent = GameEvent & { seq: number };
