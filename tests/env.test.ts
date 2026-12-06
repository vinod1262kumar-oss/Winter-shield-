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
