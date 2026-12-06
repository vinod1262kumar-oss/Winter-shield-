# WinterShield Architecture (Foundation Build 01)

## 1. System Overview

WinterShield separates presentation, API orchestration, shared validation contracts, and persistence into explicit boundaries so future web dashboards and native Android clients can evolve independently against a single versioned REST contract.

```text
+---------------------------+          HTTPS / JSON (/api/v1)          +---------------------------+
|   Web Shell (React SPA)   | ---------------------------------------> |   Express API (Node.js)   |
|   src/                    |                                          |   server.ts + server/     |
+---------------------------+                                          +---------------------------+
              |                                                                      |
              | Imports Zod schemas & types                                          | Imports Zod schemas & types
              v                                                                      v
+--------------------------------------------------------------------------------------------------+
|                             Shared Contracts (shared/schemas.ts)                                 |
+--------------------------------------------------------------------------------------------------+
                                                                                     |
                                                                                     | Prisma Client + pg Pool
                                                                                     v
                                                                       +---------------------------+
                                                                       |   PostgreSQL Database     |
                                                                       |   prisma/schema.prisma    |
                                                                       +---------------------------+
```

## 2. Backend Layers (`server/`)

- **`server.ts`**: Runtime bootstrapper. Loads `.env` via `dotenv`, validates environment configuration (`loadEnv()`), initializes the Express app (`createApp()`), attaches Vite middleware in development or static `dist/` serving in production, and binds `SIGINT`/`SIGTERM` handlers for graceful shutdown.
- **`server/config/env.ts`**: Pure Zod-based configuration parser (`parseEnv`). Separates environment parsing from process side effects so invalid configuration can be verified deterministically in automated tests.
- **`server/app.ts`**: Configures Express middleware in strict order:
  1. Disable `X-Powered-By` and configure `trust proxy`.
  2. Security headers via `helmet`.
  3. Origin-validated `cors` policy.
  4. Request body size caps (`64kb` for JSON and URL-encoded bodies).
  5. Correlation request IDs and structured request logging (`requestLogger`).
  6. Versioned `/api/v1` router and `/api/*` 404 handler.
  7. Centralized error handler (`attachApiErrorHandler`).
- **`server/routes/v1/health.ts`**:
  - `GET /api/v1/health`: Confirms Express process responsiveness and reports `applicationName`, `apiVersion`, `appVersion`, `status: "ok"`, and ISO timestamp. Never claims database availability.
  - `GET /api/v1/ready`: Executes `database.checkReadiness()` (`SELECT 1` via Prisma) and returns `200 OK` only when PostgreSQL succeeds, or `503 Service Unavailable` when unconfigured or unreachable.
- **`server/services/database.ts`**: Lazily initializes a `pg.Pool` and `PrismaClient` (using `@prisma/adapter-pg`) only when `DATABASE_URL` is configured. Enforces bounded 3-second connection/query timeouts so readiness checks fail fast without hanging clients.

## 3. Shared Contracts (`shared/`)

Both `src/` and `server/` validate payloads against the same Zod schemas (`HealthResponseSchema`, `ReadinessResponseSchema`, `ApiErrorResponseSchema`, `ProfileRoleSchema`, `AccountStatusSchema`). This prevents API drift between frontend UI state and backend JSON responses.

## 4. Planned Expansion Boundary

Future milestones will layer on top of this foundation without altering the core layout:
- Authentication and session verification middleware in `server/middleware/`.
- Domain modules (`alerts`, `shelters`, `incidents`, `sync`) under `server/routes/v1/` and `server/services/`.
- Resident, organisation, and responder workspaces in `src/`.
- Native Kotlin + Jetpack Compose Android client consuming `/api/v1` over HTTPS.
