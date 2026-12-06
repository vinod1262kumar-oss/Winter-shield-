# Security Baseline (Foundation Build 01)

WinterShield enforces security-by-default across configuration, transport headers, input/output validation, and database isolation.

## 1. Secret & Credential Boundaries

- `DATABASE_URL` is read exclusively in server-side modules (`server/config/env.ts`, `prisma.config.ts`). It is never prefixed with `VITE_`, never bundled into `src/`, and never echoed in API responses or logs.
- `server/services/logger.ts` automatically redacts sensitive field names (`password`, `token`, `secret`, `authorization`, `cookie`, `database_url`, `connectionstring`) and strips `postgres://` or `postgresql://` URIs from error messages before logging.
- `EnvValidationError` reports only the invalid environment variable name and constraint message—never the raw secret value.

## 2. Transport & HTTP Hardening

- **HTTP Headers (`helmet`)**: Disables `X-Powered-By`, enforces `X-Content-Type-Options: nosniff`, sets `Referrer-Policy: no-referrer`, and configures cross-origin resource policies. (`contentSecurityPolicy` and `xFrameOptions` are kept compatible with the AI Studio iframe preview in development and should be tightened with explicit `frame-ancestors` and `script-src` policies at production edge/reverse-proxy termination.)
- **CORS (`cors`)**: Rejects wildcard `*` in `CORS_ORIGIN`. Only explicit HTTP/HTTPS origins from `CORS_ORIGIN` (and `APP_URL` / localhost in development) are permitted for cross-origin browser calls. Requests without an `Origin` header (same-origin requests and future native Android HTTPS clients) are allowed.
- **Payload Limits**: JSON and URL-encoded request bodies are capped at `64kb` (`413 PAYLOAD_TOO_LARGE` on excess).

## 3. Input Validation & Error Hygiene

- All incoming request parameters, queries, and bodies for future endpoints route through `validateRequest()` (`server/middleware/validate.ts`) powered by Zod.
- Centralized error handling (`server/middleware/errorHandler.ts`) maps Zod validation errors, malformed JSON, payload limit errors, and unexpected exceptions to standardized `ApiErrorResponse` payloads without exposing stack traces, SQL errors, or hostnames.

## 4. Access Control Principles (Deferred to Auth Milestone)

- No public unauthenticated administrative routes exist.
- No fake authentication, static demo tokens, or hardcoded credentials are present.
- Future endpoints will never trust a `role` supplied by the browser or client payload; roles will be resolved strictly server-side from verified identity records in `profiles`.
