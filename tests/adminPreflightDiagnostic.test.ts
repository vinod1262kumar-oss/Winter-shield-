import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { attachApiErrorHandler, createApp } from '../server/app.ts';
import { parseEnv } from '../server/config/env.ts';
import {
  createSanitizedPreflightFailure,
  sanitizePreflightReport,
  type PreflightReport,
  type SanitizedPreflightSnapshot,
} from '../server/services/adminBootstrapPreflight.ts';
import { AdminBootstrapError } from '../server/services/bootstrapValidation.ts';
import type { DatabaseService } from '../server/services/database.ts';

async function withServer(
  options: Parameters<typeof createApp>[0],
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = createApp(options);
  attachApiErrorHandler(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral HTTP port for diagnostic test.');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

function createTrackingDatabaseService(): {
  database: DatabaseService;
  getClientCalls: () => number;
  getReadinessCalls: () => number;
} {
  let clientCalls = 0;
  let readinessCalls = 0;

  return {
    database: {
      isConfigured: () => true,
      async checkReadiness() {
        readinessCalls += 1;
        return {
          configured: true,
          reachable: true,
          state: 'connected',
          message: 'PostgreSQL connection verified.',
        };
      },
      getClient() {
        clientCalls += 1;
        return null;
      },
      async disconnect() {},
    },
    getClientCalls: () => clientCalls,
    getReadinessCalls: () => readinessCalls,
  };
}

function buildSampleReport(secretUid: string, secretProfileId: string): PreflightReport {
  return {
    readOnly: true,
    outcome: 'already_bootstrapped',
    canBootstrap: false,
    authSubject: secretUid,
    checks: {
      directUrlConfigured: true,
      directUrlPort: '5432',
      databaseReachable: true,
      readOnlyTransactionActive: true,
      authUsersTableExists: true,
      authUsersReadable: true,
      authUserExists: true,
      authUserNotSoftDeleted: true,
      profilesTableReady: true,
      activePlatformAdminExists: true,
      activePlatformAdminCount: 1,
      existingProfileForUid: {
        exists: true,
        profileId: secretProfileId,
        role: 'PLATFORM_ADMIN',
        accountStatus: 'ACTIVE',
        linkedViaAuthSubject: true,
      },
    },
    reason: `Profile ${secretProfileId} already exists for UID ${secretUid}.`,
  };
}

test('Disabled diagnostic feature returns 404 even with a token', async () => {
  const { database } = createTrackingDatabaseService();
  const env = parseEnv({ NODE_ENV: 'test' });
  const token = 'high-entropy-diagnostic-token-example-123456';

  await withServer(
    {
      env,
      database,
      preflightDiagnostic: {
        enabled: false,
        readToken: token,
        getSnapshot: () => null,
      },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 404);
      const body = (await res.json()) as { success: boolean; error: { code: string } };
      assert.equal(body.success, false);
      assert.equal(body.error.code, 'NOT_FOUND');
      assert.equal(res.headers.get('x-ratelimit-limit'), null);
    },
  );

  // Also returns 404 when preflightDiagnostic option is omitted entirely
  await withServer({ env, database }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`);
    assert.equal(res.status, 404);
  });
});

test('Missing, invalid, unconfigured, or query-parameter diagnostic tokens are rejected fail-closed', async () => {
  const { database, getClientCalls, getReadinessCalls } = createTrackingDatabaseService();
  const env = parseEnv({ NODE_ENV: 'test' });
  const token = 'high-entropy-diagnostic-token-value-987654321';
  const secretUid = crypto.randomUUID();
  const snapshot = sanitizePreflightReport(buildSampleReport(secretUid, crypto.randomUUID()));

  await withServer(
    {
      env,
      database,
      preflightDiagnostic: {
        enabled: true,
        readToken: token,
        getSnapshot: () => snapshot,
      },
    },
    async (baseUrl) => {
      const missingRes = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`);
      assert.equal(missingRes.status, 401);

      const badSchemeRes = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`, {
        headers: { Authorization: `Basic ${token}` },
      });
      assert.equal(badSchemeRes.status, 401);

      const wrongTokenRes = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`, {
        headers: { Authorization: 'Bearer wrong-token' },
      });
      assert.equal(wrongTokenRes.status, 401);

      const queryTokenRes = await fetch(
        `${baseUrl}/api/v1/internal/admin-preflight-diagnostic?token=${token}`,
      );
      assert.equal(queryTokenRes.status, 401);

      const queryWithHeaderRes = await fetch(
        `${baseUrl}/api/v1/internal/admin-preflight-diagnostic?access_token=${token}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      assert.equal(queryWithHeaderRes.status, 401);
    },
  );

  // Server-side token unset fails closed with 503
  await withServer(
    {
      env,
      database,
      preflightDiagnostic: {
        enabled: true,
        readToken: undefined,
        getSnapshot: () => snapshot,
      },
    },
    async (baseUrl) => {
      const unconfiguredRes = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(unconfiguredRes.status, 503);
      const body = (await unconfiguredRes.json()) as { success: boolean; error: { code: string } };
      assert.equal(body.success, false);
      assert.equal(body.error.code, 'DIAGNOSTIC_AUTH_UNCONFIGURED');
    },
  );

  assert.equal(getClientCalls(), 0);
  assert.equal(getReadinessCalls(), 0);
});

test('Valid token retrieves allowlisted in-memory snapshot without UID/authSubject or DB reruns', async () => {
  const { database, getClientCalls, getReadinessCalls } = createTrackingDatabaseService();
  const env = parseEnv({ NODE_ENV: 'test' });
  const token = 'valid-high-entropy-diagnostic-secret-token-abc123';
  const secretUid = crypto.randomUUID().toLowerCase();
  const secretProfileId = crypto.randomUUID().toLowerCase();

  let snapshotCalls = 0;
  const snapshot = sanitizePreflightReport(buildSampleReport(secretUid, secretProfileId));

  await withServer(
    {
      env,
      database,
      preflightDiagnostic: {
        enabled: true,
        readToken: token,
        getSnapshot: () => {
          snapshotCalls += 1;
          return snapshot;
        },
      },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');

      const rawText = await res.text();
      assert.equal(rawText.includes(secretUid), false);
      assert.equal(rawText.includes(secretProfileId), false);
      assert.equal(rawText.includes('authSubject'), false);
      assert.equal(rawText.includes('profileId'), false);
      assert.equal(rawText.includes(token), false);

      const parsed = JSON.parse(rawText) as {
        success: boolean;
        data: SanitizedPreflightSnapshot;
      };
      assert.equal(parsed.success, true);
      assert.deepEqual(Object.keys(parsed.data).sort(), [
        'canBootstrap',
        'checks',
        'outcome',
        'readOnly',
        'reason',
      ]);
      assert.equal(parsed.data.readOnly, true);
      assert.equal(parsed.data.outcome, 'already_bootstrapped');
      assert.equal(parsed.data.canBootstrap, false);
      assert.equal(parsed.data.checks.existingProfileForUid.exists, true);
      assert.equal(parsed.data.checks.existingProfileForUid.role, 'PLATFORM_ADMIN');
      assert.equal(
        Object.prototype.hasOwnProperty.call(parsed.data.checks.existingProfileForUid, 'profileId'),
        false,
      );

      // Repeated request reads same cached snapshot without touching database
      const res2 = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res2.status, 200);
    },
  );

  assert.equal(snapshotCalls, 2);
  assert.equal(getClientCalls(), 0);
  assert.equal(getReadinessCalls(), 0);
});

test('Missing snapshot fails closed and sanitized startup failure snapshot preserves canBootstrap=false', async () => {
  const { database } = createTrackingDatabaseService();
  const env = parseEnv({ NODE_ENV: 'test' });
  const token = 'valid-diagnostic-token-for-failure-test-xyz789';

  await withServer(
    {
      env,
      database,
      preflightDiagnostic: {
        enabled: true,
        readToken: token,
        getSnapshot: () => null,
      },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 503);
      const body = (await res.json()) as { success: boolean; error: { code: string } };
      assert.equal(body.success, false);
      assert.equal(body.error.code, 'PREFLIGHT_RESULT_UNAVAILABLE');
    },
  );

  const secretUri = 'postgresql://postgres:TopSecret99@host.example:5432/postgres';
  const failureSnapshot = createSanitizedPreflightFailure(
    new AdminBootstrapError('INVALID_INPUT', `Failed near ${secretUri}`),
    true,
  );

  await withServer(
    {
      env,
      database,
      preflightDiagnostic: {
        enabled: true,
        readToken: token,
        getSnapshot: () => failureSnapshot,
      },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.equal(text.includes('TopSecret99'), false);
      const body = JSON.parse(text) as { success: boolean; data: SanitizedPreflightSnapshot };
      assert.equal(body.success, true);
      assert.equal(body.data.outcome, 'preflight_failed');
      assert.equal(body.data.canBootstrap, false);
    },
  );
});

test('Rate limiting blocks excessive requests and existing routes/authentication remain unaffected', async () => {
  const { database } = createTrackingDatabaseService();
  const env = parseEnv({ NODE_ENV: 'test' });
  const token = 'rate-limit-diagnostic-token-secret-456789';
  const snapshot = sanitizePreflightReport(
    buildSampleReport(crypto.randomUUID(), crypto.randomUUID()),
  );

  await withServer(
    {
      env,
      database,
      preflightDiagnostic: {
        enabled: true,
        readToken: token,
        getSnapshot: () => snapshot,
      },
    },
    async (baseUrl) => {
      // Diagnostic token must NEVER authorize existing protected routes
      const helpReqRes = await fetch(`${baseUrl}/api/v1/help-requests`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(helpReqRes.status, 503); // AUTH_PROVIDER_UNCONFIGURED (fail-closed)

      const adminRes = await fetch(`${baseUrl}/api/v1/admin/profiles/${crypto.randomUUID()}/role`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ role: 'PLATFORM_ADMIN', reason: 'Attempt diagnostic token reuse' }),
      });
      assert.equal(adminRes.status, 503);

      // Health route remains operational
      const healthRes = await fetch(`${baseUrl}/api/v1/health`);
      assert.equal(healthRes.status, 200);

      // Rate limiter allows 20 requests and rejects the 21st with 429
      for (let i = 0; i < 20; i += 1) {
        const res = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`, {
          headers: { Authorization: 'Bearer invalid-probe' },
        });
        assert.equal(res.status, 401);
      }

      const limitedRes = await fetch(`${baseUrl}/api/v1/internal/admin-preflight-diagnostic`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(limitedRes.status, 429);
      const body = (await limitedRes.json()) as { success: boolean; error: { code: string } };
      assert.equal(body.success, false);
      assert.equal(body.error.code, 'RATE_LIMIT_EXCEEDED');
    },
  );
});
