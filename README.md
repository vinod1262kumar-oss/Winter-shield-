# WinterShield — Foundation Build 01

WinterShield is an offline-first winter emergency coordination platform. This repository contains **Foundation Build 01**: the minimal web shell, versioned Node.js/Express REST API (`/api/v1`), shared Zod API contracts, and PostgreSQL + Prisma migration foundation.

## Locked Architecture

- **Web Frontend (`src/`)**: React 19, TypeScript, Vite, Tailwind CSS v4.
- **Backend API (`server/`, `server.ts`)**: Node.js, TypeScript, Express, Zod validation, Helmet, CORS, structured JSON logging, and graceful shutdown.
- **Database (`prisma/`)**: PostgreSQL only, managed via Prisma ORM (`@prisma/client` + `@prisma/adapter-pg`) and SQL migrations in `prisma/migrations/`.
- **Shared Contracts (`shared/`)**: Zod schemas and inferred TypeScript types shared across frontend and backend.
- **Native Android (Planned)**: Separate Kotlin + Jetpack Compose application using HTTPS REST (`/api/v1`) and Room local storage (see `docs/android-integration.md`).

## Project Structure

```text
.
├── .env.example
├── index.html
├── metadata.json
├── package.json
├── prisma.config.ts
├── server.ts
├── prisma/
│   ├── schema.prisma
│   └── migrations/
│       ├── migration_lock.toml
│       └── 20261206000000_init_foundation/
│           └── migration.sql
├── server/
│   ├── app.ts
│   ├── config/
│   │   └── env.ts
│   ├── middleware/
│   │   ├── errorHandler.ts
│   │   ├── requestLogger.ts
│   │   └── validate.ts
│   ├── routes/
│   │   └── v1/
│   │       ├── health.ts
│   │       └── index.ts
│   └── services/
│       ├── database.ts
│       └── logger.ts
├── shared/
│   ├── constants.ts
│   ├── index.ts
│   └── schemas.ts
├── src/
│   ├── App.tsx
│   ├── components/
│   │   └── ShieldMark.tsx
│   ├── index.css
│   ├── main.tsx
│   └── services/
│       └── statusApi.ts
├── tests/
│   ├── api.test.ts
│   └── env.test.ts
└── docs/
    ├── android-integration.md
    ├── architecture.md
    ├── database.md
    └── security.md
```

## Environment Variables

Configure server variables via AI Studio Secrets or a local `.env` file (never committed). See `.env.example`:

- `DATABASE_URL` — PostgreSQL connection string (server-side only). If omitted, the server starts in an explicitly unconfigured state (`/api/v1/health` returns `200 OK`, `/api/v1/ready` returns `503` with `state: "unconfigured"`).
- `PORT` — HTTP listening port (defaults to `3000`).
- `NODE_ENV` — `development` | `test` | `production`.
- `CORS_ORIGIN` — Comma-separated list of allowed HTTP/HTTPS browser origins.

## Common Commands

```bash
npm run dev                  # Start Express + Vite dev server on port 3000
npm run build                # Build production frontend bundle to dist/
npm run lint                 # TypeScript type-check (tsc --noEmit)
npm test                     # Run backend and env validation tests
npm run prisma:generate      # Regenerate Prisma Client
npm run prisma:migrate:deploy # Apply pending Prisma migrations to PostgreSQL
```

## Documentation

- [Architecture Overview](docs/architecture.md)
- [Database & Migrations](docs/database.md)
- [Security Baseline](docs/security.md)
- [Android Integration Guide](docs/android-integration.md)
test: verify non-admin organisation approval is forbidden
