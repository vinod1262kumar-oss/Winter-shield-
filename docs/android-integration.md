# Android Integration Architecture (Kotlin + Jetpack Compose Client)

The WinterShield Android application will be built as a **native Kotlin + Jetpack Compose** project and distributed as an APK. It will **not** wrap the web frontend.

## Current Implementation Status

The Android launcher now hosts a native Compose overview with the WinterShield design system. The existing BLE test console remains available as a separate native activity backed by its existing XML layout and BLE manager. Authentication, backend workflows, Room persistence, and WorkManager synchronization are not implemented yet; the Compose overview does not simulate those features.

## 1. Backend HTTPS Communication (`/api/v1`)

The Android client will communicate with this Node.js backend over **HTTPS only** using a typed HTTP client (such as Ktor or Retrofit + OkHttp with Kotlinx Serialization).

- **Base Path**: `https://<api-host>/api/v1/`
- **Pre-Sync Connectivity Gate**:
  1. Call `GET /api/v1/health` to confirm API reachability and server timestamp skew.
  2. Call `GET /api/v1/ready` to confirm PostgreSQL is ready before attempting database-backed sync batches.
- **Standard Envelopes**: Every endpoint returns `{ "success": true, "data": ..., "requestId": "..." }` or `{ "success": false, "error": { "code": "...", "message": "..." }, "requestId": "..." }`, matching `shared/schemas.ts`.
- **TLS & Pinning**: Production builds will enforce Android Network Security Config (`cleartextTrafficPermitted="false"`) and TLS 1.2+/certificate validation.

## 2. Offline-First Local Storage with Room

In winter emergency conditions, cellular connectivity is intermittent or unavailable. Android will treat the **local Room database** as the immediate source of truth for the UI:

- **Local Persistence**: Incidents, shelter snapshots, responder check-ins, and outbox mutations are persisted in Room entities with client-generated UUIDs (`UUID.randomUUID()`), monotonic local timestamps, and a `syncStatus` column (`PENDING_UPLOAD`, `SYNCED`, `CONFLICT`, `FAILED`).
- **UI Observation**: Jetpack Compose screens observe Room `Flow<List<...>>` streams via ViewModels, guaranteeing zero-delay rendering while offline.

## 3. Background Synchronisation Strategy

- **WorkManager Sync Worker**: Uses `WorkManager` with `NetworkType.CONNECTED` constraints and exponential backoff to drain the Room outbox whenever connectivity returns.
- **Idempotency**: Every client-originated mutation carries its client-generated UUID (`idempotencyKey`) so retried HTTPS `POST`/`PUT` requests after dropped connections never create duplicate records in PostgreSQL.
- **Delta Pulls**: Subsequent sync endpoints will accept `updatedSince` ISO timestamps (aligned with PostgreSQL `TIMESTAMPTZ(6)` `updated_at` columns) to fetch only changed shelter and status records.
- **Bluetooth Mesh / Peer Relay (Future Milestone)**: Nearby devices without WAN connectivity will exchange signed, size-bounded offline packets over Bluetooth and persist received payloads into Room with provenance metadata so the first device reaching connectivity can relay them to `/api/v1`.
