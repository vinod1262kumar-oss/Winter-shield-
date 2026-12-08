import assert from 'node:assert/strict';
import test from 'node:test';
import { EnvValidationError, parseEnv } from '../server/config/env.ts';

test('parseEnv allows unconfigured DATABASE_URL with safe defaults', () => {
  const env = parseEnv({});
  assert.equal(env.nodeEnv, 'development');
  assert.equal(env.port, 3000);
  assert.equal(env.databaseConfigured, false);
  assert.equal(env.databaseUrl, undefined);
  assert.deepEqual(env.corsOrigins, []);
});

test('parseEnv accepts valid PostgreSQL URL and CORS origins', () => {
  const env = parseEnv({
    NODE_ENV: 'production',
    PORT: '8080',
    DATABASE_URL: 'postgresql://wintershield:secret@db.internal:5432/wintershield',
    CORS_ORIGIN: 'https://app.wintershield.org, https://ops.wintershield.org/path',
  });

  assert.equal(env.nodeEnv, 'production');
  assert.equal(env.port, 8080);
  assert.equal(env.databaseConfigured, true);
  assert.deepEqual(env.corsOrigins, [
    'https://app.wintershield.org',
    'https://ops.wintershield.org',
  ]);
});

test('parseEnv rejects invalid PORT safely', () => {
  assert.throws(
    () => parseEnv({ PORT: 'not-a-number' }),
    (err: unknown) => {
      assert.ok(err instanceof EnvValidationError);
      assert.ok(err.issues.some((i) => i.field === 'PORT'));
      return true;
    },
  );

  assert.throws(
    () => parseEnv({ PORT: '70000' }),
    (err: unknown) => err instanceof EnvValidationError,
  );
});

test('parseEnv rejects invalid DATABASE_URL without leaking secret value', () => {
  const secretValue = 'mysql://admin:super_secret_password@10.0.0.5:3306/db';
  assert.throws(
    () => parseEnv({ DATABASE_URL: secretValue }),
    (err: unknown) => {
      assert.ok(err instanceof EnvValidationError);
      assert.ok(err.issues.some((i) => i.field === 'DATABASE_URL'));
      assert.equal(err.message.includes('super_secret_password'), false);
      assert.equal(err.message.includes(secretValue), false);
      return true;
    },
  );
});

test('parseEnv rejects wildcard or malformed CORS_ORIGIN', () => {
  assert.throws(
    () => parseEnv({ CORS_ORIGIN: '*' }),
    (err: unknown) => err instanceof EnvValidationError,
  );

  assert.throws(
    () => parseEnv({ CORS_ORIGIN: 'not-a-valid-origin' }),
    (err: unknown) => err instanceof EnvValidationError,
  );
});

test('parseEnv strips surrounding quotes and encodes unescaped password characters in PostgreSQL URIs', () => {
  const env = parseEnv({
    DATABASE_URL: '"postgresql://postgres:My#Pass@123@db.example.supabase.co:5432/postgres?sslmode=require"',
    CORS_ORIGIN: '"https://app.wintershield.org"',
  });

  assert.equal(env.databaseConfigured, true);
  assert.equal(
    env.databaseUrl,
    'postgresql://postgres:My%23Pass%40123@db.example.supabase.co:5432/postgres?sslmode=require',
  );
  assert.deepEqual(env.corsOrigins, ['https://app.wintershield.org']);
});

test('parseEnv configures Supabase Auth JWKS and HS256 modes cleanly without leaking secrets', () => {
  const jwksEnv = parseEnv({
    SUPABASE_URL: 'https://wintershield-demo.supabase.co/',
  });
  assert.equal(jwksEnv.supabaseAuth.configured, true);
  assert.equal(jwksEnv.supabaseAuth.mode, 'jwks');
  assert.equal(jwksEnv.supabaseAuth.issuer, 'https://wintershield-demo.supabase.co/auth/v1');
  assert.equal(
    jwksEnv.supabaseAuth.jwksUrl,
    'https://wintershield-demo.supabase.co/auth/v1/.well-known/jwks.json',
  );
  assert.equal(jwksEnv.supabaseAuth.jwtSecret, undefined);
  assert.equal(jwksEnv.supabaseAuth.audience, 'authenticated');

  const hs256Secret = 'test-hs256-signing-secret-do-not-leak';
  const hs256Env = parseEnv({
    SUPABASE_URL: 'https://wintershield-demo.supabase.co',
    SUPABASE_JWT_SECRET: hs256Secret,
    SUPABASE_JWT_AUDIENCE: 'wintershield-api',
  });
  assert.equal(hs256Env.supabaseAuth.configured, true);
  assert.equal(hs256Env.supabaseAuth.mode, 'hs256');
  assert.equal(hs256Env.supabaseAuth.jwtSecret, hs256Secret);
  assert.equal(hs256Env.supabaseAuth.jwksUrl, undefined);
  assert.equal(hs256Env.supabaseAuth.audience, 'wintershield-api');

  // Missing issuer when SUPABASE_JWT_SECRET is set throws without echoing secret
  assert.throws(
    () =>
      parseEnv({
        SUPABASE_AUTH_MODE: 'hs256',
        SUPABASE_JWT_SECRET: hs256Secret,
      }),
    (err: unknown) => {
      assert.ok(err instanceof EnvValidationError);
      assert.equal(err.message.includes(hs256Secret), false);
      return true;
    },
  );
});

