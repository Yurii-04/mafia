import { ROLE_IDS, ROLES } from "./roles";
import type { Locale, RoleId } from "./types";

export interface RuleOptions {
  /** What happens when the vote is tied. */
  tieBreak: "carCrash" | "nobody";
  /** On day 1 a single nominee is not voted on (FIIM exception). */
  firstDaySingleNomineeSkip: boolean;
  /** First player killed at night names three suspects. Not implemented yet. */
  bestMove: boolean;
  /** Foul system. Not implemented yet. */
  fouls: boolean;
}

export interface SpeechLimits {
  mainSeconds: number;
  defenseSeconds: number;
  lastWordSeconds: number;
  /** One reply in the open discussion. */
  debateSeconds: number;
}

export interface DebateOptions {
  /**
   * Laps of open discussion after the main speeches: everyone in turn may reply briefly or pass.
   * The discussion ends early after a lap where everyone passed. 0 disables it.
   */
  laps: number;
}

export interface NightChatOptions {
  /** Each member writes at most this many messages per night before the group must act. */
  maxRounds: number;
}

export interface GameConfig {
  locale: Locale;
  playerCount: number;
  roles: Record<RoleId, number>;
  rules: RuleOptions;
  speech: SpeechLimits;
  nightChat: NightChatOptions;
  debate: DebateOptions;
}

export const MIN_PLAYERS = 6;
export const MAX_PLAYERS = 12;

export const DEFAULT_GAME_CONFIG: GameConfig = {
  locale: "uk",
  playerCount: 10,
  roles: { don: 1, mafia: 2, sheriff: 1, civilian: 6 },
  rules: { tieBreak: "carCrash", firstDaySingleNomineeSkip: false, bestMove: false, fouls: false },
  speech: { mainSeconds: 60, defenseSeconds: 30, lastWordSeconds: 60, debateSeconds: 20 },
  nightChat: { maxRounds: 3 },
  debate: { laps: 2 },
};

/** Returns human-readable problems; an empty array means the config is valid. */
export function validateGameConfig(config: GameConfig): string[] {
  const errors: string[] = [];
  const { playerCount, roles } = config;

  if (!Number.isInteger(playerCount) || playerCount < MIN_PLAYERS || playerCount > MAX_PLAYERS) {
    errors.push(`playerCount must be an integer between ${MIN_PLAYERS} and ${MAX_PLAYERS}`);
  }

  let total = 0;
  let mafiaTeam = 0;
  for (const id of ROLE_IDS) {
    const count = roles[id] ?? 0;
    if (!Number.isInteger(count) || count < 0) errors.push(`roles.${id} must be a non-negative integer`);
    if (ROLES[id].unique && count > 1) errors.push(`roles.${id} can be at most 1`);
    total += count;
    if (ROLES[id].team === "mafia") mafiaTeam += count;
  }

  if (total !== playerCount) errors.push(`role counts add up to ${total}, expected ${playerCount}`);
  if (mafiaTeam < 1) errors.push("at least one mafia-team role is required");
  if (mafiaTeam * 2 >= playerCount) errors.push("the mafia team must be smaller than the town");
  if (config.rules.bestMove) errors.push("rules.bestMove is not supported yet");
  if (config.rules.fouls) errors.push("rules.fouls is not supported yet");

  for (const [key, seconds] of Object.entries(config.speech)) {
    if (!(seconds > 0)) errors.push(`speech.${key} must be positive`);
  }
  if (!Number.isInteger(config.nightChat.maxRounds) || config.nightChat.maxRounds < 1) {
    errors.push("nightChat.maxRounds must be a positive integer");
  }
  if (!Number.isInteger(config.debate.laps) || config.debate.laps < 0) {
    errors.push("debate.laps must be a non-negative integer");
  }
  return errors;
}
