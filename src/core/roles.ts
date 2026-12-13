import type { RoleId, Team } from "./types";

export type NightAbility = "shoot" | "donCheck" | "sheriffCheck" | "heal";

export interface RoleDefinition {
  id: RoleId;
  team: Team;
  /** What the Sheriff learns when checking this role. */
  sheriffSees: "red" | "black";
  nightAbilities: readonly NightAbility[];
  /** At most one of this role per table. */
  unique: boolean;
}

/**
 * Role registry. Adding a role (doctor, maniac…) means adding an entry here
 * plus a night step in the engine; the rest of the flow does not change.
 */
export const ROLES: Readonly<Record<RoleId, RoleDefinition>> = {
  civilian: { id: "civilian", team: "town", sheriffSees: "red", nightAbilities: [], unique: false },
  sheriff: {
    id: "sheriff",
    team: "town",
    sheriffSees: "red",
    nightAbilities: ["sheriffCheck"],
    unique: true,
  },
  doctor: { id: "doctor", team: "town", sheriffSees: "red", nightAbilities: ["heal"], unique: true },
  mafia: { id: "mafia", team: "mafia", sheriffSees: "black", nightAbilities: ["shoot"], unique: false },
  don: {
    id: "don",
    team: "mafia",
    sheriffSees: "black",
    nightAbilities: ["shoot", "donCheck"],
    unique: true,
  },
};

export const ROLE_IDS = Object.keys(ROLES) as RoleId[];

/**
 * Night groups: players who wake up together and talk privately before acting.
 * The mafia always acts as a group; sheriffs only form one when a table has several.
 */
export type GroupId = "mafia" | "sheriff";

export const GROUPS: Readonly<Record<GroupId, { roles: readonly RoleId[] }>> = {
  mafia: { roles: ["don", "mafia"] },
  sheriff: { roles: ["sheriff"] },
};

export function inGroup(role: RoleId, group: GroupId): boolean {
  return GROUPS[group].roles.includes(role);
}

export function teamOf(role: RoleId): Team {
  return ROLES[role].team;
}
