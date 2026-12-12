/** Types generated for queries found in "src/server/db/queries/games.sql" */
import { PreparedQuery } from '@pgtyped/runtime';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type NumberOrString = number | string;

/** 'InsertGame' parameters type */
export interface IInsertGameParams {
  config: Json;
  ownerId: string;
}

/** 'InsertGame' return type */
export interface IInsertGameResult {
  createdAt: Date;
  id: string;
}

/** 'InsertGame' query type */
export interface IInsertGameQuery {
  params: IInsertGameParams;
  result: IInsertGameResult;
}

const insertGameIR: any = {"usedParamSet":{"ownerId":true,"config":true},"params":[{"name":"ownerId","required":true,"transform":{"type":"scalar"},"locs":[{"a":45,"b":53}]},{"name":"config","required":true,"transform":{"type":"scalar"},"locs":[{"a":56,"b":63}]}],"statement":"INSERT INTO games (owner_id, config)\nVALUES (:ownerId!, :config!)\nRETURNING id, created_at AS \"createdAt\""};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO games (owner_id, config)
 * VALUES (:ownerId!, :config!)
 * RETURNING id, created_at AS "createdAt"
 * ```
 */
export const insertGame = new PreparedQuery<IInsertGameParams,IInsertGameResult>(insertGameIR);


/** 'InsertSeats' parameters type */
export interface IInsertSeatsParams {
  seats: readonly ({
    gameId: string,
    seat: number,
    controller: string,
    userId: string | null | void,
    personaId: string | null | void,
    role: string
  })[];
}

/** 'InsertSeats' return type */
export type IInsertSeatsResult = void;

/** 'InsertSeats' query type */
export interface IInsertSeatsQuery {
  params: IInsertSeatsParams;
  result: IInsertSeatsResult;
}

const insertSeatsIR: any = {"usedParamSet":{"seats":true},"params":[{"name":"seats","required":false,"transform":{"type":"pick_array_spread","keys":[{"name":"gameId","required":true},{"name":"seat","required":true},{"name":"controller","required":true},{"name":"userId","required":false},{"name":"personaId","required":false},{"name":"role","required":true}]},"locs":[{"a":85,"b":90}]}],"statement":"INSERT INTO game_seats (game_id, seat, controller, user_id, persona_id, role)\nVALUES :seats"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO game_seats (game_id, seat, controller, user_id, persona_id, role)
 * VALUES :seats
 * ```
 */
export const insertSeats = new PreparedQuery<IInsertSeatsParams,IInsertSeatsResult>(insertSeatsIR);


/** 'GetGameForUser' parameters type */
export interface IGetGameForUserParams {
  gameId: string;
  userId: string;
}

/** 'GetGameForUser' return type */
export interface IGetGameForUserResult {
  config: Json;
  createdAt: Date;
  finishedAt: Date | null;
  id: string;
  status: string;
  winner: string | null;
}

/** 'GetGameForUser' query type */
export interface IGetGameForUserQuery {
  params: IGetGameForUserParams;
  result: IGetGameForUserResult;
}

const getGameForUserIR: any = {"usedParamSet":{"gameId":true,"userId":true},"params":[{"name":"gameId","required":true,"transform":{"type":"scalar"},"locs":[{"a":128,"b":135}]},{"name":"userId","required":true,"transform":{"type":"scalar"},"locs":[{"a":154,"b":161}]}],"statement":"SELECT g.id, g.status, g.config, g.winner, g.created_at AS \"createdAt\", g.finished_at AS \"finishedAt\"\nFROM games g\nWHERE g.id = :gameId! AND g.owner_id = :userId!"};

/**
 * Query generated from SQL:
 * ```
 * SELECT g.id, g.status, g.config, g.winner, g.created_at AS "createdAt", g.finished_at AS "finishedAt"
 * FROM games g
 * WHERE g.id = :gameId! AND g.owner_id = :userId!
 * ```
 */
export const getGameForUser = new PreparedQuery<IGetGameForUserParams,IGetGameForUserResult>(getGameForUserIR);


/** 'GetSeats' parameters type */
export interface IGetSeatsParams {
  gameId: string;
}

/** 'GetSeats' return type */
export interface IGetSeatsResult {
  controller: string;
  personaId: string | null;
  role: string;
  seat: number;
  userId: string | null;
}

/** 'GetSeats' query type */
export interface IGetSeatsQuery {
  params: IGetSeatsParams;
  result: IGetSeatsResult;
}

const getSeatsIR: any = {"usedParamSet":{"gameId":true},"params":[{"name":"gameId","required":true,"transform":{"type":"scalar"},"locs":[{"a":110,"b":117}]}],"statement":"SELECT seat, controller, user_id AS \"userId\", persona_id AS \"personaId\", role\nFROM game_seats\nWHERE game_id = :gameId!\nORDER BY seat"};

/**
 * Query generated from SQL:
 * ```
 * SELECT seat, controller, user_id AS "userId", persona_id AS "personaId", role
 * FROM game_seats
 * WHERE game_id = :gameId!
 * ORDER BY seat
 * ```
 */
export const getSeats = new PreparedQuery<IGetSeatsParams,IGetSeatsResult>(getSeatsIR);


/** 'GetEvents' parameters type */
export interface IGetEventsParams {
  gameId: string;
}

/** 'GetEvents' return type */
export interface IGetEventsResult {
  createdAt: Date;
  payload: Json;
  seq: number;
  type: string;
  visibility: string;
}

/** 'GetEvents' query type */
export interface IGetEventsQuery {
  params: IGetEventsParams;
  result: IGetEventsResult;
}

const getEventsIR: any = {"usedParamSet":{"gameId":true},"params":[{"name":"gameId","required":true,"transform":{"type":"scalar"},"locs":[{"a":98,"b":105}]}],"statement":"SELECT seq, type, visibility, payload, created_at AS \"createdAt\"\nFROM game_events\nWHERE game_id = :gameId!\nORDER BY seq"};

/**
 * Query generated from SQL:
 * ```
 * SELECT seq, type, visibility, payload, created_at AS "createdAt"
 * FROM game_events
 * WHERE game_id = :gameId!
 * ORDER BY seq
 * ```
 */
export const getEvents = new PreparedQuery<IGetEventsParams,IGetEventsResult>(getEventsIR);


/** 'AppendEvents' parameters type */
export interface IAppendEventsParams {
  events: readonly ({
    gameId: string,
    seq: number,
    type: string,
    visibility: string,
    payload: Json
  })[];
}

/** 'AppendEvents' return type */
export type IAppendEventsResult = void;

/** 'AppendEvents' query type */
export interface IAppendEventsQuery {
  params: IAppendEventsParams;
  result: IAppendEventsResult;
}

const appendEventsIR: any = {"usedParamSet":{"events":true},"params":[{"name":"events","required":false,"transform":{"type":"pick_array_spread","keys":[{"name":"gameId","required":true},{"name":"seq","required":true},{"name":"type","required":true},{"name":"visibility","required":true},{"name":"payload","required":true}]},"locs":[{"a":73,"b":79}]}],"statement":"INSERT INTO game_events (game_id, seq, type, visibility, payload)\nVALUES :events"};

/**
 * Query generated from SQL:
 * ```
 * INSERT INTO game_events (game_id, seq, type, visibility, payload)
 * VALUES :events
 * ```
 */
export const appendEvents = new PreparedQuery<IAppendEventsParams,IAppendEventsResult>(appendEventsIR);


/** 'FinishGame' parameters type */
export interface IFinishGameParams {
  gameId: string;
  winner: string;
}

/** 'FinishGame' return type */
export type IFinishGameResult = void;

/** 'FinishGame' query type */
export interface IFinishGameQuery {
  params: IFinishGameParams;
  result: IFinishGameResult;
}

const finishGameIR: any = {"usedParamSet":{"winner":true,"gameId":true},"params":[{"name":"winner","required":true,"transform":{"type":"scalar"},"locs":[{"a":47,"b":54}]},{"name":"gameId","required":true,"transform":{"type":"scalar"},"locs":[{"a":108,"b":115}]}],"statement":"UPDATE games\nSET status = 'finished', winner = :winner!, finished_at = now(), updated_at = now()\nWHERE id = :gameId!"};

/**
 * Query generated from SQL:
 * ```
 * UPDATE games
 * SET status = 'finished', winner = :winner!, finished_at = now(), updated_at = now()
 * WHERE id = :gameId!
 * ```
 */
export const finishGame = new PreparedQuery<IFinishGameParams,IFinishGameResult>(finishGameIR);


/** 'TouchGame' parameters type */
export interface ITouchGameParams {
  gameId: string;
}

/** 'TouchGame' return type */
export type ITouchGameResult = void;

/** 'TouchGame' query type */
export interface ITouchGameQuery {
  params: ITouchGameParams;
  result: ITouchGameResult;
}

const touchGameIR: any = {"usedParamSet":{"gameId":true},"params":[{"name":"gameId","required":true,"transform":{"type":"scalar"},"locs":[{"a":47,"b":54}]}],"statement":"UPDATE games SET updated_at = now() WHERE id = :gameId!"};

/**
 * Query generated from SQL:
 * ```
 * UPDATE games SET updated_at = now() WHERE id = :gameId!
 * ```
 */
export const touchGame = new PreparedQuery<ITouchGameParams,ITouchGameResult>(touchGameIR);


/** 'ListGamesForUser' parameters type */
export interface IListGamesForUserParams {
  limit: NumberOrString;
  userId: string;
}

/** 'ListGamesForUser' return type */
export interface IListGamesForUserResult {
  createdAt: Date;
  finishedAt: Date | null;
  id: string;
  status: string;
  winner: string | null;
}

/** 'ListGamesForUser' query type */
export interface IListGamesForUserQuery {
  params: IListGamesForUserParams;
  result: IListGamesForUserResult;
}

const listGamesForUserIR: any = {"usedParamSet":{"userId":true,"limit":true},"params":[{"name":"userId","required":true,"transform":{"type":"scalar"},"locs":[{"a":110,"b":117}]},{"name":"limit","required":true,"transform":{"type":"scalar"},"locs":[{"a":150,"b":156}]}],"statement":"SELECT id, status, winner, created_at AS \"createdAt\", finished_at AS \"finishedAt\"\nFROM games\nWHERE owner_id = :userId!\nORDER BY created_at DESC\nLIMIT :limit!"};

/**
 * Query generated from SQL:
 * ```
 * SELECT id, status, winner, created_at AS "createdAt", finished_at AS "finishedAt"
 * FROM games
 * WHERE owner_id = :userId!
 * ORDER BY created_at DESC
 * LIMIT :limit!
 * ```
 */
export const listGamesForUser = new PreparedQuery<IListGamesForUserParams,IListGamesForUserResult>(listGamesForUserIR);


/** 'GetGameById' parameters type */
export interface IGetGameByIdParams {
  gameId: string;
}

/** 'GetGameById' return type */
export interface IGetGameByIdResult {
  config: Json;
  createdAt: Date;
  finishedAt: Date | null;
  id: string;
  ownerId: string;
  status: string;
  winner: string | null;
}

/** 'GetGameById' query type */
export interface IGetGameByIdQuery {
  params: IGetGameByIdParams;
  result: IGetGameByIdResult;
}

const getGameByIdIR: any = {"usedParamSet":{"gameId":true},"params":[{"name":"gameId","required":true,"transform":{"type":"scalar"},"locs":[{"a":135,"b":142}]}],"statement":"SELECT id, owner_id AS \"ownerId\", status, config, winner, created_at AS \"createdAt\", finished_at AS \"finishedAt\"\nFROM games\nWHERE id = :gameId!"};

/**
 * Query generated from SQL:
 * ```
 * SELECT id, owner_id AS "ownerId", status, config, winner, created_at AS "createdAt", finished_at AS "finishedAt"
 * FROM games
 * WHERE id = :gameId!
 * ```
 */
export const getGameById = new PreparedQuery<IGetGameByIdParams,IGetGameByIdResult>(getGameByIdIR);


/** 'GetUserName' parameters type */
export interface IGetUserNameParams {
  userId: string;
}

/** 'GetUserName' return type */
export interface IGetUserNameResult {
  name: string;
}

/** 'GetUserName' query type */
export interface IGetUserNameQuery {
  params: IGetUserNameParams;
  result: IGetUserNameResult;
}

const getUserNameIR: any = {"usedParamSet":{"userId":true},"params":[{"name":"userId","required":true,"transform":{"type":"scalar"},"locs":[{"a":34,"b":41}]}],"statement":"SELECT name FROM users WHERE id = :userId!"};

/**
 * Query generated from SQL:
 * ```
 * SELECT name FROM users WHERE id = :userId!
 * ```
 */
export const getUserName = new PreparedQuery<IGetUserNameParams,IGetUserNameResult>(getUserNameIR);


