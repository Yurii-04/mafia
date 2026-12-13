import type { ActionRequest, GameEvent, Stage, Visibility } from "./events";
import { GROUPS, type GroupId, inGroup } from "./roles";
import { type GameState, isAlive, livingSeats, roleOf } from "./state";
import type { RoleId, Seat, Team } from "./types";

export interface Viewer {
  seat: Seat;
  role: RoleId;
}

export function canSee(visibility: Visibility, viewer: Viewer | null): boolean {
  if (visibility === "public") return true;
  if (visibility === "system" || viewer === null) return false;
  if (visibility.startsWith("group:")) return inGroup(viewer.role, visibility.slice(6) as GroupId);
  return visibility === `seat:${viewer.seat}`;
}

/** The events one seat is allowed to know about (`null` = spectator). */
export function visibleEvents<E extends GameEvent>(events: readonly E[], viewer: Viewer | null): E[] {
  return events.filter((e) => canSee(e.visibility, viewer));
}

export function viewerFor(state: GameState, seat: Seat): Viewer {
  return { seat, role: roleOf(state, seat) };
}

/** Everything a client at `seat` needs to render the table right now. */
export interface SeatView {
  seat: Seat;
  role: RoleId;
  alive: boolean;
  /** Night groups this seat belongs to, with all their members (including eliminated ones). */
  groups: { group: GroupId; members: Seat[] }[];
  stage: Stage;
  living: Seat[];
  nominees: Seat[];
  /** Requests addressed to this seat. */
  myRequests: ActionRequest[];
  /** Who the table is waiting for in public (speaker, voters). Night requests stay hidden. */
  waitingFor: Seat[];
  winner: Team | null;
  /** All roles, once the game is over or once you are out of it. */
  roles: RoleId[] | null;
  /** For the Doctor: whom they cannot heal tonight and whether their self-heal is used. */
  heal: { lastNight: Seat | null; selfUsed: boolean } | null;
}

export function seatView(state: GameState, seat: Seat): SeatView {
  const role = roleOf(state, seat);
  return {
    seat,
    role,
    alive: livingSeats(state).includes(seat),
    groups: (Object.keys(GROUPS) as GroupId[])
      .filter((g) => inGroup(role, g) && (g === "mafia" || (state.config.roles.sheriff ?? 0) > 1))
      .map((group) => ({
        group,
        members: state.seats.filter((s) => inGroup(s.role, group)).map((s) => s.seat),
      })),
    stage: state.stage,
    living: livingSeats(state),
    nominees: [...state.nominees],
    myRequests: state.awaiting.filter((r) => r.seat === seat),
    waitingFor: state.awaiting
      .filter((r) => r.kind === "speech" || r.kind === "vote" || r.kind === "eliminateAll")
      .map((r) => r.seat),
    winner: state.winner,
    roles: state.winner || !isAlive(state, seat) ? state.seats.map((s) => s.role) : null,
    heal: role === "doctor" ? { lastNight: state.heal.lastNight, selfUsed: state.heal.selfUsed } : null,
  };
}
