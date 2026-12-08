import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  runAdminBootstrapPreflight,
  runPlatformAdminPreflightFromEnv,
  sanitizePreflightReport,
  type PreflightQueryExecutor,
  type PreflightReport,
} from '../server/services/adminBootstrapPreflight.ts';
import {
  AdminBootstrapError,
  parsePreflightCliArgs,
} from '../server/services/bootstrapValidation.ts';
import { sanitizeForLog } from '../server/services/logger.ts';

interface MockProfileRow {
  id: string;
  auth_subject: string | null;
  role: string;
  account_status: string;
}

class InMemoryPreflightExecutor implements PreflightQueryExecutor {
  public executedSql: string[] = [];
  public ended = false;
  public connectivityError: Error | null = null;
  public authUsersTableExists = true;
  public authUsersReadable = true;
  public profilesTableExists = true;
  public profilesHasAuthSubject = true;
  public authUsers = new Map<string, { id: string; deleted_at: Date | null }>();
  public profiles: MockProfileRow[] = [];

  public async query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<{ rows: T[] }> {
    this.executedSql.push(sql);

    if (/^\s*SELECT\s+1\s+AS\s+ok\s*$/i.test(sql)) {
      if (this.connectivityError) {
        throw this.connectivityError;
      }
      return { rows: [{ ok: 1 }] as unknown as T[] };
    }

    if (/^\s*BEGIN\s+TRANSACTION\s+READ\s+ONLY\s*$/i.test(sql) || /^\s*ROLLBACK\s*$/i.test(sql)) {
      return { rows: [] };
    }

    if (sql.includes("to_regclass('auth.users')")) {
      return { rows: [{ exists: this.authUsersTableExists }] as unknown as T[] };
    }

    if (sql.includes('FROM auth.users WHERE FALSE')) {
      if (!this.authUsersReadable) {
        throw Object.assign(new Error('permission denied for table users'), { code: '42501' });
      }
      return { rows: [] };
    }

    if (sql.includes('FROM auth.users WHERE id = $1::uuid')) {
      const uid = String(params[0] ?? '').toLowerCase();
      const user = this.authUsers.get(uid);
      return { rows: (user ? [user] : []) as unknown as T[] };
    }

    if (sql.includes("to_regclass('public.profiles')")) {
      return {
        rows: [
          {
            table_exists: this.profilesTableExists,
            has_auth_subject: this.profilesHasAuthSubject,
          },
        ] as unknown as T[],
      };
    }

    if (sql.includes("role = 'PLATFORM_ADMIN'") && sql.includes('COUNT(*)')) {
      const count = this.profiles.filter(
        (p) => p.role === 'PLATFORM_ADMIN' && p.account_status === 'ACTIVE',
      ).length;
      return { rows: [{ count }] as unknown as T[] };
    }

    if (sql.includes('FROM public.profiles') && sql.includes('WHERE auth_subject = $1')) {
      const uid = String(params[0] ?? '').toLowerCase();
      const found = this.profiles.find(
        (p) => p.auth_subject === uid || (p.id.toLowerCase() === uid && p.auth_subject === null),
      );
      return { rows: (found ? [found] : []) as unknown as T[] };
    }

    throw new Error(`Unexpected SQL in preflight test executor: ${sql}`);
  }

  public async end(): Promise<void> {
    this.ended = true;
  }
}

function assertStrictlyReadOnlyQueries(executedSql: string[]): void {
  assert.ok(executedSql.some((s) => /BEGIN\s+TRANSACTION\s+READ\s+ONLY/i.test(s)));
  for (const sql of executedSql) {
    assert.equal(
      /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|pg_advisory)\b/i.test(sql),
      false,
      `Unexpected write/DDL/lock SQL executed during preflight: ${sql}`,
    );
  }
}

test('Preflight returns ready_to_bootstrap when all checks pass and normalizes mixed/uppercase UIDs', async () => {
  const executor = new InMemoryPreflightExecutor();
  const lowerUid = crypto.randomUUID().toLowerCase();
  const upperUid = lowerUid.toUpperCase();
  executor.authUsers.set(lowerUid, { id: lowerUid, deleted_at: null });

  const report = await runAdminBootstrapPreflight(executor, upperUid);

  assert.equal(report.readOnly, true);
  assert.equal(report.outcome, 'ready_to_bootstrap');
  assert.equal(report.canBootstrap, true);
  assert.equal(report.authSubject, lowerUid);
  assert.deepEqual(report.checks, {
    directUrlConfigured: true,
    directUrlPort: '5432',
    databaseReachable: true,
    readOnlyTransactionActive: true,
    authUsersTableExists: true,
    authUsersReadable: true,
    authUserExists: true,
    authUserNotSoftDeleted: true,
    profilesTableReady: true,
    activePlatformAdminExists: false,
    activePlatformAdminCount: 0,
    existingProfileForUid: { exists: false },
  });
  assertStrictlyReadOnlyQueries(executor.executedSql);
});

test('Preflight detects already_bootstrapped idempotent match safely', async () => {
  const executor = new InMemoryPreflightExecutor();
  const uid = crypto.randomUUID().toLowerCase();
  const profileId = crypto.randomUUID().toLowerCase();
  executor.authUsers.set(uid, { id: uid, deleted_at: null });
  executor.profiles.push({
    id: profileId,
    auth_subject: uid,
    role: 'PLATFORM_ADMIN',
    account_status: 'ACTIVE',
  });

  const report = await runAdminBootstrapPreflight(executor, uid);

  assert.equal(report.outcome, 'already_bootstrapped');
  assert.equal(report.canBootstrap, false);
  assert.equal(report.checks.activePlatformAdminExists, true);
  assert.equal(report.checks.activePlatformAdminCount, 1);
  assert.deepEqual(report.checks.existingProfileForUid, {
    exists: true,
    profileId,
    role: 'PLATFORM_ADMIN',
    accountStatus: 'ACTIVE',
    linkedViaAuthSubject: true,
  });
  assertStrictlyReadOnlyQueries(executor.executedSql);
});

test('Preflight blocks when another ACTIVE PLATFORM_ADMIN already exists', async () => {
  const executor = new InMemoryPreflightExecutor();
  const existingAdminUid = crypto.randomUUID().toLowerCase();
  const candidateUid = crypto.randomUUID().toLowerCase();
  executor.authUsers.set(candidateUid, { id: candidateUid, deleted_at: null });
  executor.profiles.push({
    id: crypto.randomUUID().toLowerCase(),
    auth_subject: existingAdminUid,
    role: 'PLATFORM_ADMIN',
    account_status: 'ACTIVE',
  });

  const report = await runAdminBootstrapPreflight(executor, candidateUid);

  assert.equal(report.outcome, 'blocked_existing_active_admin');
  assert.equal(report.canBootstrap, false);
  assert.equal(report.checks.activePlatformAdminExists, true);
  assert.equal(report.checks.existingProfileForUid.exists, false);
  assertStrictlyReadOnlyQueries(executor.executedSql);
});

test('Preflight blocks when UID maps to resident, inactive, or unlinked profile', async () => {
  for (const profileCase of [
    { role: 'RESIDENT', account_status: 'ACTIVE', linked: true },
    { role: 'PLATFORM_ADMIN', account_status: 'SUSPENDED', linked: true },
    { role: 'RESIDENT', account_status: 'PENDING', linked: false },
  ]) {
    const executor = new InMemoryPreflightExecutor();
    const uid = crypto.randomUUID().toLowerCase();
    executor.authUsers.set(uid, { id: uid, deleted_at: null });
    executor.profiles.push({
      id: profileCase.linked ? crypto.randomUUID().toLowerCase() : uid,
      auth_subject: profileCase.linked ? uid : null,
      role: profileCase.role,
      account_status: profileCase.account_status,
    });

    const report = await runAdminBootstrapPreflight(executor, uid);

    assert.equal(report.outcome, 'blocked_existing_non_admin_profile');
    assert.equal(report.canBootstrap, false);
    assert.equal(report.checks.existingProfileForUid.exists, true);
    assert.equal(report.checks.existingProfileForUid.linkedViaAuthSubject, profileCase.linked);
    assertStrictlyReadOnlyQueries(executor.executedSql);
  }
});

test('Preflight reports missing, soft-deleted, unreadable, or absent auth.users', async () => {
  const uid = crypto.randomUUID().toLowerCase();

  // Missing Auth user
  const missingExec = new InMemoryPreflightExecutor();
  const missingReport = await runAdminBootstrapPreflight(missingExec, uid);
  assert.equal(missingReport.outcome, 'blocked_auth_user_missing');
  assert.equal(missingReport.canBootstrap, false);
  assert.equal(missingReport.checks.authUsersReadable, true);
  assert.equal(missingReport.checks.authUserExists, false);

  // Soft-deleted Auth user
  const deletedExec = new InMemoryPreflightExecutor();
  deletedExec.authUsers.set(uid, { id: uid, deleted_at: new Date('2026-12-07T00:00:00Z') });
  const deletedReport = await runAdminBootstrapPreflight(deletedExec, uid);
  assert.equal(deletedReport.outcome, 'blocked_auth_user_soft_deleted');
  assert.equal(deletedReport.canBootstrap, false);
  assert.equal(deletedReport.checks.authUserExists, true);
  assert.equal(deletedReport.checks.authUserNotSoftDeleted, false);

  // Role lacks SELECT permission on auth.users(id, deleted_at)
  const deniedExec = new InMemoryPreflightExecutor();
  deniedExec.authUsersReadable = false;
  const deniedReport = await runAdminBootstrapPreflight(deniedExec, uid);
  assert.equal(deniedReport.outcome, 'blocked_auth_users_unavailable');
  assert.equal(deniedReport.checks.authUsersTableExists, true);
  assert.equal(deniedReport.checks.authUsersReadable, false);

  // auth.users table absent
  const noTableExec = new InMemoryPreflightExecutor();
  noTableExec.authUsersTableExists = false;
  const noTableReport = await runAdminBootstrapPreflight(noTableExec, uid);
  assert.equal(noTableReport.outcome, 'blocked_auth_users_unavailable');
  assert.equal(noTableReport.checks.authUsersTableExists, false);
});

test('Preflight detects missing profiles table/auth_subject column, DB unreachability, and invalid DIRECT_URL without leaking secrets', async () => {
  const uid = crypto.randomUUID().toLowerCase();

  // profiles / auth_subject unavailable
  const noProfilesExec = new InMemoryPreflightExecutor();
  noProfilesExec.authUsers.set(uid, { id: uid, deleted_at: null });
  noProfilesExec.profilesHasAuthSubject = false;
  const noProfilesReport = await runAdminBootstrapPreflight(noProfilesExec, uid);
  assert.equal(noProfilesReport.outcome, 'blocked_profiles_unavailable');
  assert.equal(noProfilesReport.checks.profilesTableReady, false);

  // DB unreachable
  const unreachableExec = new InMemoryPreflightExecutor();
  unreachableExec.connectivityError = new Error('ECONNREFUSED');
  const unreachableReport = await runAdminBootstrapPreflight(unreachableExec, uid);
  assert.equal(unreachableReport.outcome, 'blocked_database_unreachable');
  assert.equal(unreachableReport.checks.databaseReachable, false);

  // Missing DIRECT_URL
  const missingDirectUrlReport = await runPlatformAdminPreflightFromEnv(uid, undefined);
  assert.equal(missingDirectUrlReport.outcome, 'blocked_direct_url_invalid');
  assert.equal(missingDirectUrlReport.checks.directUrlConfigured, false);
  assert.equal(missingDirectUrlReport.canBootstrap, false);

  // Non-5432 transaction pooler DIRECT_URL
  const poolerSecret =
    'postgresql://postgres.ref:SuperSecretPreflight99@aws-0.pooler.supabase.com:6543/postgres';
  const badPortReport = await runPlatformAdminPreflightFromEnv(uid, poolerSecret);
  assert.equal(badPortReport.outcome, 'blocked_direct_url_invalid');
  assert.equal(badPortReport.reason.includes('SuperSecretPreflight99'), false);
  assert.equal(JSON.stringify(sanitizeForLog(badPortReport)).includes('SuperSecretPreflight99'), false);

  // Valid DIRECT_URL invokes executor factory and closes connection
  const validExec = new InMemoryPreflightExecutor();
  validExec.authUsers.set(uid, { id: uid, deleted_at: null });
  const envReport = await runPlatformAdminPreflightFromEnv(
    uid.toUpperCase(),
    'postgresql://postgres.ref:SecretPass@aws-0.pooler.supabase.com:5432/postgres',
    () => validExec,
  );
  assert.equal(envReport.outcome, 'ready_to_bootstrap');
  assert.equal(envReport.authSubject, uid);
  assert.equal(validExec.ended, true);
});

test('Preflight CLI parser normalizes UUID casing and rejects credential flags and invalid UUIDs', () => {
  const lower = crypto.randomUUID().toLowerCase();
  const parsed = parsePreflightCliArgs(['--', `--uid=${lower.toUpperCase()}`]);
  assert.equal(parsed.authSubject, lower);

  assert.throws(
    () => parsePreflightCliArgs(['--uid', 'invalid-uuid']),
    (err: unknown) => err instanceof AdminBootstrapError && err.code === 'INVALID_INPUT',
  );

  assert.throws(
    () => parsePreflightCliArgs(['--uid', lower, '--display-name', 'Admin']),
    (err: unknown) => err instanceof AdminBootstrapError && err.code === 'INVALID_INPUT',
  );

  for (const forbidden of ['--password=abc', '--jwt=xyz', '--service-role-key=123', '--direct-url=pg://x']) {
    assert.throws(
      () => parsePreflightCliArgs(['--uid', lower, forbidden]),
      (err: unknown) =>
        err instanceof AdminBootstrapError &&
        err.code === 'FORBIDDEN_CLI_ARGUMENT' &&
        !err.message.includes('abc') &&
        !err.message.includes('xyz') &&
        !err.message.includes('123'),
    );
  }
});

test('Preflight script and service cannot reference or invoke bootstrap write operations', () => {
  const preflightScript = fs.readFileSync(
    path.resolve(process.cwd(), 'server/scripts/preflightPlatformAdmin.ts'),
    'utf8',
  );
  const preflightService = fs.readFileSync(
    path.resolve(process.cwd(), 'server/services/adminBootstrapPreflight.ts'),
    'utf8',
  );

  for (const forbiddenSymbol of [
    'bootstrapInitialPlatformAdmin',
    'runPlatformAdminBootstrapFromEnv',
    'adminBootstrap.ts',
    'bootstrapPlatformAdmin',
    'profile.create',
    'auditLog.create',
  ]) {
    assert.equal(preflightScript.includes(forbiddenSymbol), false);
    assert.equal(preflightService.includes(forbiddenSymbol), false);
  }
  assert.equal(preflightScript.includes('sanitizePreflightReport'), true);
  assert.equal(preflightScript.includes('createSanitizedPreflightFailure'), true);
  assert.equal(preflightScript.includes('{ error: err }'), false);
  assert.equal(preflightScript.includes('report.'), false);
});

test('sanitizePreflightReport removes authSubject and profileId, redacts UUIDs and Postgres URIs from reason, and retains safe status fields', async () => {
  const executor = new InMemoryPreflightExecutor();
  const uid = crypto.randomUUID().toLowerCase();
  const profileId = crypto.randomUUID().toLowerCase();
  executor.authUsers.set(uid, { id: uid, deleted_at: null });
  executor.profiles.push({
    id: profileId,
    auth_subject: uid,
    role: 'PLATFORM_ADMIN',
    account_status: 'ACTIVE',
  });

  const report: PreflightReport = await runAdminBootstrapPreflight(executor, uid);
  assert.equal(report.authSubject, uid);
  assert.equal(report.checks.existingProfileForUid.profileId, profileId);

  const sanitized = sanitizePreflightReport(report);
  const serialized = JSON.stringify(sanitized);
  const diagnosticLogPayload = JSON.stringify(
    sanitizeForLog({
      readOnly: sanitized.readOnly,
      outcome: sanitized.outcome,
      canBootstrap: sanitized.canBootstrap,
      checks: sanitized.checks,
      reason: sanitized.reason,
    }),
  );
  const uuidPattern =
    /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;

  assert.equal('authSubject' in sanitized, false);
  assert.equal('profileId' in sanitized.checks.existingProfileForUid, false);
  assert.equal(serialized.includes(uid), false);
  assert.equal(serialized.includes(profileId), false);
  assert.equal(serialized.includes('authSubject'), false);
  assert.equal(serialized.includes('profileId'), false);
  assert.equal(uuidPattern.test(serialized), false);
  assert.equal(uuidPattern.test(diagnosticLogPayload), false);
  assert.equal(diagnosticLogPayload.includes('authSubject'), false);
  assert.equal(diagnosticLogPayload.includes('profileId'), false);

  const secretPostgresUri =
    'postgresql://postgres.ref:SuperSecretPassword99@aws-0.pooler.supabase.com:5432/postgres';
  const reportWithSensitiveReason: PreflightReport = {
    ...report,
    reason: `Profile ${profileId} for subject ${uid} failed over ${secretPostgresUri}`,
  };
  const sanitizedReasonReport = sanitizePreflightReport(reportWithSensitiveReason);
  const sanitizedReasonSerialized = JSON.stringify(sanitizedReasonReport);

  assert.equal(uuidPattern.test(sanitizedReasonSerialized), false);
  assert.equal(sanitizedReasonSerialized.includes('SuperSecretPassword99'), false);
  assert.equal(sanitizedReasonSerialized.includes('postgresql://'), false);
  assert.equal(sanitizedReasonReport.reason.includes('[REDACTED_UUID]'), true);
  assert.equal(sanitizedReasonReport.reason.includes('[REDACTED_POSTGRES_URI]'), true);

  assert.equal(sanitized.readOnly, true);
  assert.equal(sanitized.outcome, 'already_bootstrapped');
  assert.equal(sanitized.canBootstrap, false);
  assert.equal(sanitized.checks.directUrlConfigured, true);
  assert.equal(sanitized.checks.directUrlPort, '5432');
  assert.equal(sanitized.checks.databaseReachable, true);
  assert.equal(sanitized.checks.readOnlyTransactionActive, true);
  assert.equal(sanitized.checks.authUsersTableExists, true);
  assert.equal(sanitized.checks.authUsersReadable, true);
  assert.equal(sanitized.checks.authUserExists, true);
  assert.equal(sanitized.checks.authUserNotSoftDeleted, true);
  assert.equal(sanitized.checks.profilesTableReady, true);
  assert.equal(sanitized.checks.activePlatformAdminExists, true);
  assert.equal(sanitized.checks.activePlatformAdminCount, 1);
  assert.deepEqual(sanitized.checks.existingProfileForUid, {
    exists: true,
    role: 'PLATFORM_ADMIN',
    accountStatus: 'ACTIVE',
    linkedViaAuthSubject: true,
  });
  assert.equal(typeof sanitized.reason, 'string');
  assert.ok(sanitized.reason.length > 0);
});
