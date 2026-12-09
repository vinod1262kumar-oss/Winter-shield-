import pg from 'pg';
import {
  AdminBootstrapError,
  normalizeAuthSubject,
} from './bootstrapValidation.ts';
import { REQUIRED_MIGRATION_PORT, validateMigrationDirectUrl } from './migrations.ts';

export type PreflightOutcome =
  | 'ready_to_bootstrap'
  | 'already_bootstrapped'
  | 'blocked_direct_url_invalid'
  | 'blocked_database_unreachable'
  | 'blocked_auth_users_unavailable'
  | 'blocked_auth_user_missing'
  | 'blocked_auth_user_soft_deleted'
  | 'blocked_profiles_unavailable'
  | 'blocked_existing_non_admin_profile'
  | 'blocked_existing_active_admin'
  | 'preflight_failed';

export interface SanitizedPreflightChecks {
  directUrlConfigured: boolean;
  directUrlPort: string | null;
  databaseReachable: boolean;
  readOnlyTransactionActive: boolean;
  authUsersTableExists: boolean;
  authUsersReadable: boolean;
  authUserExists: boolean;
  authUserNotSoftDeleted: boolean;
  profilesTableReady: boolean;
  activePlatformAdminExists: boolean;
  activePlatformAdminCount: number;
  existingProfileForUid: {
    exists: boolean;
    role?: string;
    accountStatus?: string;
    linkedViaAuthSubject?: boolean;
  };
}

export interface SanitizedPreflightSnapshot {
  readOnly: true;
  outcome: PreflightOutcome;
  canBootstrap: boolean;
  checks: SanitizedPreflightChecks;
  reason: string;
}

export interface PreflightReport {
  readOnly: true;
  outcome: PreflightOutcome;
  canBootstrap: boolean;
  authSubject: string;
  checks: {
    directUrlConfigured: boolean;
    directUrlPort: string | null;
    databaseReachable: boolean;
    readOnlyTransactionActive: boolean;
    authUsersTableExists: boolean;
    authUsersReadable: boolean;
    authUserExists: boolean;
    authUserNotSoftDeleted: boolean;
    profilesTableReady: boolean;
    activePlatformAdminExists: boolean;
    activePlatformAdminCount: number;
    existingProfileForUid: {
      exists: boolean;
      profileId?: string;
      role?: string;
      accountStatus?: string;
      linkedViaAuthSubject?: boolean;
    };
  };
  reason: string;
}

const UUID_REDACTION_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi;
const POSTGRES_URI_REDACTION_PATTERN = /postgres(?:ql)?:\/\/[^\s'"]+/gi;

function sanitizeReasonText(rawReason: string): string {
  return rawReason
    .replace(POSTGRES_URI_REDACTION_PATTERN, '[REDACTED_POSTGRES_URI]')
    .replace(UUID_REDACTION_PATTERN, '[REDACTED_UUID]');
}

export function sanitizePreflightReport(report: PreflightReport): SanitizedPreflightSnapshot {
  const existing = report.checks.existingProfileForUid;
  return {
    readOnly: true,
    outcome: report.outcome,
    canBootstrap: Boolean(report.canBootstrap),
    checks: {
      directUrlConfigured: Boolean(report.checks.directUrlConfigured),
      directUrlPort: report.checks.directUrlPort ?? null,
      databaseReachable: Boolean(report.checks.databaseReachable),
      readOnlyTransactionActive: Boolean(report.checks.readOnlyTransactionActive),
      authUsersTableExists: Boolean(report.checks.authUsersTableExists),
      authUsersReadable: Boolean(report.checks.authUsersReadable),
      authUserExists: Boolean(report.checks.authUserExists),
      authUserNotSoftDeleted: Boolean(report.checks.authUserNotSoftDeleted),
      profilesTableReady: Boolean(report.checks.profilesTableReady),
      activePlatformAdminExists: Boolean(report.checks.activePlatformAdminExists),
      activePlatformAdminCount: Number(report.checks.activePlatformAdminCount ?? 0),
      existingProfileForUid: {
        exists: Boolean(existing.exists),
        ...(existing.role !== undefined ? { role: existing.role } : {}),
        ...(existing.accountStatus !== undefined ? { accountStatus: existing.accountStatus } : {}),
        ...(existing.linkedViaAuthSubject !== undefined
          ? { linkedViaAuthSubject: existing.linkedViaAuthSubject }
          : {}),
      },
    },
    reason: sanitizeReasonText(report.reason),
  };
}

export function createSanitizedPreflightFailure(
  err: unknown,
  directUrlConfigured: boolean,
): SanitizedPreflightSnapshot {
  const reason =
    err instanceof AdminBootstrapError
      ? sanitizeReasonText(err.message)
      : 'Administrator bootstrap preflight failed closed during startup.';

  return {
    readOnly: true,
    outcome: 'preflight_failed',
    canBootstrap: false,
    checks: {
      directUrlConfigured,
      directUrlPort: null,
      databaseReachable: false,
      readOnlyTransactionActive: false,
      authUsersTableExists: false,
      authUsersReadable: false,
      authUserExists: false,
      authUserNotSoftDeleted: false,
      profilesTableReady: false,
      activePlatformAdminExists: false,
      activePlatformAdminCount: 0,
      existingProfileForUid: { exists: false },
    },
    reason,
  };
}

export interface PreflightQueryExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  end(): Promise<void>;
}


function createPgPreflightExecutor(directUrl: string): PreflightQueryExecutor {
  const client = new pg.Client({
    connectionString: directUrl,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
    ssl: {
      ca: process.env['SUPABASE_CA_CERT'],
      rejectUnauthorized: true,
    },
  });

  let connected = false;

  return {
    async query<T = Record<string, unknown>>(
      sql: string,
      params?: unknown[],
    ): Promise<{ rows: T[] }> {
      if (!connected) {
        await client.connect();
        connected = true;
      }

      const result = await client.query(sql, params);
      return { rows: result.rows as T[] };
    },

    async end(): Promise<void> {
      if (connected) {
        connected = false;
        await client.end().catch(() => undefined);
      }
    },
  };
}


  let connected = false;

  return {
    async query<T = Record<string, unknown>>(
      sql: string,
      params?: unknown[],
    ): Promise<{ rows: T[] }> {
      if (!connected) {
        await client.connect();
        connected = true;
      }
      const result = await client.query(sql, params);
      return { rows: result.rows as T[] };
    },
    async end(): Promise<void> {
      if (connected) {
        connected = false;
        await client.end().catch(() => undefined);
      }
    },
  };
}

export async function runAdminBootstrapPreflight(
  executor: PreflightQueryExecutor,
  rawAuthSubject: unknown,
  directUrlMeta: { directUrlConfigured: boolean; directUrlPort: string | null } = {
    directUrlConfigured: true,
    directUrlPort: REQUIRED_MIGRATION_PORT,
  },
): Promise<PreflightReport> {
  const authSubject = normalizeAuthSubject(rawAuthSubject);

  const checks: PreflightReport['checks'] = {
    directUrlConfigured: directUrlMeta.directUrlConfigured,
    directUrlPort: directUrlMeta.directUrlPort,
    databaseReachable: false,
    readOnlyTransactionActive: false,
    authUsersTableExists: false,
    authUsersReadable: false,
    authUserExists: false,
    authUserNotSoftDeleted: false,
    profilesTableReady: false,
    activePlatformAdminExists: false,
    activePlatformAdminCount: 0,
    existingProfileForUid: { exists: false },
  };

  let inReadOnlyTx = false;

  try {
    try {
      await executor.query('SELECT 1 AS ok');
      checks.databaseReachable = true;
    } catch {
      return {
        readOnly: true,
        outcome: 'blocked_database_unreachable',
        canBootstrap: false,
        authSubject,
        checks,
        reason: 'PostgreSQL is unreachable over DIRECT_URL (port 5432).',
      };
    }

    await executor.query('BEGIN TRANSACTION READ ONLY');
    inReadOnlyTx = true;
    checks.readOnlyTransactionActive = true;

    const authTableRes = await executor.query<{ exists: boolean }>(
      `SELECT to_regclass('auth.users') IS NOT NULL AS exists`,
    );
    checks.authUsersTableExists = Boolean(authTableRes.rows[0]?.exists);
    if (!checks.authUsersTableExists) {
      return {
        readOnly: true,
        outcome: 'blocked_auth_users_unavailable',
        canBootstrap: false,
        authSubject,
        checks,
        reason: 'Supabase auth.users table was not found or is not visible to DIRECT_URL role.',
      };
    }

    try {
      await executor.query(
        `SELECT id::text AS id, deleted_at FROM auth.users WHERE FALSE`,
      );
      checks.authUsersReadable = true;
    } catch {
      return {
        readOnly: true,
        outcome: 'blocked_auth_users_unavailable',
        canBootstrap: false,
        authSubject,
        checks,
        reason:
          'Database role connected via DIRECT_URL cannot read required auth.users fields (id, deleted_at).',
      };
    }

    const authUserRes = await executor.query<{ id: string; deleted_at: Date | null }>(
      `SELECT id::text AS id, deleted_at FROM auth.users WHERE id = $1::uuid LIMIT 1`,
      [authSubject],
    );
    const authUser = authUserRes.rows[0];
    if (!authUser) {
      return {
        readOnly: true,
        outcome: 'blocked_auth_user_missing',
        canBootstrap: false,
        authSubject,
        checks,
        reason: 'Supplied Supabase Auth UID does not exist in auth.users.',
      };
    }

    checks.authUserExists = true;
    if (authUser.deleted_at !== null) {
      return {
        readOnly: true,
        outcome: 'blocked_auth_user_soft_deleted',
        canBootstrap: false,
        authSubject,
        checks,
        reason: 'Supplied Supabase Auth UID is soft-deleted in auth.users.',
      };
    }
    checks.authUserNotSoftDeleted = true;

    const profilesTableCheck = await executor.query<{
      table_exists: boolean;
      has_auth_subject: boolean;
    }>(
      `SELECT
         to_regclass('public.profiles') IS NOT NULL AS table_exists,
         EXISTS (
           SELECT 1
           FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'profiles'
             AND column_name = 'auth_subject'
         ) AS has_auth_subject`,
    );
    const profilesReady = Boolean(
      profilesTableCheck.rows[0]?.table_exists && profilesTableCheck.rows[0]?.has_auth_subject,
    );
    checks.profilesTableReady = profilesReady;
    if (!profilesReady) {
      return {
        readOnly: true,
        outcome: 'blocked_profiles_unavailable',
        canBootstrap: false,
        authSubject,
        checks,
        reason: 'public.profiles or public.profiles.auth_subject is missing.',
      };
    }

    const activeAdminCountRes = await executor.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM public.profiles
       WHERE role = 'PLATFORM_ADMIN'
         AND account_status = 'ACTIVE'`,
    );
    const activeAdminCount = Number(activeAdminCountRes.rows[0]?.count ?? 0);
    checks.activePlatformAdminCount = activeAdminCount;
    checks.activePlatformAdminExists = activeAdminCount > 0;

    const profileRes = await executor.query<{
      id: string;
      auth_subject: string | null;
      role: string;
      account_status: string;
    }>(
      `SELECT id::text AS id, auth_subject, role::text AS role, account_status::text AS account_status
       FROM public.profiles
       WHERE auth_subject = $1
          OR (id = $1::uuid AND auth_subject IS NULL)
       LIMIT 1`,
      [authSubject],
    );
    const existingProfile = profileRes.rows[0];

    if (existingProfile) {
      const linkedViaAuthSubject = existingProfile.auth_subject === authSubject;
      checks.existingProfileForUid = {
        exists: true,
        profileId: existingProfile.id,
        role: existingProfile.role,
        accountStatus: existingProfile.account_status,
        linkedViaAuthSubject,
      };

      if (
        existingProfile.role === 'PLATFORM_ADMIN' &&
        existingProfile.account_status === 'ACTIVE' &&
        linkedViaAuthSubject
      ) {
        return {
          readOnly: true,
          outcome: 'already_bootstrapped',
          canBootstrap: false,
          authSubject,
          checks,
          reason:
            'Supplied UID already belongs to an ACTIVE PLATFORM_ADMIN profile; bootstrap would be an idempotent no-op.',
        };
      }

      return {
        readOnly: true,
        outcome: 'blocked_existing_non_admin_profile',
        canBootstrap: false,
        authSubject,
        checks,
        reason:
          'Supplied UID already maps to a non-admin, inactive, or unlinked profile; automatic promotion is refused.',
      };
    }

    if (checks.activePlatformAdminExists) {
      return {
        readOnly: true,
        outcome: 'blocked_existing_active_admin',
        canBootstrap: false,
        authSubject,
        checks,
        reason:
          'An ACTIVE PLATFORM_ADMIN already exists; initial bootstrap cannot create a second administrator.',
      };
    }

    return {
      readOnly: true,
      outcome: 'ready_to_bootstrap',
      canBootstrap: true,
      authSubject,
      checks,
      reason:
        'All read-only preflight checks passed; supplied Supabase Auth UID is eligible for initial PLATFORM_ADMIN bootstrap.',
    };
  } finally {
    if (inReadOnlyTx) {
      await executor.query('ROLLBACK').catch(() => undefined);
    }
  }
}

export async function runPlatformAdminPreflightFromEnv(
  rawAuthSubject: unknown,
  rawDirectUrl: string | undefined = process.env['DIRECT_URL'],
  executorFactory: (directUrl: string) => PreflightQueryExecutor = createPgPreflightExecutor,
): Promise<PreflightReport> {
  const authSubject = normalizeAuthSubject(rawAuthSubject);

  let directUrl: string;
  try {
    directUrl = validateMigrationDirectUrl(rawDirectUrl);
  } catch (err) {
    return {
      readOnly: true,
      outcome: 'blocked_direct_url_invalid',
      canBootstrap: false,
      authSubject,
      checks: {
        directUrlConfigured: Boolean(rawDirectUrl && rawDirectUrl.trim().length > 0),
        directUrlPort: null,
        databaseReachable: false,
        readOnlyTransactionActive: false,
        authUsersTableExists: false,
        authUsersReadable: false,
        authUserExists: false,
        authUserNotSoftDeleted: false,
        profilesTableReady: false,
        activePlatformAdminExists: false,
        activePlatformAdminCount: 0,
        existingProfileForUid: { exists: false },
      },
      reason:
        err instanceof Error
          ? err.message
          : new AdminBootstrapError('DIRECT_URL_INVALID', 'DIRECT_URL validation failed.').message,
    };
  }

  const executor = executorFactory(directUrl);
  try {
    return await runAdminBootstrapPreflight(executor, authSubject, {
      directUrlConfigured: true,
      directUrlPort: REQUIRED_MIGRATION_PORT,
    });
  } finally {
    await executor.end().catch(() => undefined);
  }
}
