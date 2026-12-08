import assert from 'node:assert/strict';
import test from 'node:test';
import { logger, sanitizeForLog } from '../server/services/logger.ts';

test('sanitizeForLog redacts direct_url keys and values across nested metadata', () => {
  const secretValue = 'RawSecretValue_987';
  const secretUri = 'postgresql://postgres.ref:SuperSecret123@aws-0.pooler.supabase.com:5432/postgres';

  const sanitized = sanitizeForLog({
    direct_url: secretUri,
    nested: {
      DIRECT_URL: secretValue,
      deep: [{ directUrl: secretValue }],
    },
    details: `Failed while using DIRECT_URL="${secretValue}" and ${secretUri}`,
  });

  const serialized = JSON.stringify(sanitized);
  assert.equal(serialized.includes(secretValue), false);
  assert.equal(serialized.includes('SuperSecret123'), false);
  assert.equal(serialized.includes(secretUri), false);

  const obj = sanitized as {
    direct_url: string;
    nested: { DIRECT_URL: string; deep: Array<{ directUrl: string }> };
    details: string;
  };
  assert.equal(obj.direct_url, '[REDACTED]');
  assert.equal(obj.nested.DIRECT_URL, '[REDACTED]');
  assert.equal(obj.nested.deep[0]?.directUrl, '[REDACTED]');
  assert.match(obj.details, /DIRECT_URL=\[REDACTED\]/);
  assert.match(obj.details, /\[REDACTED_POSTGRES_URI\]/);
});

test('logger.error strips direct_url metadata and assignments from Error objects and nested payloads', () => {
  const secretPass = 'VerySecretPass#42';
  const errWithProps = Object.assign(
    new Error(`CLI failed with DIRECT_URL=postgresql://postgres:${secretPass}@db.internal:5432/postgres`),
    {
      direct_url: `postgresql://postgres:${secretPass}@db.internal:5432/postgres`,
      env: { DIRECT_URL: secretPass },
    },
  );

  const captured: string[] = [];
  const originalConsoleError = console.error;
  console.error = (line?: unknown) => {
    captured.push(String(line));
  };

  try {
    logger.error('Migration failed', {
      error: errWithProps,
      context: { direct_url: secretPass },
    });
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(captured.length, 1);
  assert.equal(captured[0].includes(secretPass), false);
  assert.equal(captured[0].includes('postgresql://'), false);

  const parsed = JSON.parse(captured[0]) as {
    meta: { error: Record<string, unknown>; context: { direct_url: string } };
  };
  assert.equal('direct_url' in parsed.meta.error, false);
  assert.equal('env' in parsed.meta.error, false);
  assert.equal(parsed.meta.context.direct_url, '[REDACTED]');
});
