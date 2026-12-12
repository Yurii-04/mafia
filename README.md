# AI Mafia

Sport mafia in a Google Meet–style call: you and AI agents with voices and lip-synced faces.
Architecture and decisions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Setup

```bash
cp .env.example .env        # then fill in the keys
npm install
npm run db:up               # Postgres 17 in Docker on localhost:5434
npm run db:migrate          # apply migrations + dump db/schema.sql
npm run dev                 # http://localhost:3000
```

## Database workflow

| Command                 | What it does                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `npm run db:new <name>` | create a new dbmate migration in `db/migrations`                                   |
| `npm run db:migrate`    | apply pending migrations, refresh `db/schema.sql`                                  |
| `npm run db:rollback`   | roll back the last migration                                                       |
| `npm run db:types`      | regenerate typed queries from `src/server/db/queries/*.sql` (needs the DB running) |

Queries are written as raw SQL in `src/server/db/queries/*.sql`; PgTyped generates
`*.queries.ts` next to them. PgTyped needs the TypeScript ≤5 compiler API, so it runs in an
isolated `npx` environment with TypeScript 5.9 while the project itself uses TypeScript 7.

## Other scripts

`npm run typecheck` · `npm run lint` · `npm run format`
