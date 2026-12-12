/* @name insertGame */
INSERT INTO games (owner_id, config)
VALUES (:ownerId!, :config!)
RETURNING id, created_at AS "createdAt";

/*
  @name insertSeats
  @param seats -> ((gameId!, seat!, controller!, userId, personaId, role!)...)
*/
INSERT INTO game_seats (game_id, seat, controller, user_id, persona_id, role)
VALUES :seats;

/* @name getGameForUser */
SELECT g.id, g.status, g.config, g.winner, g.created_at AS "createdAt", g.finished_at AS "finishedAt"
FROM games g
WHERE g.id = :gameId! AND g.owner_id = :userId!;

/* @name getSeats */
SELECT seat, controller, user_id AS "userId", persona_id AS "personaId", role
FROM game_seats
WHERE game_id = :gameId!
ORDER BY seat;

/* @name getEvents */
SELECT seq, type, visibility, payload, created_at AS "createdAt"
FROM game_events
WHERE game_id = :gameId!
ORDER BY seq;

/*
  @name appendEvents
  @param events -> ((gameId!, seq!, type!, visibility!, payload!)...)
*/
INSERT INTO game_events (game_id, seq, type, visibility, payload)
VALUES :events;

/* @name finishGame */
UPDATE games
SET status = 'finished', winner = :winner!, finished_at = now(), updated_at = now()
WHERE id = :gameId!;

/* @name touchGame */
UPDATE games SET updated_at = now() WHERE id = :gameId!;

/* @name listGamesForUser */
SELECT id, status, winner, created_at AS "createdAt", finished_at AS "finishedAt"
FROM games
WHERE owner_id = :userId!
ORDER BY created_at DESC
LIMIT :limit!;

/* @name getGameById */
SELECT id, owner_id AS "ownerId", status, config, winner, created_at AS "createdAt", finished_at AS "finishedAt"
FROM games
WHERE id = :gameId!;

/* @name getUserName */
SELECT name FROM users WHERE id = :userId!;
