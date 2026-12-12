-- migrate:up

-- One game = one table of players. Status is text + check (easier to evolve than enums).
create table games (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references users (id) on delete cascade,
  status       text not null default 'active' check (status in ('active', 'finished', 'abandoned')),
  config       jsonb not null,
  winner       text check (winner in ('town', 'mafia')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index games_owner_created_idx on games (owner_id, created_at desc);

-- A seat is controlled either by a human (user) or by an AI agent (persona).
-- `role` is secret: it is only ever revealed to clients through visible events.
create table game_seats (
  game_id     uuid not null references games (id) on delete cascade,
  seat        smallint not null check (seat >= 1),
  controller  text not null check (controller in ('human', 'agent')),
  user_id     uuid references users (id) on delete set null,
  persona_id  text,
  role        text not null,
  primary key (game_id, seat),
  check (
    (controller = 'human' and persona_id is null)
    or (controller = 'agent' and persona_id is not null and user_id is null)
  )
);
create index game_seats_user_idx on game_seats (user_id) where user_id is not null;

-- Append-only event log: the single source of truth for a game.
-- The (game_id, seq) primary key doubles as optimistic concurrency control.
-- visibility: 'public' | 'team:mafia' | 'seat:<n>'
create table game_events (
  game_id     uuid not null references games (id) on delete cascade,
  seq         integer not null check (seq >= 1),
  type        text not null,
  visibility  text not null,
  payload     jsonb not null,
  created_at  timestamptz not null default now(),
  primary key (game_id, seq)
);

-- migrate:down
drop table if exists game_events;
drop table if exists game_seats;
drop table if exists games;
