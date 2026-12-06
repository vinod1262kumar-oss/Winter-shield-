import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { attachApiErrorHandler, createApp } from '../server/app.ts';
import { parseEnv } from '../server/config/env.ts';
import { createDatabaseService } from '../server/services/database.ts';
import {
  ApiErrorResponseSchema,
  HealthResponseSchema,
  ReadinessResponseSchema,
} from '../shared/index.ts';

async function withTestServer(
  rawEnv: Record<string, string | undefined>,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const env = parseEnv({ NODE_ENV: 'test', PORT: '3000', ...rawEnv });
  const database = createDatabaseService(env);
  const app = createApp({ env, database });
  attachApiErrorHandler(app);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await database.disconnect();
  }
}

test('GET /api/v1/health returns valid health response and security headers', async () => {
  await withTestServer({}, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.ok(res.headers.get('x-request-id'));

    const json = await res.json();
    const parsed = HealthResponseSchema.parse(json);
    assert.equal(parsed.data.applicationName, 'WinterShield');
    assert.equal(parsed.data.apiVersion, 'v1');
    assert.equal(parsed.data.status, 'ok');
    assert.equal('database' in parsed.data, false);
  });
});

test('GET /api/v1/ready reports unconfigured (503) when DATABASE_URL is absent', async () => {
  await withTestServer({}, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/v1/ready`);
    assert.equal(res.status, 503);

    const json = await res.json();
    const parsed = ReadinessResponseSchema.parse(json);
    assert.equal(parsed.data.status, 'unavailable');
    assert.equal(parsed.data.database.configured, false);
    assert.equal(parsed.data.database.reachable, false);
    assert.equal(parsed.data.database.state, 'unconfigured');
  });
});

test('GET /api/v1/ready reports unreachable (503) without leaking DATABASE_URL credentials', async () => {
  const secretDbUrl = 'postgresql://winteruser:TopSecretPass99@127.0.0.1:59999/wintershield';
  await withTestServer({ DATABASE_URL: secretDbUrl }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/v1/ready`);
    assert.equal(res.status, 503);

    const rawText = await res.text();
    assert.equal(rawText.includes('TopSecretPass99'), false);
    assert.equal(rawText.includes('winteruser'), false);
    assert.equal(rawText.includes('59999'), false);

    const parsed = ReadinessResponseSchema.parse(JSON.parse(rawText));
    assert.equal(parsed.data.status, 'unavailable');
    assert.equal(parsed.data.database.configured, true);
    assert.equal(parsed.data.database.reachable, false);
    assert.equal(parsed.data.database.state, 'unreachable');
  });
});

test('Unknown /api/v1 routes return standardized 404 ApiErrorResponse', async () => {
  await withTestServer({}, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/v1/unknown-route`);
    assert.equal(res.status, 404);

    const json = await res.json();
    const parsed = ApiErrorResponseSchema.parse(json);
    assert.equal(parsed.success, false);
    assert.equal(parsed.error.code, 'NOT_FOUND');
  });
});
