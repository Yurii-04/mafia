/** Seat number at the table, 1-based. Seat 0 is reserved for the host (narrator). */
export type Seat = number;

export const HOST_SEAT: Seat = 0;

export type Team = "town" | "mafia";

export type RoleId = "civilian" | "sheriff" | "doctor" | "mafia" | "don";

/** Who makes decisions for a seat. The core treats both the same way. */
export type Controller = "human" | "agent";

export type Locale = "uk" | "en" | "ru";
