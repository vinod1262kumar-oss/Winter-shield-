# Android Integration Architecture (Kotlin + Jetpack Compose Client)

The WinterShield Android application will be built as a **native Kotlin + Jetpack Compose** project and distributed as an APK. It will **not** wrap the web frontend.

## Current Implementation Status

The Android launcher hosts a native Compose overview with the WinterShield design system. The existing BLE test console remains available as a separate native activity backed by its existing XML layout and BLE manager. Phase 2 adds Google OAuth using Supabase Authorization Code with PKCE, encrypted local session storage, refresh/sign-out, and a server-authoritative `GET /api/v1/me` profile check. Authentication requires build-time Supabase public client configuration and dashboard allowlisting; a successful APK build does not verify OAuth or a device callback. Room persistence, WorkManager synchronization, and feature-specific backend workflows are not implemented.

### Phase 2 Authentication Configuration

- Supply `WINTERSHIELD_SUPABASE_URL` and `WINTERSHIELD_SUPABASE_ANON_KEY` as Gradle properties or environment variables when building. The anon key is a public client key; never put a service-role key or other secret in the APK.
- The production API origin is explicitly configured as `https://winter-shield.ai.studio`; the Android client calls only `GET /api/v1/me` during this phase and sends the Supabase access token as a bearer token.
- Register the exact Android redirect URI `com.wintershield.app://login-callback` in the Supabase project's Auth redirect URL allowlist. Configure Google as an enabled Supabase Auth provider. Keep the Google OAuth client secret and Supabase provider credentials in Supabase; Google’s authorized redirect URI must be the callback URL shown by the Supabase project.
- The Android manifest handles the custom-scheme callback. The client stores a short-lived PKCE verifier/state transaction with Android Keystore-backed AES-GCM encryption, validates callback scheme/host/state, exchanges the code, and stores the resulting session encrypted. The app uses the system browser and does not embed provider secrets.
- `/api/v1/me` returns `id`, `displayName`, `role`, `accountStatus`, `organisationId`, and `organisationApprovalStatus`. Its middleware rejects missing/invalid identities and inactive accounts. The endpoint does not currently return a separate verification-status or permissions field; the Android app must not infer or locally grant either. Add a verified backend contract before implementing UI that depends on those fields.
- Verify the complete browser-to-app OAuth callback, refresh, sign-out, and server profile states on a physical Android device after dashboard settings and build configuration are supplied. Custom URI schemes are not Android App Links; PKCE and state validation are required protections.

## 1. Backend HTTPS Communication (`/api/v1`)

The Android client communicates with this Node.js backend over **HTTPS only**. Phase 2 uses the platform `HttpsURLConnection` for its single profile request, avoiding a new networking dependency.

- **Base Path**: `https://<api-host>/api/v1/`
- **Pre-Sync Connectivity Gate**:
  1. Call `GET /api/v1/health` to confirm API reachability and server timestamp skew.
  2. Call `GET /api/v1/ready` to confirm PostgreSQL is ready before attempting database-backed sync batches.
- **Standard Envelopes**: Every endpoint returns `{ "success": true, "data": ..., "requestId": "..." }` or `{ "success": false, "error": { "code": "...", "message": "..." }, "requestId": "..." }`, matching `shared/schemas.ts`.
- **TLS & Pinning**: Android requests require HTTPS, the manifest disables cleartext traffic, and platform TLS certificate validation is used. Certificate pinning is not configured.

## 2. Offline-First Local Storage with Room

In winter emergency conditions, cellular connectivity is intermittent or unavailable. Android will treat the **local Room database** as the immediate source of truth for the UI:

- **Local Persistence**: Incidents, shelter snapshots, responder check-ins, and outbox mutations are persisted in Room entities with client-generated UUIDs (`UUID.randomUUID()`), monotonic local timestamps, and a `syncStatus` column (`PENDING_UPLOAD`, `SYNCED`, `CONFLICT`, `FAILED`).
- **UI Observation**: Jetpack Compose screens observe Room `Flow<List<...>>` streams via ViewModels, guaranteeing zero-delay rendering while offline.

## 3. Background Synchronisation Strategy

- **WorkManager Sync Worker**: Uses `WorkManager` with `NetworkType.CONNECTED` constraints and exponential backoff to drain the Room outbox whenever connectivity returns.
- **Idempotency limitation**: The help-request create contract does not accept an idempotency key. Offline packet sync does use `packetId`-based deduplication for verified packet uploads. The Android client must not claim duplicate-safe help-request replay until the backend contract is extended.
- **Delta Pulls**: No help-request delta-pull contract is implemented. Room currently refreshes the verified help-request list and stores permitted snapshots.
- **Bluetooth Mesh / Peer Relay (Future Milestone)**: Nearby devices without WAN connectivity will exchange signed, size-bounded offline packets over Bluetooth and persist received payloads into Room with provenance metadata so the first device reaching connectivity can relay them to `/api/v1`.

## 4. Phase 3 and 4 Native Workspaces

- Resident, organisation-administrator, and responder workspaces are selected from the server-authoritative profile returned by `GET /api/v1/me`.
- Residents use `POST /api/v1/help-requests`, `GET /api/v1/help-requests`, and `GET /api/v1/help-requests/:id/history`.
- Organisation administrators use the help-request list/detail/verification contracts. Restricted actions remain hidden unless `/api/v1/me` reports an approved organisation membership.
- Responders use the help-request list/detail and `PATCH /api/v1/help-requests/:id/assistance` contract. The client only proposes verified assistance transitions; the server remains authoritative.
- Room stores server-confirmed help-request snapshots and a local create-request outbox. It does not cache auth secrets or duplicate the backend database.
- WorkManager does not automatically retry create-request submissions after a lost network response. The outbox is marked `AMBIGUOUS`, and no replay is attempted without backend idempotency support.
- The existing `/api/v1/sync/offline-packets` contract provides `packetId` deduplication for encrypted offline packets, but this Android client does not yet create or verify those packets. BLE remains a harmless demonstration channel and must not carry sensitive emergency data without authenticated peer identity and testable encryption.
