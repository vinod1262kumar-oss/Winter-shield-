import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertPostMigrationVerification,
  classifyMigrationState,
  EXPECTED_POST_MIGRATION_TABLES,
  validateMigrationDirectUrl,
} from '../server/services/migrations.ts';
import { normalizePostgresUrl } from '../server/config/postgresUrl.ts';

const LOCAL_MIGRATIONS = ['20261206000000_init_foundation'];
const ALL_LOCAL_MIGRATIONS = [
  '20261206000000_init_foundation',
  '20261206194500_emergency_help_requests',
];

test('validateMigrationDirectUrl rejects missing or non-5432 DIRECT_URL without leaking secrets', () => {
  assert.throws(
    () => validateMigrationDirectUrl(undefined),
    /DIRECT_URL is required/,
  );

  const txPoolerSecret =
    'postgresql://postgres.ref:SuperSecretPass99@aws-0.pooler.supabase.com:6543/postgres?pgbouncer=true';
  assert.throws(
    () => validateMigrationDirectUrl(txPoolerSecret),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /port 5432/);
      assert.equal(err.message.includes('SuperSecretPass99'), false);
      assert.equal(err.message.includes(txPoolerSecret), false);
      return true;
    },
  );
});

test('validateMigrationDirectUrl accepts quoted session-pooler DIRECT_URL on port 5432 and encodes special password chars', () => {
  const normalized = validateMigrationDirectUrl(
    '"postgresql://postgres.ref:My#Secret@Pass@aws-0.pooler.supabase.com:5432/postgres"',
  );

  assert.equal(
    normalized,
    'postgresql://postgres.ref:My%23Secret%40Pass@aws-0.pooler.supabase.com:5432/postgres',
  );
});

test('normalizePostgresUrl encodes digit-prefixed passwords with / or # and preserves already URL-encoded passwords', () => {
  assert.equal(
    normalizePostgresUrl('postgresql://postgres:12/34@aws-0.pooler.supabase.com:5432/postgres'),
    'postgresql://postgres:12%2F34@aws-0.pooler.supabase.com:5432/postgres',
  );

  assert.equal(
    normalizePostgresUrl('postgresql://postgres:12#34/56@aws-0.pooler.supabase.com:5432/postgres'),
    'postgresql://postgres:12%2334%2F56@aws-0.pooler.supabase.com:5432/postgres',
  );

  const alreadyEncoded =
    'postgresql://postgres.ref:My%23Pass%40123%2Fabc%25@aws-0.pooler.supabase.com:5432/postgres?sslmode=require';
  assert.equal(normalizePostgresUrl(alreadyEncoded), alreadyEncoded);

  assert.equal(
    normalizePostgresUrl('postgresql://postgres:12/34%2356@aws-0.pooler.supabase.com:5432/postgres'),
    'postgresql://postgres:12%2F34%2356@aws-0.pooler.supabase.com:5432/postgres',
  );
});

test('classifyMigrationState identifies clean initial target when _prisma_migrations and app tables are absent', () => {
  const result = classifyMigrationState({
    localMigrations: LOCAL_MIGRATIONS,
    hasPrismaMigrationsTable: false,
    appliedRecords: [],
    existingAppTables: [],
  });

  assert.deepEqual(result, {
    status: 'clean_initial_target',
    pendingMigrations: LOCAL_MIGRATIONS,
  });
});

test('classifyMigrationState stops when _prisma_migrations is absent but application tables already exist', () => {
  const result = classifyMigrationState({
    localMigrations: LOCAL_MIGRATIONS,
    hasPrismaMigrationsTable: false,
    appliedRecords: [],
    existingAppTables: ['profiles'],
  });

  assert.equal(result.status, 'stop_inconsistent');
});

test('classifyMigrationState stops when _prisma_migrations exists and is empty while application tables exist', () => {
  const result = classifyMigrationState({
    localMigrations: LOCAL_MIGRATIONS,
    hasPrismaMigrationsTable: true,
    appliedRecords: [],
    existingAppTables: ['profiles', 'organisations'],
  });

  assert.equal(result.status, 'stop_inconsistent');
});

test('classifyMigrationState stops when a failed or incomplete migration record exists', () => {
  const result = classifyMigrationState({
    localMigrations: LOCAL_MIGRATIONS,
    hasPrismaMigrationsTable: true,
    appliedRecords: [
      {
        migration_name: '20261206000000_init_foundation',
        finished_at: null,
        rolled_back_at: null,
      },
    ],
    existingAppTables: [],
  });

  assert.equal(result.status, 'stop_inconsistent');
});

test('classifyMigrationState stops when unrecognized migration records exist in _prisma_migrations', () => {
  const result = classifyMigrationState({
    localMigrations: LOCAL_MIGRATIONS,
    hasPrismaMigrationsTable: true,
    appliedRecords: [
      {
        migration_name: '20260101000000_other_migration',
        finished_at: '2026-12-06T00:00:00.000Z',
        rolled_back_at: null,
      },
    ],
    existingAppTables: ['profiles', 'organisations', 'audit_logs'],
  });

  assert.equal(result.status, 'stop_inconsistent');
});

test('classifyMigrationState skips migration when all migrations are finished and all three tables exist', () => {
  const result = classifyMigrationState({
    localMigrations: LOCAL_MIGRATIONS,
    hasPrismaMigrationsTable: true,
    appliedRecords: [
      {
        migration_name: '20261206000000_init_foundation',
        finished_at: '2026-12-06T00:00:00.000Z',
        rolled_back_at: null,
      },
    ],
    existingAppTables: ['audit_logs', 'organisations', 'profiles'],
  });

  assert.deepEqual(result, {
    status: 'already_applied',
    appliedCount: 1,
  });
});

test('classifyMigrationState stops when all migrations appear applied but expected tables are missing', () => {
  const result = classifyMigrationState({
    localMigrations: LOCAL_MIGRATIONS,
    hasPrismaMigrationsTable: true,
    appliedRecords: [
      {
        migration_name: '20261206000000_init_foundation',
        finished_at: '2026-12-06T00:00:00.000Z',
        rolled_back_at: null,
      },
    ],
    existingAppTables: ['profiles'],
  });

  assert.equal(result.status, 'stop_inconsistent');
});

test('classifyMigrationState stops when rolled-back migration records coexist with existing application tables', () => {
  const result = classifyMigrationState({
    localMigrations: LOCAL_MIGRATIONS,
    hasPrismaMigrationsTable: true,
    appliedRecords: [
      {
        migration_name: '20261206000000_init_foundation',
        finished_at: null,
        rolled_back_at: '2026-12-06T00:05:00.000Z',
      },
    ],
    existingAppTables: ['profiles'],
  });

  assert.equal(result.status, 'stop_inconsistent');

  const mixedWithFinished = classifyMigrationState({
    localMigrations: LOCAL_MIGRATIONS,
    hasPrismaMigrationsTable: true,
    appliedRecords: [
      {
        migration_name: '20261206000000_init_foundation',
        finished_at: null,
        rolled_back_at: '2026-12-06T00:05:00.000Z',
      },
      {
        migration_name: '20261206000000_init_foundation',
        finished_at: '2026-12-06T00:10:00.000Z',
        rolled_back_at: null,
      },
    ],
    existingAppTables: ['profiles', 'organisations', 'audit_logs'],
  });

  assert.equal(mixedWithFinished.status, 'stop_inconsistent');
});

test('classifyMigrationState identifies pending Milestone 03 migration cleanly when foundation is applied', () => {
  const result = classifyMigrationState({
    localMigrations: ALL_LOCAL_MIGRATIONS,
    hasPrismaMigrationsTable: true,
    appliedRecords: [
      {
        migration_name: '20261206000000_init_foundation',
        finished_at: '2026-12-06T00:00:00.000Z',
        rolled_back_at: null,
      },
    ],
    existingAppTables: ['audit_logs', 'organisations', 'profiles'],
  });

  assert.deepEqual(result, {
    status: 'pending_migrations',
    pendingMigrations: ['20261206194500_emergency_help_requests'],
  });
});

test('assertPostMigrationVerification requires all Milestone 03 tables and profiles.auth_subject', () => {
  assert.doesNotThrow(() =>
    assertPostMigrationVerification({
      verifiedTables: [...EXPECTED_POST_MIGRATION_TABLES],
      hasProfilesAuthSubject: true,
    }),
  );

  for (const requiredTable of [
    'emergency_help_requests',
    'request_status_history',
    'request_assignments',
    'verification_records',
  ]) {
    assert.throws(
      () =>
        assertPostMigrationVerification({
          verifiedTables: EXPECTED_POST_MIGRATION_TABLES.filter((t) => t !== requiredTable),
          hasProfilesAuthSubject: true,
        }),
      new RegExp(requiredTable),
    );
  }

  assert.throws(
    () =>
      assertPostMigrationVerification({
        verifiedTables: [...EXPECTED_POST_MIGRATION_TABLES],
        hasProfilesAuthSubject: false,
      }),
    /profiles\.auth_subject/,
  );
});

