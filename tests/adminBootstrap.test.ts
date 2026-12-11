
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  AdminBootstrapError,
  BOOTSTRAP_AUDIT_ACTION,
  bootstrapInitialPlatformAdmin,
  parseBootstrapCliArgs,
  runPlatformAdminBootstrapFromEnv,
  type BootstrapDatabaseClient,
  type BootstrapProfileRecord,
  type BootstrapTransactionClient,
} from '../server/services/adminBootstrap.ts';
import { sanitizeForLog } from '../server/services/logger.ts';
import type { AccountStatus, ProfileRole } from '../shared/schemas.ts';

interface InMemoryAuthUser {
  id: string;
  deletedAt: Date | null;
}

interface InMemoryAuditLog {
  id: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  reason: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

class InMemoryBootstrapDatabase {
  public authUsersTableExists = true;
  public authUsers = new Map<string, InMemoryAuthUser>();
  public profiles = new Map<string, BootstrapProfileRecord>();
  public auditLogs: InMemoryAuditLog[] = [];
  public advisoryLocksAcquired: number[] = [];
  public transactionIsolationLevels: Array<string | undefined> = [];
  public injectTransactionErrorOnAuditCreate: Error | null = null;
  public injectTransactionErrorBeforeCommit: Error | null = null;

  private tick = 0;

  private nextDate(): Date {
    this.tick += 1;
    return new Date(Date.UTC(2026, 11, 7, 3, 30, this.tick));
  }

  public addAuthUser(id: string, deletedAt: Date | null = null): void {
    this.authUsers.set(id, { id, deletedAt });
  }

  public addProfile(
    overrides: Partial<BootstrapProfileRecord> &
      Pick<BootstrapProfileRecord, 'displayName'>,
  ): BootstrapProfileRecord {
    const now = this.nextDate();

    const record: BootstrapProfileRecord = {
      id: overrides.id ?? crypto.randomUUID(),
      authSubject: overrides.authSubject ?? null,
      displayName: overrides.displayName,
      role: overrides.role ?? 'RESIDENT',
      accountStatus: overrides.accountStatus ?? 'PENDING',
      organisationId: overrides.organisationId ?? null,
      createdAt: overrides.createdAt ?? now,
      updatedAt: overrides.updatedAt ?? now,
    };

    this.profiles.set(record.id, record);
    return record;
  }

  public createClient(): BootstrapDatabaseClient {
    const db = this;

    return {
      async $transaction<T>(
        fn: (tx: BootstrapTransactionClient) => Promise<T>,
        options?: { isolationLevel?: 'Serializable' },
      ): Promise<T> {
        db.transactionIsolationLevels.push(options?.isolationLevel);

        // Snapshot mutable store state for faithful rollback behavior.
        const profilesSnapshot = new Map(
          Array.from(db.profiles.entries()).map(([k, v]) => [
            k,
            { ...v },
          ]),
        );

        const auditLogsSnapshot = db.auditLogs.map((entry) => ({
          ...entry,
        }));

        const tx: BootstrapTransactionClient = {
          async $queryRaw<R = unknown>(
            query: TemplateStringsArray,
            ...values: unknown[]
          ): Promise<R> {
            const sqlText = query.join('?');

            // Simulate the transaction-scoped advisory lock.
            if (sqlText.includes('pg_advisory_xact_lock')) {
              const lockKey = Number(values[0]);
              db.advisoryLocksAcquired.push(lockKey);

              return [
                { pg_advisory_xact_lock: null },
              ] as unknown as R;
            }

            // Simulate checking whether Supabase auth.users exists.
            if (sqlText.includes("to_regclass('auth.users')")) {
              return [
                { exists: db.authUsersTableExists },
              ] as unknown as R;
            }

            // Simulate looking up a Supabase Auth user.
            if (sqlText.includes('FROM auth.users')) {
              const uid = String(values[0] ?? '');
              const found = db.authUsers.get(uid);

              return (
                found
                  ? [{ id: found.id, deleted_at: found.deletedAt }]
                  : []
              ) as unknown as R;
            }

            throw new Error(
              `Unexpected raw query in test double: ${sqlText}`,
            );
          },

          profile: {
            async findFirst(args: {
              where: {
                OR?: Array<{
                  authSubject?: string | null;
                  id?: string;
                }>;
                authSubject?: string | null;
                id?: string;
              };
            }) {
              const list = Array.from(db.profiles.values());

              const match = list.find((p) => {
                if (args.where.OR) {
                  return args.where.OR.some((branch) => {
                    if (
                      branch.authSubject !== undefined &&
                      p.authSubject !== branch.authSubject
                    ) {
                      return false;
                    }

                    if (
                      branch.id !== undefined &&
                      p.id !== branch.id
                    ) {
                      return false;
                    }

                    return true;
                  });
                }

                if (
                  args.where.authSubject !== undefined &&
                  p.authSubject !== args.where.authSubject
                ) {
                  return false;
                }

                if (
                  args.where.id !== undefined &&
                  p.id !== args.where.id
                ) {
                  return false;
                }

                return true;
              });

              return match ? { ...match } : null;
            },

            async count(args: {
              where: {
                role?: ProfileRole;
                accountStatus?: AccountStatus;
              };
            }) {
              return Array.from(db.profiles.values()).filter((p) => {
                if (
                  args.where.role !== undefined &&
                  p.role !== args.where.role
                ) {
                  return false;
                }

                if (
                  args.where.accountStatus !== undefined &&
                  p.accountStatus !== args.where.accountStatus
                ) {
                  return false;
                }

                return true;
              }).length;
            },

            async create(args: {
              data: {
                id: string;
                authSubject: string;
                displayName: string;
                role: ProfileRole;
                accountStatus: AccountStatus;
                organisationId: null;
              };
            }) {
              const duplicateSubject = Array.from(
                db.profiles.values(),
              ).some(
                (p) => p.authSubject === args.data.authSubject,
              );

              if (duplicateSubject) {
                throw Object.assign(
                  new Error(
                    'Unique constraint failed on auth_subject',
                  ),
                  { code: 'P2002' },
                );
              }

              const now = db.nextDate();

              const record: BootstrapProfileRecord = {
                id: args.data.id,
                authSubject: args.data.authSubject,
                displayName: args.data.displayName,
                role: args.data.role,
                accountStatus: args.data.accountStatus,
                organisationId: args.data.organisationId,
                createdAt: now,
                updatedAt: now,
              };

              db.profiles.set(record.id, record);

              return { ...record };
            },
          },

          auditLog: {
            async create(args: {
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
            }) {
              if (db.injectTransactionErrorOnAuditCreate) {
                const err = db.injectTransactionErrorOnAuditCreate;
                db.injectTransactionErrorOnAuditCreate = null;
                throw err;
              }

              const entry: InMemoryAuditLog = {
                id: crypto.randomUUID(),
                actorId: args.data.actorId,
                action: args.data.action,
                resourceType: args.data.resourceType,
                resourceId: args.data.resourceId,
                reason: args.data.reason,
                metadata: args.data.metadata,
                createdAt: db.nextDate(),
              };

              db.auditLogs.push(entry);

              return { id: entry.id };
            },
          },
        };

        try {
          const result = await fn(tx);

          if (db.injectTransactionErrorBeforeCommit) {
            const err = db.injectTransactionErrorBeforeCommit;
            db.injectTransactionErrorBeforeCommit = null;
            throw err;
          }

          return result;
        } catch (err) {
          db.profiles = profilesSnapshot;
          db.auditLogs = auditLogsSnapshot;
          throw err;
        }
      },
    };
  }
}

test(
  'Successful provisioning creates ACTIVE PLATFORM_ADMIN profile, Serializable advisory lock, and audit log',
  async () => {
    const db = new InMemoryBootstrapDatabase();
    const authUid = crypto.randomUUID();
    db.addAuthUser(authUid);

    const result = await bootstrapInitialPlatformAdmin(
      db.createClient(),
      {
        authSubject: authUid,
        displayName: 'WinterShield Lead Admin',
      },
    );

    assert.equal(result.outcome, 'bootstrapped');
    assert.equal(result.auditLogCreated, true);
    assert.ok(result.auditLogId);
    assert.notEqual(result.profile.id, authUid);
    assert.equal(result.profile.authSubject, authUid);
    assert.equal(
      result.profile.displayName,
      'WinterShield Lead Admin',
    );
    assert.equal(result.profile.role, 'PLATFORM_ADMIN');
    assert.equal(result.profile.accountStatus, 'ACTIVE');
    assert.equal(result.profile.organisationId, null);

    assert.deepEqual(
      db.transactionIsolationLevels,
      ['Serializable'],
    );
    assert.equal(db.advisoryLocksAcquired.length, 1);
    assert.equal(db.advisoryLocksAcquired[0], 728194031);

    assert.equal(db.profiles.size, 1);

    const storedProfile = db.profiles.get(result.profile.id);
    assert.ok(storedProfile);
    assert.equal(storedProfile.authSubject, authUid);
    assert.equal(storedProfile.role, 'PLATFORM_ADMIN');
    assert.equal(storedProfile.accountStatus, 'ACTIVE');
    assert.equal(storedProfile.organisationId, null);
    assert.ok(storedProfile.createdAt instanceof Date);
    assert.ok(storedProfile.updatedAt instanceof Date);

    assert.equal(db.auditLogs.length, 1);
    assert.equal(
      db.auditLogs[0]?.action,
      BOOTSTRAP_AUDIT_ACTION,
    );
    assert.equal(db.auditLogs[0]?.actorId, result.profile.id);
    assert.equal(db.auditLogs[0]?.resourceType, 'profile');
    assert.equal(db.auditLogs[0]?.resourceId, result.profile.id);
  },
);

test(
  'Duplicate execution for same ACTIVE PLATFORM_ADMIN returns idempotent success without duplicating records',
  async () => {
    const db = new InMemoryBootstrapDatabase();
    const authUid = crypto.randomUUID();
    db.addAuthUser(authUid);

    const first = await bootstrapInitialPlatformAdmin(
      db.createClient(),
      {
        authSubject: authUid,
        displayName: 'WinterShield Lead Admin',
      },
    );

    const second = await bootstrapInitialPlatformAdmin(
      db.createClient(),
      {
        authSubject: authUid,
        displayName: 'WinterShield Lead Admin',
      },
    );

    assert.equal(first.outcome, 'bootstrapped');
    assert.equal(second.outcome, 'already_bootstrapped');
    assert.equal(second.auditLogCreated, false);
    assert.equal(second.auditLogId, undefined);
    assert.equal(second.profile.id, first.profile.id);
    assert.equal(db.profiles.size, 1);
    assert.equal(db.auditLogs.length, 1);
  },
);

test(
  'Refuses to create a second administrator when an ACTIVE PLATFORM_ADMIN already exists',
  async () => {
    const db = new InMemoryBootstrapDatabase();
    const existingAdminUid = crypto.randomUUID();
    const secondAdminUid = crypto.randomUUID();

    db.addAuthUser(existingAdminUid);
    db.addAuthUser(secondAdminUid);

    db.addProfile({
      authSubject: existingAdminUid,
      displayName: 'Existing Platform Admin',
      role: 'PLATFORM_ADMIN',
      accountStatus: 'ACTIVE',
    });

    await assert.rejects(
      () =>
        bootstrapInitialPlatformAdmin(db.createClient(), {
          authSubject: secondAdminUid,
          displayName: 'Second Admin Attempt',
        }),
      (err: unknown) => {
        assert.ok(err instanceof AdminBootstrapError);
        assert.equal(
          err.code,
          'ACTIVE_ADMIN_ALREADY_EXISTS',
        );
        return true;
      },
    );

    assert.equal(db.profiles.size, 1);
    assert.equal(db.auditLogs.length, 0);
  },
);

test(
  'Refuses automatic promotion for existing resident, pending, suspended, or unlinked profiles',
  async () => {
    const cases: Array<{
      label: string;
      role: ProfileRole;
      accountStatus: AccountStatus;
      linkViaFallbackId?: boolean;
    }> = [
      {
        label: 'resident',
        role: 'RESIDENT',
        accountStatus: 'ACTIVE',
      },
      {
        label: 'pending resident',
        role: 'RESIDENT',
        accountStatus: 'PENDING',
      },
      {
        label: 'suspended admin',
        role: 'PLATFORM_ADMIN',
        accountStatus: 'SUSPENDED',
      },
      {
        label: 'pending admin',
        role: 'PLATFORM_ADMIN',
        accountStatus: 'PENDING',
      },
      {
        label: 'org admin',
        role: 'ORG_ADMIN',
        accountStatus: 'ACTIVE',
      },
      {
        label: 'unlinked fallback resident',
        role: 'RESIDENT',
        accountStatus: 'ACTIVE',
        linkViaFallbackId: true,
      },
    ];

    for (const testCase of cases) {
      const db = new InMemoryBootstrapDatabase();
      const uid = crypto.randomUUID();

      db.addAuthUser(uid);

      const existing = db.addProfile({
        id: testCase.linkViaFallbackId
          ? uid
          : crypto.randomUUID(),
        authSubject: testCase.linkViaFallbackId
          ? null
          : uid,
        displayName: `Existing ${testCase.label}`,
        role: testCase.role,
        accountStatus: testCase.accountStatus,
      });

      await assert.rejects(
        () =>
          bootstrapInitialPlatformAdmin(db.createClient(), {
            authSubject: uid,
            displayName: 'Attempted Promotion',
          }),
        (err: unknown) => {
          assert.ok(err instanceof AdminBootstrapError);
          assert.equal(
            err.code,
            'EXISTING_NON_ADMIN_PROFILE',
          );
          return true;
        },
      );

      const preserved = db.profiles.get(existing.id);

      assert.ok(preserved);
      assert.equal(preserved.role, testCase.role);
      assert.equal(
        preserved.accountStatus,
        testCase.accountStatus,
      );
      assert.equal(db.auditLogs.length, 0);
    }
  },
);

test(
  'Rejects invalid UID, invalid display name, and forbidden credential CLI arguments safely',
  async () => {
    const db = new InMemoryBootstrapDatabase();

    await assert.rejects(
      () =>
        bootstrapInitialPlatformAdmin(db.createClient(), {
          authSubject: 'not-a-valid-uuid',
          displayName: 'WinterShield Admin',
        }),
      (err: unknown) => {
        assert.ok(err instanceof AdminBootstrapError);
        assert.equal(err.code, 'INVALID_INPUT');
        return true;
      },
    );

    assert.throws(
      () =>
        parseBootstrapCliArgs([
          '--uid',
          'bad-uid',
          '--display-name',
          'Admin',
        ]),
      (err: unknown) => {
        assert.ok(err instanceof AdminBootstrapError);
        assert.equal(err.code, 'INVALID_INPUT');
        return true;
      },
    );

    assert.throws(
      () =>
        parseBootstrapCliArgs([
          '--uid',
          crypto.randomUUID(),
          '--display-name',
          ' ',
        ]),
      (err: unknown) => {
        assert.ok(err instanceof AdminBootstrapError);
        assert.equal(err.code, 'INVALID_INPUT');
        return true;
      },
    );

    for (const forbidden of [
      '--password=TopSecretPassword123',
      '--jwt=eyJhbGciOiJFUzI1NiJ9.payload.sig',
      '--service-role-key=sb_secret_12345',
      '--token=secret-token',
      '--direct-url=postgresql://postgres:secret@host:5432/postgres',
    ]) {
      assert.throws(
        () =>
          parseBootstrapCliArgs([
            '--uid',
            crypto.randomUUID(),
            '--display-name',
            'Admin',
            forbidden,
          ]),
        (err: unknown) => {
          assert.ok(err instanceof AdminBootstrapError);
          assert.equal(
            err.code,
            'FORBIDDEN_CLI_ARGUMENT',
          );
          assert.equal(
            err.message.includes('TopSecretPassword123'),
            false,
          );
          assert.equal(
            err.message.includes('eyJhbGciOiJFUzI1NiJ9'),
            false,
          );
          assert.equal(
            err.message.includes('sb_secret_12345'),
            false,
          );
          return true;
        },
      );
    }

    const parsedValid = parseBootstrapCliArgs([
      '--',
      `--uid=${crypto.randomUUID()}`,
      '--display-name',
      '  Hackstead Admin  ',
    ]);

    assert.equal(parsedValid.displayName, 'Hackstead Admin');
    assert.equal(db.profiles.size, 0);
  },
);

test(
  'Rejects missing, soft-deleted, or unavailable Supabase Auth users before provisioning',
  async () => {
    const db = new InMemoryBootstrapDatabase();
    const missingUid = crypto.randomUUID();

    await assert.rejects(
      () =>
        bootstrapInitialPlatformAdmin(db.createClient(), {
          authSubject: missingUid,
          displayName: 'Missing Auth User',
        }),
      (err: unknown) => {
        assert.ok(err instanceof AdminBootstrapError);
        assert.equal(err.code, 'AUTH_USER_NOT_FOUND');
        return true;
      },
    );

    const deletedUid = crypto.randomUUID();

    db.addAuthUser(
      deletedUid,
      new Date('2026-12-07T00:00:00.000Z'),
    );

    await assert.rejects(
      () =>
        bootstrapInitialPlatformAdmin(db.createClient(), {
          authSubject: deletedUid,
          displayName: 'Deleted Auth User',
        }),
      (err: unknown) => {
        assert.ok(err instanceof AdminBootstrapError);
        assert.equal(err.code, 'AUTH_USER_NOT_FOUND');
        return true;
      },
    );

    db.authUsersTableExists = false;

    const validUid = crypto.randomUUID();
    db.addAuthUser(validUid);

    await assert.rejects(
      () =>
        bootstrapInitialPlatformAdmin(db.createClient(), {
          authSubject: validUid,
          displayName: 'No Auth Table',
        }),
      (err: unknown) => {
        assert.ok(err instanceof AdminBootstrapError);
        assert.equal(
          err.code,
          'AUTH_USERS_TABLE_MISSING',
        );
        return true;
      },
    );

    assert.equal(db.profiles.size, 0);
    assert.equal(db.auditLogs.length, 0);
  },
);

test(
  'Transaction and serialization/concurrency failures roll back cleanly with zero partial writes',
  async () => {
    const db = new InMemoryBootstrapDatabase();
    const authUid = crypto.randomUUID();

    db.addAuthUser(authUid);

    db.injectTransactionErrorOnAuditCreate = Object.assign(
      new Error(
        'could not serialize access due to concurrent update',
      ),
      { code: '40001' },
    );

    await assert.rejects(
      () =>
        bootstrapInitialPlatformAdmin(db.createClient(), {
          authSubject: authUid,
          displayName: 'Concurrent Admin',
        }),
      (err: unknown) => {
        assert.ok(err instanceof AdminBootstrapError);
        assert.equal(err.code, 'TRANSACTION_CONFLICT');
        return true;
      },
    );

    assert.equal(db.profiles.size, 0);
    assert.equal(db.auditLogs.length, 0);

    db.injectTransactionErrorBeforeCommit = Object.assign(
      new Error(
        'Transaction failed due to a write conflict or a deadlock',
      ),
      { code: 'P2034' },
    );

    await assert.rejects(
      () =>
        bootstrapInitialPlatformAdmin(db.createClient(), {
          authSubject: authUid,
          displayName: 'Concurrent Admin Retry',
        }),
      (err: unknown) => {
        assert.ok(err instanceof AdminBootstrapError);
        assert.equal(err.code, 'TRANSACTION_CONFLICT');
        return true;
      },
    );

    assert.equal(db.profiles.size, 0);
    assert.equal(db.auditLogs.length, 0);
  },
);

test(
  'runPlatformAdminBootstrapFromEnv enforces DIRECT_URL on port 5432 and sanitizes errors',
  async () => {
    const uid = crypto.randomUUID();

    const txPoolerUrl =
      'postgresql://postgres.ref:SuperSecretPass99@aws-0.pooler.supabase.com:6543/postgres?pgbouncer=true';

    await assert.rejects(
      () =>
        runPlatformAdminBootstrapFromEnv(
          {
            authSubject: uid,
            displayName: 'WinterShield Admin',
          },
          undefined,
        ),
      (err: unknown) => {
        assert.ok(err instanceof AdminBootstrapError);
        assert.equal(err.code, 'DIRECT_URL_INVALID');
        return true;
      },
    );

    await assert.rejects(
      () =>
        runPlatformAdminBootstrapFromEnv(
          {
            authSubject: uid,
            displayName: 'WinterShield Admin',
          },
          txPoolerUrl,
        ),
      (err: unknown) => {
        assert.ok(err instanceof AdminBootstrapError);
        assert.equal(err.code, 'DIRECT_URL_INVALID');
        assert.equal(
          err.message.includes('SuperSecretPass99'),
          false,
        );

        const sanitized = JSON.stringify(
          sanitizeForLog({
            error: err,
            direct_url: txPoolerUrl,
          }),
        );

        assert.equal(
          sanitized.includes('SuperSecretPass99'),
          false,
        );

        return true;
      },
    );
  },
);

test(
  'Normalizes uppercase, lowercase, and mixed-case UUIDs to lowercase JWT sub format before storage',
  async () => {
    const baseLowerUid = crypto.randomUUID().toLowerCase();
    const upperUid = baseLowerUid.toUpperCase();

    const mixedCaseUid = baseLowerUid
      .split('')
      .map((ch, idx) =>
        idx % 2 === 0
          ? ch.toUpperCase()
          : ch.toLowerCase(),
      )
      .join('');

    const parsedUpper = parseBootstrapCliArgs([
      `--uid=${upperUid}`,
      '--display-name',
      'Uppercase UUID Admin',
    ]);

    assert.equal(parsedUpper.authSubject, baseLowerUid);

    const parsedMixed = parseBootstrapCliArgs([
      `--uid=  ${mixedCaseUid}  `,
      '--display-name',
      'MixedCase UUID Admin',
    ]);

    assert.equal(parsedMixed.authSubject, baseLowerUid);

    const parsedLower = parseBootstrapCliArgs([
      `--uid=${baseLowerUid}`,
      '--display-name',
      'Lowercase UUID Admin',
    ]);

    assert.equal(parsedLower.authSubject, baseLowerUid);

    const db = new InMemoryBootstrapDatabase();
    db.addAuthUser(baseLowerUid);

    const created = await bootstrapInitialPlatformAdmin(
      db.createClient(),
      {
        authSubject: upperUid,
        displayName: 'Normalized Admin',
      },
    );

    assert.equal(created.outcome, 'bootstrapped');
    assert.equal(created.profile.authSubject, baseLowerUid);

    const stored = db.profiles.get(created.profile.id);
    assert.equal(stored?.authSubject, baseLowerUid);

    const idempotentMixed =
      await bootstrapInitialPlatformAdmin(
        db.createClient(),
        {
          authSubject: mixedCaseUid,
          displayName: 'Normalized Admin',
        },
      );

    assert.equal(
      idempotentMixed.outcome,
      'already_bootstrapped',
    );
    assert.equal(idempotentMixed.auditLogCreated, false);
    assert.equal(
      idempotentMixed.profile.authSubject,
      baseLowerUid,
    );
    assert.equal(db.profiles.size, 1);
    assert.equal(db.auditLogs.length, 1);
  },
);
