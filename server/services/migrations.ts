import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { buildPgConnectionConfig } from '../config/postgresSsl.ts';
import {
  extractPostgresPort,
  normalizePostgresUrl,
  stripSurroundingQuotes,
} from '../config/postgresUrl.ts';
import { logger } from './logger.ts';

const execFileAsync = promisify(execFile);

export const EXPECTED_FOUNDATION_TABLES = ['profiles', 'organisations', 'audit_logs'] as const;
export const EXPECTED_MILESTONE_03_TABLES = [
  'emergency_help_requests',
  'request_status_history',
  'request_assignments',
  'verification_records',
] as const;
export const EXPECTED_PHASE_1_OFFLINE_TABLES = [
  'communication_consents',
  'device_keys',
  'organisation_intake_devices',
  'offline_revocations',
  'offline_message_packets',
  'offline_delivery_acks',
] as const;
export const EXPECTED_APPLICATION_TABLES = [
  ...EXPECTED_FOUNDATION_TABLES,
  ...EXPECTED_MILESTONE_03_TABLES,
] as const;
export const EXPECTED_ALL_APPLICATION_TABLES = [
  ...EXPECTED_APPLICATION_TABLES,
  ...EXPECTED_PHASE_1_OFFLINE_TABLES,
] as const;
export const EXPECTED_POST_MIGRATION_TABLES = [
  ...EXPECTED_APPLICATION_TABLES,
  '_prisma_migrations',
] as const;
export const REQUIRED_MIGRATION_PORT = '5432' as const;

export interface PrismaMigrationRecord {
  migration_name: string;
  finished_at: Date | string | null;
  rolled_back_at: Date | string | null;
}

export type MigrationClassification =
  | {
      status: 'clean_initial_target';
      pendingMigrations: string[];
    }
  | {
      status: 'pending_migrations';
      pendingMigrations: string[];
    }
  | {
      status: 'already_applied';
      appliedCount: number;
    }
  | {
      status: 'stop_inconsistent';
      reason: string;
    };

export interface ControlledMigrationResult {
  outcome: 'applied' | 'skipped_already_applied';
  classification: MigrationClassification['status'];
  verifiedTables: string[];
  migrationStatusOutput?: string;
}

export function validateMigrationDirectUrl(rawDirectUrl: string | undefined): string {
  const unquoted = stripSurroundingQuotes(rawDirectUrl);
  if (!unquoted || unquoted.length === 0) {
    throw new Error(
      'DIRECT_URL is required for Prisma migrations (never falls back to DATABASE_URL).',
    );
  }

  const normalized = normalizePostgresUrl(unquoted);
  if (!normalized) {
    throw new Error(
      'DIRECT_URL must be a valid PostgreSQL connection URI (postgresql or postgres scheme).',
    );
  }

  const port = extractPostgresPort(normalized);
  if (port !== REQUIRED_MIGRATION_PORT) {
    throw new Error(
      `DIRECT_URL must target port ${REQUIRED_MIGRATION_PORT} (Supabase session pooler / direct PostgreSQL). Refusing migration on port ${port}.`,
    );
  }

  return normalized;
}

export function listLocalMigrations(migrationsDir: string): string[] {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found at ${migrationsDir}`);
  }

  return fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        fs.existsSync(path.join(migrationsDir, entry.name, 'migration.sql')),
    )
    .map((entry) => entry.name)
    .sort();
}

export function classifyMigrationState(input: {
  localMigrations: string[];
  hasPrismaMigrationsTable: boolean;
  appliedRecords: PrismaMigrationRecord[];
  existingAppTables: string[];
}): MigrationClassification {
  const { localMigrations, hasPrismaMigrationsTable, appliedRecords, existingAppTables } = input;

  if (localMigrations.length === 0) {
    return {
      status: 'stop_inconsistent',
      reason: 'No local Prisma SQL migrations were found under prisma/migrations.',
    };
  }

  const incompleteRecords = appliedRecords.filter(
    (record) => record.finished_at === null && record.rolled_back_at === null,
  );
  if (incompleteRecords.length > 0) {
    return {
      status: 'stop_inconsistent',
      reason:
        'Found failed or incomplete migration record(s) in public._prisma_migrations. Stopping without automatic repair.',
    };
  }

  const localSet = new Set(localMigrations);
  const unrecognizedRecords = appliedRecords.filter(
    (record) => !localSet.has(record.migration_name),
  );
  if (unrecognizedRecords.length > 0) {
    return {
      status: 'stop_inconsistent',
      reason:
        'Found unrecognized migration record(s) in public._prisma_migrations not present in local migrations. Stopping.',
    };
  }

  if (!hasPrismaMigrationsTable) {
    if (existingAppTables.length === 0) {
      return {
        status: 'clean_initial_target',
        pendingMigrations: localMigrations,
      };
    }

    return {
      status: 'stop_inconsistent',
      reason:
        'Application table(s) already exist in public schema while public._prisma_migrations is absent. Stopping without automatic repair.',
    };
  }

  if (appliedRecords.length === 0 && existingAppTables.length > 0) {
    return {
      status: 'stop_inconsistent',
      reason:
        'public._prisma_migrations exists with zero records while application table(s) already exist. Stopping without automatic repair.',
    };
  }

  const rolledBackRecords = appliedRecords.filter((record) => record.rolled_back_at !== null);
  if (rolledBackRecords.length > 0 && existingAppTables.length > 0) {
    return {
      status: 'stop_inconsistent',
      reason:
        'Found rolled-back migration record(s) in public._prisma_migrations alongside existing application table(s). Stopping without automatic retry or repair.',
    };
  }

  const finishedMigrations = new Set(
    appliedRecords
      .filter((record) => record.finished_at !== null && record.rolled_back_at === null)
      .map((record) => record.migration_name),
  );

  const pendingMigrations = localMigrations.filter((name) => !finishedMigrations.has(name));

  if (pendingMigrations.length === 0) {
    const requiredTables = localSet.has('20261217120000_offline_bluetooth_phase1')
      ? EXPECTED_ALL_APPLICATION_TABLES
      : localSet.has('20261206194500_emergency_help_requests')
        ? EXPECTED_APPLICATION_TABLES
        : EXPECTED_FOUNDATION_TABLES;
    const missingTables = requiredTables.filter((table) => !existingAppTables.includes(table));
    if (missingTables.length > 0) {
      return {
        status: 'stop_inconsistent',
        reason: `All migrations are marked applied in public._prisma_migrations, but expected table(s) are missing (${missingTables.join(', ')}). Stopping without automatic repair.`,
      };
    }

    return {
      status: 'already_applied',
      appliedCount: finishedMigrations.size,
    };
  }

  if (appliedRecords.length === 0 && existingAppTables.length === 0) {
    return {
      status: 'clean_initial_target',
      pendingMigrations,
    };
  }

  return {
    status: 'pending_migrations',
    pendingMigrations,
  };
}

async function inspectDatabaseState(
  directUrl: string,
  localMigrations: string[],
): Promise<{
  classification: MigrationClassification;
  hasPrismaMigrationsTable: boolean;
  existingAppTables: string[];
}> {
  const pgConfig = buildPgConnectionConfig(directUrl, process.env['SUPABASE_CA_CERT']);
  const client = new pg.Client({
    connectionString: pgConfig.connectionString,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
    ...(pgConfig.ssl ? { ssl: pgConfig.ssl } : {}),
  });

  await client.connect();
  try {
    const migrationsTableResult = await client.query<{ exists: boolean }>(
      `SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS exists`,
    );
    const hasPrismaMigrationsTable = Boolean(migrationsTableResult.rows[0]?.exists);

    const appTablesResult = await client.query<{ tablename: string }>(
      `SELECT tablename
       FROM pg_tables
       WHERE schemaname = 'public'
         AND tablename = ANY($1::text[])
       ORDER BY tablename ASC`,
      [[...EXPECTED_ALL_APPLICATION_TABLES]],
    );
    const existingAppTables = appTablesResult.rows.map((row) => row.tablename);

    let appliedRecords: PrismaMigrationRecord[] = [];
    if (hasPrismaMigrationsTable) {
      const recordsResult = await client.query<PrismaMigrationRecord>(
        `SELECT migration_name, finished_at, rolled_back_at
         FROM public._prisma_migrations
         ORDER BY started_at ASC`,
      );
      appliedRecords = recordsResult.rows;
    }

    const classification = classifyMigrationState({
      localMigrations,
      hasPrismaMigrationsTable,
      appliedRecords,
      existingAppTables,
    });

    return {
      classification,
      hasPrismaMigrationsTable,
      existingAppTables,
    };
  } finally {
    await client.end().catch(() => undefined);
  }
}

export function assertPostMigrationVerification(input: {
  verifiedTables: string[];
  hasProfilesAuthSubject: boolean;
}): void {
  const missingTables = EXPECTED_POST_MIGRATION_TABLES.filter(
    (table) => !input.verifiedTables.includes(table),
  );
  if (missingTables.length > 0) {
    throw new Error(
      `Post-migration table verification failed; missing public table(s): ${missingTables.join(', ')}`,
    );
  }

  if (!input.hasProfilesAuthSubject) {
    throw new Error(
      'Post-migration schema verification failed; missing required column public.profiles.auth_subject',
    );
  }
}

export async function verifyPostMigrationTables(directUrl: string): Promise<string[]> {
  const pgConfig = buildPgConnectionConfig(directUrl, process.env['SUPABASE_CA_CERT']);
  const client = new pg.Client({
    connectionString: pgConfig.connectionString,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
    ...(pgConfig.ssl ? { ssl: pgConfig.ssl } : {}),
  });

  await client.connect();
  try {
    const expectedVerificationTables = [
      ...EXPECTED_ALL_APPLICATION_TABLES,
      '_prisma_migrations',
    ];
    const result = await client.query<{ tablename: string }>(
      `SELECT tablename
       FROM pg_tables
       WHERE schemaname = 'public'
         AND tablename = ANY($1::text[])
       ORDER BY tablename ASC`,
      [expectedVerificationTables],
    );
    const verifiedTables = result.rows.map((row) => row.tablename);

    const authSubjectColumnResult = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'profiles'
           AND column_name = 'auth_subject'
       ) AS exists`,
    );
    const hasProfilesAuthSubject = Boolean(authSubjectColumnResult.rows[0]?.exists);

    assertPostMigrationVerification({
      verifiedTables,
      hasProfilesAuthSubject,
    });

    return verifiedTables;
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function runPrismaCliCommand(
  cwd: string,
  directUrl: string,
  args: string[],
): Promise<string> {
  const prismaCliPath = path.resolve(cwd, 'node_modules', 'prisma', 'build', 'index.js');
  if (!fs.existsSync(prismaCliPath)) {
    throw new Error('Prisma CLI entrypoint was not found in node_modules/prisma/build/index.js');
  }

  const { stdout, stderr } = await execFileAsync(process.execPath, [prismaCliPath, ...args], {
    cwd,
    env: {
      ...process.env,
      DIRECT_URL: directUrl,
    },
    timeout: 60000,
    maxBuffer: 1024 * 1024,
  });

  return [stdout, stderr].filter((part) => part && part.trim().length > 0).join('\n');
}

export async function runControlledMigration(options?: {
  cwd?: string;
}): Promise<ControlledMigrationResult> {
  const cwd = options?.cwd ?? process.cwd();
  const directUrl = validateMigrationDirectUrl(process.env['DIRECT_URL']);
  const migrationsDir = path.resolve(cwd, 'prisma', 'migrations');
  const localMigrations = listLocalMigrations(migrationsDir);

  logger.info('Starting pre-migration PostgreSQL inspection', {
    localMigrationCount: localMigrations.length,
    requiredPort: REQUIRED_MIGRATION_PORT,
  });

  const inspection = await inspectDatabaseState(directUrl, localMigrations);

  logger.info('Pre-migration PostgreSQL inspection complete', {
    hasPrismaMigrationsTable: inspection.hasPrismaMigrationsTable,
    existingAppTables: inspection.existingAppTables,
    classification: inspection.classification.status,
  });

  if (inspection.classification.status === 'stop_inconsistent') {
    throw new Error(inspection.classification.reason);
  }

  if (inspection.classification.status === 'already_applied') {
    const verifiedTables = await verifyPostMigrationTables(directUrl);
    logger.info('All Prisma migrations are already applied; skipping migrate deploy', {
      appliedCount: inspection.classification.appliedCount,
      verifiedTables,
    });

    return {
      outcome: 'skipped_already_applied',
      classification: 'already_applied',
      verifiedTables,
    };
  }

  logger.info('Executing controlled prisma migrate deploy', {
    pendingMigrations: inspection.classification.pendingMigrations,
  });

  const deployOutput = await runPrismaCliCommand(cwd, directUrl, ['migrate', 'deploy']);
  logger.info('Prisma migrate deploy completed', { output: deployOutput });

  const statusOutput = await runPrismaCliCommand(cwd, directUrl, ['migrate', 'status']);
  logger.info('Prisma migrate status verified', { output: statusOutput });

  const verifiedTables = await verifyPostMigrationTables(directUrl);

  logger.info('Post-migration PostgreSQL tables and columns verified', {
    verifiedTables,
    verifiedColumns: ['profiles.auth_subject'],
  });

  return {
    outcome: 'applied',
    classification: inspection.classification.status,
    verifiedTables,
    migrationStatusOutput: statusOutput,
  };
}
