import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import pg from 'pg';
import { attachApiErrorHandler, createApp } from '../server/app.ts';
import { parseEnv } from '../server/config/env.ts';
import { buildPgConnectionConfig, SUPABASE_ROOT_2021_CA_PEM } from '../server/config/postgresSsl.ts';
import { errorHandler } from '../server/middleware/errorHandler.ts';
import { createDatabaseService } from '../server/services/database.ts';
import { sanitizeForLog } from '../server/services/logger.ts';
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

test('buildPgConnectionConfig embeds verified Supabase Root 2021 CA and prevents sslmode from wiping ssl.ca in pg.Pool', async () => {
  const rootCert = new crypto.X509Certificate(SUPABASE_ROOT_2021_CA_PEM);
  assert.equal(
    rootCert.fingerprint256,
    '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA',
  );

  const poolerUrl =
    'postgresql://postgres.proj:MyPass@aws-0-eu-west-2.pooler.supabase.com:5432/postgres?sslmode=require&schema=public';
  const cfg = buildPgConnectionConfig(poolerUrl, '"-----BEGIN CERTIFICATE-----\\nCUSTOM\\n-----END CERTIFICATE-----"');

  assert.equal(cfg.connectionString.includes('sslmode='), false);
  assert.equal(cfg.connectionString.includes('schema=public'), true);
  assert.equal(cfg.ssl?.rejectUnauthorized, true);
  assert.ok(Array.isArray(cfg.ssl?.ca));
  assert.ok(cfg.ssl.ca.includes(SUPABASE_ROOT_2021_CA_PEM));
  assert.ok(cfg.ssl.ca.includes('-----BEGIN CERTIFICATE-----\nCUSTOM\n-----END CERTIFICATE-----'));

  const pool = new pg.Pool({
    connectionString: cfg.connectionString,
    ...(cfg.ssl ? { ssl: cfg.ssl } : {}),
  });
  try {
    const resolvedSsl = pool.options.ssl as { ca?: unknown; rejectUnauthorized?: boolean } | undefined;
    assert.equal(resolvedSsl?.rejectUnauthorized, true);
    assert.ok(Array.isArray(resolvedSsl?.ca));
    assert.ok(resolvedSsl.ca.includes(SUPABASE_ROOT_2021_CA_PEM));
  } finally {
    await pool.end();
  }

  // Respects explicit sslmode=disable and leaves local URLs untouched
  const disabled = buildPgConnectionConfig(
    'postgresql://postgres:pass@aws-0-eu-west-2.pooler.supabase.com:5432/postgres?sslmode=disable',
  );
  assert.equal(disabled.ssl, undefined);
  assert.ok(disabled.connectionString.includes('sslmode=disable'));

  const local = buildPgConnectionConfig('postgresql://postgres:pass@127.0.0.1:5432/wintershield');
  assert.equal(local.ssl, undefined);
});

test('errorHandler maps Prisma P1xxx connectivity/TLS errors to HTTP 503 DATABASE_UNAVAILABLE', async () => {
  const app = express();
  app.use((req, _res, next) => {
    req.requestId = 'req-p1011-test';
    next();
  });
  app.get('/tls-fail', (_req, _res, next) => {
    const err = Object.assign(new Error('Error opening a TLS connection'), {
      name: 'PrismaClientKnownRequestError',
      code: 'P1011',
    });
    next(err);
  });
  app.get('/query-fail', (_req, _res, next) => {
    const err = Object.assign(new Error('Unexpected constraint'), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2003',
    });
    next(err);
  });
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const tlsRes = await fetch(`${baseUrl}/tls-fail`);
    assert.equal(tlsRes.status, 503);
    const tlsBody = ApiErrorResponseSchema.parse(await tlsRes.json());
    assert.equal(tlsBody.error.code, 'DATABASE_UNAVAILABLE');

    const queryRes = await fetch(`${baseUrl}/query-fail`);
    assert.equal(queryRes.status, 500);
    const queryBody = ApiErrorResponseSchema.parse(await queryRes.json());
    assert.equal(queryBody.error.code, 'DATABASE_ERROR');
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test('sanitizeForLog preserves safe error code while redacting PostgreSQL URIs', () => {
  const err = Object.assign(
    new Error('Failed on postgresql://user:Secret123@db.example.supabase.co:5432/postgres'),
    { code: 'P1011' },
  );
  const sanitized = sanitizeForLog(err) as { name: string; code?: string; message: string };
  assert.equal(sanitized.code, 'P1011');
  assert.equal(sanitized.message.includes('Secret123'), false);
  assert.equal(sanitized.message.includes('[REDACTED_POSTGRES_URI]'), true);
});

