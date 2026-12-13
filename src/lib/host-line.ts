import type { Locale, Seat, StoredEvent } from "@/core";

/** A host line: a message key in the `host` namespace plus its parameters. */
export interface HostLine {
  key: string;
  params?: Record<string, string | number>;
}

const list = (seats: readonly Seat[]) => seats.map((s) => `№${s}`).join(", ");

/** The host's line for an event, if the host says anything. */
export function hostLine(event: StoredEvent): HostLine | null {
  switch (event.type) {
    case "stageStarted": {
      const s = event.payload.stage;
      switch (s.kind) {
        case "night":
          return s.round === 0 ? { key: "night0" } : { key: "night", params: { round: s.round } };
        case "teamChat":
          return s.round === 0 ? null : { key: s.group === "mafia" ? "teamChat" : "teamChatSheriff" };
        case "shooting":
          return { key: "shooting" };
        case "doctorHeal":
          return { key: "doctorHeal" };
        case "donCheck":
          return { key: "donCheck" };
        case "sheriffCheck":
          return { key: "sheriffCheck" };
        case "discussion":
          return s.round === 1
            ? { key: "day", params: { round: s.round, first: s.order[0] ?? 1 } }
            : { key: "speeches", params: { first: s.order[0] ?? 1 } };
        case "debate":
          return s.turn === 1 ? { key: "debate", params: { round: s.round } } : null;
        case "voting":
          return { key: s.attempt > 1 ? "revote" : "voting", params: { list: list(s.candidates) } };
        case "defense":
          return { key: "defense", params: { list: list(s.candidates) } };
        case "eliminateAllVote":
          return { key: "eliminateAll", params: { list: list(s.candidates) } };
        case "lastWords":
          return { key: "lastWords", params: { list: list(s.seats) } };
        default:
          return null;
      }
    }
    case "floorGiven":
      return { key: "floor", params: { seat: event.payload.seat } };
    case "playerNominated":
      return { key: "nominated", params: { by: event.payload.by, nominee: event.payload.nominee } };
    case "votingSkipped":
      return { key: event.payload.reason };
    case "voteResolved": {
      const r = event.payload;
      if (r.unopposed) return { key: "unopposed", params: { seat: r.candidates[0] ?? 0 } };
      if (r.eliminated.length) return { key: "eliminated", params: { list: list(r.eliminated) } };
      if (r.leaders.length > 1) return { key: "tie", params: { list: list(r.leaders) } };
      return { key: "nobodyOut" };
    }
    case "eliminateAllResolved":
      return event.payload.eliminated.length
        ? { key: "allOut", params: { list: list(event.payload.eliminated) } }
        : { key: "nobodyOut" };
    case "nightResolved":
      return event.payload.killed === null
        ? { key: "morningNone" }
        : { key: "morningKilled", params: { seat: event.payload.killed } };
    case "gameOver":
      return { key: event.payload.winner === "town" ? "townWins" : "mafiaWins" };
    default:
      return null;
  }
}

const NUMBER_WORD: Record<Locale, string> = { uk: "номер ", ru: "номер ", en: "number " };

/** Spoken form of a host line: "№3" reads as "номер 3". */
export function spokenHostText(text: string, locale: Locale): string {
  return text.replace(/№\s*/g, NUMBER_WORD[locale]);
}
