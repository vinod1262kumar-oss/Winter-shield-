
import crypto from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import pg from 'pg';
import type { AccountStatus, ProfileRole } from '../../shared/schemas.ts';
import { buildPgConnectionConfig } from '../config/postgresSsl.ts';
import {
  AdminBootstrapError,
  AuthSubjectSchema,
  BootstrapPlatformAdminInputSchema,
  normalizeAuthSubject,
  parseBootstrapCliArgs,
  validateBootstrapInput,
  type AdminBootstrapErrorCode,
  type BootstrapPlatformAdminInput,
} from './bootstrapValidation.ts';
import { validateMigrationDirectUrl } from './migrations.ts';

export {
  AdminBootstrapError,
  AuthSubjectSchema,
  BootstrapPlatformAdminInputSchema,
  normalizeAuthSubject,
  parseBootstrapCliArgs,
  validateBootstrapInput,
  type AdminBootstrapErrorCode,
  type BootstrapPlatformAdminInput,
};

export const BOOTSTRAP_AUDIT_ACTION =
  'INITIAL_PLATFORM_ADMIN_BOOTSTRAPPED' as const;

const BOOTSTRAP_ADVISORY_LOCK_KEY = 728194031;

export interface BootstrapProfileRecord {
  id: string;
  authSubject: string | null;
  displayName: string;
  role: ProfileRole;
  accountStatus: AccountStatus;
  organisationId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface BootstrapTransactionClient {
  $queryRaw<T = unknown>(
    query: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T>;

  profile: {
    findFirst(args: {
      where: {
        OR?: Array<{ authSubject?: string | null; id?: string }>;
        authSubject?: string | null;
        id?: string;
      };
    }): Promise<BootstrapProfileRecord | null>;

    count(args: {
      where: {
        role?: ProfileRole;
        accountStatus?: AccountStatus;
      };
    }): Promise<number>;

    create(args: {
      data: {
        id: string;
        authSubject: string;
        displayName: string;
        role: ProfileRole;
        accountStatus: AccountStatus;
        organisationId: null;
      };
    }): Promise<BootstrapProfileRecord>;
  };

  auditLog: {
    create(args: {
      data: {
        actorId: string;
        action: string;
        resourceType: string;
        resourceId: string;
        reason: string;
        metadata: {
          authSubject: string;
          role: ProfileRole;
          accountStatus: AccountStatus;
          organisationId: null;
          bootstrapSource: 'cli';
        };
      };
    }): Promise<{ id: string }>;
  };
}

export interface BootstrapDatabaseClient {
  $transaction<T>(
    fn: (tx: BootstrapTransactionClient) => Promise<T>,
    options?: { isolationLevel?: 'Serializable' },
  ): Promise<T>;
}

export interface BootstrapPlatformAdminResult {
  outcome: 'bootstrapped' | 'already_bootstrapped';
  auditLogCreated: boolean;
  auditLogId?: string;
  profile: {
    id: string;
    authSubject: string;
    displayName: string;
    role: 'PLATFORM_ADMIN';
    accountStatus: 'ACTIVE';
    organisationId: null;
  };
}

function isConcurrencyOrSerializationError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }

  const code = (err as { code?: unknown }).code;

  return (
    code === '40001' ||
    code === '40P01' ||
    code === 'P2034' ||
    code === 'P2002' ||
    code === '23505'
  );
}

export async function bootstrapInitialPlatformAdmin(
  client: BootstrapDatabaseClient,
  rawInput: BootstrapPlatformAdminInput,
): Promise<BootstrapPlatformAdminResult> {
  const input = validateBootstrapInput(rawInput);

  try {
    return await client.$transaction(
      async (tx) => {
        // Acquire a transaction-scoped PostgreSQL advisory lock.
          await tx.
  $queryRaw<Array<{ locked: number }>>`
  WITH lock_acquired AS MATERIALIZED (
    SELECT pg_advisory_xact_lock(${BOOTSTRAP_ADVISORY_LOCK_KEY})
  )
  SELECT 1 AS locked
  FROM lock_acquired
`;

        const authTableRows = await tx.$queryRaw<
          Array<{ exists: boolean }>
        >`
          SELECT to_regclass('auth.users') IS NOT NULL AS exists
        `;

        if (!authTableRows[0]?.exists) {
          throw new AdminBootstrapError(
            'AUTH_USERS_TABLE_MISSING',
            'Supabase auth.users table was not found or is inaccessible via DIRECT_URL.',
          );
        }

        const authUserRows = await tx.$queryRaw<
          Array<{ id: string; deleted_at: Date | null }>
        >`
          SELECT id::text AS id, deleted_at
          FROM auth.users
          WHERE id = ${input.authSubject}::uuid
          LIMIT 1
        `;

        const authUser = authUserRows[0];

        if (!authUser || authUser.deleted_at !== null) {
          throw new AdminBootstrapError(
            'AUTH_USER_NOT_FOUND',
            'Supplied Supabase Auth UID does not exist or has been deleted in Supabase Auth.',
          );
        }

        const existingForSubject = await tx.profile.findFirst({
          where: {
            OR: [
              { authSubject: input.authSubject },
              { id: input.authSubject, authSubject: null },
            ],
          },
        });

        if (existingForSubject) {
          if (
            existingForSubject.role === 'PLATFORM_ADMIN' &&
            existingForSubject.accountStatus === 'ACTIVE' &&
            existingForSubject.authSubject === input.authSubject
          ) {
            return {
              outcome: 'already_bootstrapped',
              auditLogCreated: false,
              profile: {
                id: existingForSubject.id,
                authSubject: input.authSubject,
                displayName: existingForSubject.displayName,
                role: 'PLATFORM_ADMIN',
                accountStatus: 'ACTIVE',
                organisationId: null,
              },
            };
          }

          throw new AdminBootstrapError(
            'EXISTING_NON_ADMIN_PROFILE',
            'Supplied Supabase Auth UID already belongs to an existing profile that is not an ACTIVE PLATFORM_ADMIN; automatic promotion is refused.',
          );
        }

        const activeAdminCount = await tx.profile.count({
          where: {
            role: 'PLATFORM_ADMIN',
            accountStatus: 'ACTIVE',
          },
        });

        if (activeAdminCount > 0) {
          throw new AdminBootstrapError(
            'ACTIVE_ADMIN_ALREADY_EXISTS',
            'An ACTIVE PLATFORM_ADMIN already exists; refusing to create a second initial administrator.',
          );
        }

        const profileId = crypto.randomUUID();

        const createdProfile = await tx.profile.create({
          data: {
            id: profileId,
            authSubject: input.authSubject,
            displayName: input.displayName,
            role: 'PLATFORM_ADMIN',
            accountStatus: 'ACTIVE',
            organisationId: null,
          },
        });

        const createdAuditLog = await tx.auditLog.create({
          data: {
            actorId: createdProfile.id,
            action: BOOTSTRAP_AUDIT_ACTION,
            resourceType: 'profile',
            resourceId: createdProfile.id,
            reason:
              'Initial active PLATFORM_ADMIN profile bootstrapped via controlled CLI.',
            metadata: {
              authSubject: input.authSubject,
              role: 'PLATFORM_ADMIN',
              accountStatus: 'ACTIVE',
              organisationId: null,
              bootstrapSource: 'cli',
            },
          },
        });

        return {
          outcome: 'bootstrapped',
          auditLogCreated: true,
          auditLogId: createdAuditLog.id,
          profile: {
            id: createdProfile.id,
            authSubject: input.authSubject,
            displayName: createdProfile.displayName,
            role: 'PLATFORM_ADMIN',
            accountStatus: 'ACTIVE',
            organisationId: null,
          },
        };
      },
      { isolationLevel: 'Serializable' },
    );
  } catch (err) {
    if (err instanceof AdminBootstrapError) {
      throw err;
    }

    if (isConcurrencyOrSerializationError(err)) {
      throw new AdminBootstrapError(
        'TRANSACTION_CONFLICT',
        'Platform administrator bootstrap aborted due to a concurrent transaction or uniqueness conflict.',
      );
    }

    throw err;
  }
}

export async function runPlatformAdminBootstrapFromEnv(
  input: BootstrapPlatformAdminInput,
  rawDirectUrl: string | undefined = process.env['DIRECT_URL'],
): Promise<BootstrapPlatformAdminResult> {
  let directUrl: string;

  try {
    directUrl = validateMigrationDirectUrl(rawDirectUrl);
  } catch (err) {
    throw new AdminBootstrapError(
      'DIRECT_URL_INVALID',
      err instanceof Error
        ? err.message
        : 'DIRECT_URL validation failed.',
    );
  }

  const pgConfig = buildPgConnectionConfig(directUrl, process.env['SUPABASE_CA_CERT']);
  const pool = new pg.Pool({
    connectionString: pgConfig.connectionString,
    max: 2,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    statement_timeout: 10000,
    query_timeout: 10000,
    ...(pgConfig.ssl ? { ssl: pgConfig.ssl } : {}),
  });

  const adapter = new PrismaPg(pool);

  const prisma = new PrismaClient({
    adapter,
    log: ['error'],
  });

  try {
    return await bootstrapInitialPlatformAdmin(
      prisma as unknown as BootstrapDatabaseClient,
      input,
    );
  } finally {
    await prisma.$disconnect().catch(() => undefined);
    await pool.end().catch(() => undefined);
  }
}

