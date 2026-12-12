import type { PoolClient } from "pg";
import type { GameConfig, GameEvent, StoredEvent, Team } from "@/core";
import { pool } from "./pool";
import {
  appendEvents,
  finishGame,
  getEvents,
  getGameById,
  getGameForUser,
  getSeats,
  getUserName,
  insertGame,
  insertSeats,
  type Json,
  touchGame,
} from "./queries/games.queries";

export type SeatController =
  { controller: "human"; userId: string } | { controller: "agent"; personaId: string };

export type SeatRecord = SeatController & { seat: number; role: string };

export interface GameRecord {
  id: string;
  ownerId: string;
  status: "active" | "finished" | "abandoned";
  config: GameConfig;
  winner: Team | null;
  createdAt: Date;
}

export interface LoadedGame {
  game: GameRecord;
  seats: SeatRecord[];
  events: StoredEvent[];
}

/** Another writer appended events first; reload and retry. */
export class ConcurrencyError extends Error {
  constructor(gameId: string) {
    super(`Game ${gameId} was changed concurrently`);
  }
}

const json = (value: unknown) => value as Json;

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export async function createGameRecord(input: {
  ownerId: string;
  config: GameConfig;
  seats: SeatRecord[];
  events: GameEvent[];
}): Promise<string> {
  return inTransaction(async (client) => {
    const [game] = await insertGame.run({ ownerId: input.ownerId, config: json(input.config) }, client);
    if (!game) throw new Error("Failed to create game");
    await insertSeats.run(
      {
        seats: input.seats.map((s) => ({
          gameId: game.id,
          seat: s.seat,
          controller: s.controller,
          userId: s.controller === "human" ? s.userId : null,
          personaId: s.controller === "agent" ? s.personaId : null,
          role: s.role,
        })),
      },
      client,
    );
    await insertEvents(client, game.id, 1, input.events);
    return game.id;
  });
}

async function insertEvents(client: PoolClient, gameId: string, firstSeq: number, events: GameEvent[]) {
  if (events.length === 0) return;
  await appendEvents.run(
    {
      events: events.map((e, i) => ({
        gameId,
        seq: firstSeq + i,
        type: e.type,
        visibility: e.visibility,
        payload: json(e.payload),
      })),
    },
    client,
  );
}

/**
 * Appends events after `lastSeq`. The (game_id, seq) primary key rejects a concurrent writer,
 * which then gets a ConcurrencyError and must reload.
 */
export async function appendGameEvents(
  gameId: string,
  lastSeq: number,
  events: GameEvent[],
  winner: Team | null,
): Promise<StoredEvent[]> {
  if (events.length === 0) return [];
  try {
    await inTransaction(async (client) => {
      await insertEvents(client, gameId, lastSeq + 1, events);
      if (winner) await finishGame.run({ gameId, winner }, client);
      else await touchGame.run({ gameId }, client);
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConcurrencyError(gameId);
    throw error;
  }
  return events.map((e, i) => ({ ...e, seq: lastSeq + 1 + i }));
}

function toGameRecord(
  row: {
    id: string;
    status: string;
    config: Json;
    winner: string | null;
    createdAt: Date;
  },
  ownerId: string,
): GameRecord {
  return {
    id: row.id,
    ownerId,
    status: row.status as GameRecord["status"],
    config: row.config as unknown as GameConfig,
    winner: row.winner as Team | null,
    createdAt: row.createdAt,
  };
}

/** Loads a game; with `userId` only if that user owns it. */
export async function loadGame(gameId: string, userId?: string): Promise<LoadedGame | null> {
  let game: GameRecord;
  if (userId) {
    const [row] = await getGameForUser.run({ gameId, userId }, pool);
    if (!row) return null;
    game = toGameRecord(row, userId);
  } else {
    const [row] = await getGameById.run({ gameId }, pool);
    if (!row) return null;
    game = toGameRecord(row, row.ownerId);
  }

  const [seatRows, eventRows] = await Promise.all([
    getSeats.run({ gameId }, pool),
    getEvents.run({ gameId }, pool),
  ]);

  const seats = seatRows.map(
    (r): SeatRecord =>
      r.controller === "human"
        ? { seat: r.seat, role: r.role, controller: "human", userId: r.userId ?? "" }
        : { seat: r.seat, role: r.role, controller: "agent", personaId: r.personaId ?? "" },
  );
  const events = eventRows.map(
    (r) =>
      ({ seq: r.seq, type: r.type, visibility: r.visibility, payload: r.payload }) as unknown as StoredEvent,
  );
  return { game, seats, events };
}

export async function userName(userId: string): Promise<string | null> {
  const [row] = await getUserName.run({ userId }, pool);
  return row?.name ?? null;
}
