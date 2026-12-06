# Database & Migrations (`prisma/`)

WinterShield uses **PostgreSQL** exclusively via **Prisma ORM** (`prisma` 7.x + `@prisma/client` + `@prisma/adapter-pg`).

## Connection Management

- The connection URI is read strictly on the server from `process.env.DATABASE_URL`.
- `prisma.config.ts` points Prisma CLI commands to `prisma/schema.prisma` and `prisma/migrations`.
- At runtime, `server/services/database.ts` instantiates `pg.Pool` and `PrismaClient` lazily only when `DATABASE_URL` is present and valid. When `DATABASE_URL` is unset, the application runs in an explicitly unconfigured state and `/api/v1/ready` returns `503` (`state: "unconfigured"`).

## Initial Foundational Schema

Migration `20261206000000_init_foundation` creates three foundational tables and three PostgreSQL enums. No seed data or fabricated accounts are included.

### Enums

- `ProfileRole`: `RESIDENT`, `RESPONDER`, `ORG_ADMIN`, `PLATFORM_ADMIN`
- `AccountStatus`: `PENDING`, `ACTIVE`, `SUSPENDED`, `ARCHIVED`
- `OrganisationApprovalStatus`: `PENDING`, `APPROVED`, `REJECTED`, `SUSPENDED`

### Tables

1. **`profiles`**
   - `id` (`UUID`, primary key)
   - `display_name` (`VARCHAR(120)`, not null)
   - `role` (`ProfileRole`, default `RESIDENT`, indexed)
   - `account_status` (`AccountStatus`, default `PENDING`, indexed)
   - `created_at` (`TIMESTAMPTZ(6)`, default `now()`)
   - `updated_at` (`TIMESTAMPTZ(6)`, auto-updated)

2. **`organisations`**
   - `id` (`UUID`, primary key)
   - `name` (`VARCHAR(160)`, not null, indexed)
   - `approval_status` (`OrganisationApprovalStatus`, default `PENDING`, indexed)
   - `created_at` (`TIMESTAMPTZ(6)`, default `now()`)
   - `updated_at` (`TIMESTAMPTZ(6)`, auto-updated)

3. **`audit_logs`**
   - `id` (`UUID`, primary key)
   - `actor_id` (`UUID`, nullable, foreign key -> `profiles.id` with `ON DELETE SET NULL`, indexed)
   - `action` (`VARCHAR(100)`, not null)
   - `resource_type` (`VARCHAR(64)`, not null)
   - `resource_id` (`UUID`, nullable; indexed with `resource_type`)
   - `created_at` (`TIMESTAMPTZ(6)`, default `now()`, indexed)

`actor_id` uses `ON DELETE SET NULL` so audit trails remain intact even if a profile is later removed or anonymized.

## Running Migrations

Once `DATABASE_URL` is configured in the server environment:

```bash
npm run prisma:migrate:status
npm run prisma:migrate:deploy
```
