import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import type { PrismaClient } from '@prisma/client';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { attachApiErrorHandler, createApp } from '../server/app.ts';
import { parseEnv } from '../server/config/env.ts';
import type { TokenVerifier } from '../server/middleware/authenticate.ts';
import type { DatabaseService } from '../server/services/database.ts';
import {
  type AccountStatus,
  type AssistanceStatus,
  type AssignmentStatus,
  type HelpRequestCategory,
  type HelpRequestPriority,
  type HelpRequestView,
  type OrganisationApprovalStatus,
  type ProfileRole,
  type StatusHistoryTrack,
  type VerificationOutcome,
  type VerificationStatus,
} from '../shared/schemas.ts';
import { resolveSupabasePublicConfig } from '../src/config/supabase.ts';
import {
  evaluateServerAccessFromListResult,
  selectOrganisationVisibleRequests,
  selectResidentVisibleRequests,
  selectVolunteerVisibleRequests,
} from '../src/services/accessState.ts';
import {
  assignHelpRequest,
  createHelpRequest,
  getHelpRequestById,
  getHelpRequestHistory,
  listHelpRequests,
  updateAssistanceProgress,
  verifyHelpRequest,
  type FetchImpl,
} from '../src/services/helpRequestsApi.ts';
import {
  clearRememberedProfileCookie,
  CONSENT_COOKIE_NAME,
  PROFILE_COOKIE_NAME,
  readCookieConsent,
  readRememberedProfile,
  resetAllCookieConsent,
  writeCookieConsent,
  writeRememberedProfile,
  type CookieStoreAdapter,
} from '../src/services/cookieConsent.ts';
import {
  createSupabaseAuthAdapter,
  isSessionExpired,
  mapSupabaseSessionToUser,
} from '../src/services/supabaseAuth.ts';

function buildFakeSession(overrides?: Partial<Session>): Session {
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: 'supabase-jwt-token-sample',
    refresh_token: 'supabase-refresh-sample',
    expires_in: 3600,
    expires_at: futureExp,
    token_type: 'bearer',
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'resident@example.org',
      app_metadata: { provider: 'google' },
      user_metadata: {
        full_name: 'Elena Vance',
        avatar_url: 'https://lh3.googleusercontent.com/example-avatar',
      },
      created_at: '2026-12-01T00:00:00.000Z',
    },
    ...overrides,
  } as Session;
}

class InMemoryFrontendTestStore {
  public profiles = new Map<
    string,
    {
      id: string;
      authSubject: string | null;
      displayName: string;
      role: ProfileRole;
      accountStatus: AccountStatus;
      organisationId: string | null;
      createdAt: Date;
      updatedAt: Date;
    }
  >();
  public organisations = new Map<
    string,
    {
      id: string;
      name: string;
      approvalStatus: OrganisationApprovalStatus;
      createdAt: Date;
      updatedAt: Date;
    }
  >();
  public helpRequests = new Map<
    string,
    {
      id: string;
      residentId: string;
      category: HelpRequestCategory;
      description: string;
      approximateLocation: string;
      contactInfo: string | null;
      priority: HelpRequestPriority;
      verificationStatus: VerificationStatus;
      assistanceStatus: AssistanceStatus;
      createdAt: Date;
      updatedAt: Date;
    }
  >();
  public histories: Array<{
    id: string;
    requestId: string;
    track: StatusHistoryTrack;
    previousStatus: string;
    newStatus: string;
    changedById: string | null;
    reason: string;
    isInternal: boolean;
    createdAt: Date;
  }> = [];
  public assignments: Array<{
    id: string;
    requestId: string;
    organisationId: string | null;
    responderId: string | null;
    assignmentStatus: AssignmentStatus;
    assignedById: string | null;
    notes: string | null;
    assignedAt: Date;
    updatedAt: Date;
  }> = [];
  public verifications: Array<{
    id: string;
    requestId: string;
    organisationId: string | null;
    verifierId: string | null;
    outcome: VerificationOutcome;
    notes: string;
    createdAt: Date;
  }> = [];
  public auditLogs: Array<Record<string, unknown>> = [];
  private tick = 0;

  private nextDate(): Date {
    this.tick += 1;
    return new Date(Date.UTC(2026, 11, 10, 12, 0, this.tick));
  }

  public createPrismaClientDouble(): PrismaClient {
    const store = this;

    const hydrateRequest = (
      req: NonNullable<ReturnType<typeof store.helpRequests.get>>,
      include?: { assignments?: unknown; verificationRecords?: unknown },
    ) => ({
      ...req,
      ...(include?.assignments
        ? {
            assignments: store.assignments
              .filter((a) => a.requestId === req.id)
              .sort((a, b) => a.assignedAt.getTime() - b.assignedAt.getTime()),
          }
        : {}),
      ...(include?.verificationRecords
        ? {
            verificationRecords: store.verifications
              .filter((v) => v.requestId === req.id)
              .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
          }
        : {}),
    });

    const matchesAssignmentSome = (requestId: string, some: Record<string, unknown>): boolean => {
      return store.assignments.some((a) => {
        if (a.requestId !== requestId) {
          return false;
        }
        if (typeof some.organisationId === 'string' && a.organisationId !== some.organisationId) {
          return false;
        }
        if (
          typeof some.assignmentStatus === 'object' &&
          some.assignmentStatus !== null &&
          'notIn' in some.assignmentStatus
        ) {
          const excluded = (some.assignmentStatus as { notIn: string[] }).notIn;
          if (excluded.includes(a.assignmentStatus)) {
            return false;
          }
        }
        if (Array.isArray(some.OR)) {
          const matchedOr = some.OR.some((branch: Record<string, unknown>) => {
            if (typeof branch.responderId === 'string') {
              return a.responderId === branch.responderId;
            }
            if (typeof branch.organisationId === 'string') {
              return a.organisationId === branch.organisationId;
            }
            return false;
          });
          if (!matchedOr) {
            return false;
          }
        }
        return true;
      });
    };

    const client = {
      profile: {
        async findUnique(args: { where: { id: string }; include?: { organisation?: unknown } }) {
          const profile = store.profiles.get(args.where.id);
          if (!profile) {
            return null;
          }
          const org = profile.organisationId
            ? store.organisations.get(profile.organisationId) ?? null
            : null;
          return {
            ...profile,
            ...(args.include?.organisation
              ? {
                  organisation: org
                    ? { id: org.id, approvalStatus: org.approvalStatus }
                    : null,
                }
              : {}),
          };
        },
        async findFirst(args: {
          where: { authSubject?: string | null; id?: string };
          include?: { organisation?: unknown };
        }) {
          const profile = Array.from(store.profiles.values()).find((p) => {
            if (args.where.id !== undefined && p.id !== args.where.id) {
              return false;
            }
            if (args.where.authSubject !== undefined && p.authSubject !== args.where.authSubject) {
              return false;
            }
            return true;
          });
          if (!profile) {
            return null;
          }
          const org = profile.organisationId
            ? store.organisations.get(profile.organisationId) ?? null
            : null;
          return {
            ...profile,
            ...(args.include?.organisation
              ? {
                  organisation: org
                    ? { id: org.id, approvalStatus: org.approvalStatus }
                    : null,
                }
              : {}),
          };
        },
      },
      organisation: {
        async findUnique(args: { where: { id: string } }) {
          return store.organisations.get(args.where.id) ?? null;
        },
      },
      emergencyHelpRequest: {
        async create(args: {
          data: {
            residentId: string;
            category: HelpRequestCategory;
            description: string;
            approximateLocation: string;
            contactInfo: string | null;
            priority: HelpRequestPriority;
            verificationStatus: VerificationStatus;
            assistanceStatus: AssistanceStatus;
          };
          include?: { assignments?: unknown; verificationRecords?: unknown };
        }) {
          const now = store.nextDate();
          const created = {
            id: crypto.randomUUID(),
            ...args.data,
            createdAt: now,
            updatedAt: now,
          };
          store.helpRequests.set(created.id, created);
          return hydrateRequest(created, args.include);
        },
        async findUnique(args: {
          where: { id: string };
          include?: { assignments?: unknown; verificationRecords?: unknown };
        }) {
          const found = store.helpRequests.get(args.where.id);
          return found ? hydrateRequest(found, args.include) : null;
        },
        async findMany(args: {
          where?: Record<string, unknown>;
          take?: number;
          skip?: number;
          include?: { assignments?: unknown; verificationRecords?: unknown };
        }) {
          const where = args.where ?? {};
          let rows = Array.from(store.helpRequests.values()).filter((req) => {
            if (typeof where.residentId === 'string' && req.residentId !== where.residentId) {
              return false;
            }
            if (
              typeof where.assignments === 'object' &&
              where.assignments !== null &&
              'some' in where.assignments
            ) {
              if (
                !matchesAssignmentSome(
                  req.id,
                  (where.assignments as { some: Record<string, unknown> }).some,
                )
              ) {
                return false;
              }
            }
            return true;
          });
          rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
          rows = rows.slice(args.skip ?? 0, (args.skip ?? 0) + (args.take ?? 25));
          return rows.map((req) => hydrateRequest(req, args.include));
        },
        async update(args: {
          where: { id: string };
          data: Partial<{ verificationStatus: VerificationStatus; assistanceStatus: AssistanceStatus }>;
        }) {
          const existing = store.helpRequests.get(args.where.id);
          assert.ok(existing);
          const updated = {
            ...existing,
            ...(args.data.verificationStatus !== undefined
              ? { verificationStatus: args.data.verificationStatus }
              : {}),
            ...(args.data.assistanceStatus !== undefined
              ? { assistanceStatus: args.data.assistanceStatus }
              : {}),
            updatedAt: store.nextDate(),
          };
          store.helpRequests.set(updated.id, updated);
          return updated;
        },
      },
      requestStatusHistory: {
        async create(args: {
          data: {
            requestId: string;
            track: StatusHistoryTrack;
            previousStatus: string;
            newStatus: string;
            changedById: string | null;
            reason: string;
            isInternal: boolean;
          };
        }) {
          const entry = {
            id: crypto.randomUUID(),
            ...args.data,
            createdAt: store.nextDate(),
          };
          store.histories.push(entry);
          return entry;
        },
        async findMany(args: { where: { requestId: string } }) {
          return store.histories
            .filter((h) => h.requestId === args.where.requestId)
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        },
      },
      requestAssignment: {
        async create(args: {
          data: {
            requestId: string;
            organisationId: string | null;
            responderId: string | null;
            assignmentStatus: AssignmentStatus;
            assignedById: string | null;
            notes: string | null;
          };
        }) {
          const now = store.nextDate();
          const created = {
            id: crypto.randomUUID(),
            ...args.data,
            assignedAt: now,
            updatedAt: now,
          };
          store.assignments.push(created);
          return created;
        },
        async update(args: {
          where: { id: string };
          data: Partial<{ assignmentStatus: AssignmentStatus; assignedById: string | null; notes: string | null }>;
        }) {
          const idx = store.assignments.findIndex((a) => a.id === args.where.id);
          assert.notEqual(idx, -1);
          const updated = {
            ...store.assignments[idx],
            ...(args.data.assignmentStatus !== undefined
              ? { assignmentStatus: args.data.assignmentStatus }
              : {}),
            ...(args.data.assignedById !== undefined ? { assignedById: args.data.assignedById } : {}),
            ...(args.data.notes !== undefined ? { notes: args.data.notes } : {}),
            updatedAt: store.nextDate(),
          };
          store.assignments[idx] = updated;
          return updated;
        },
        async updateMany() {
          return { count: 0 };
        },
      },
      verificationRecord: {
        async create(args: {
          data: {
            requestId: string;
            organisationId: string | null;
            verifierId: string | null;
            outcome: VerificationOutcome;
            notes: string;
          };
        }) {
          const created = {
            id: crypto.randomUUID(),
            ...args.data,
            createdAt: store.nextDate(),
          };
          store.verifications.push(created);
          return created;
        },
      },
      auditLog: {
        async create(args: { data: Record<string, unknown> }) {
          const created = { id: crypto.randomUUID(), ...args.data, createdAt: store.nextDate() };
          store.auditLogs.push(created);
          return created;
        },
      },
      async $transaction<T>(fn: (tx: PrismaClient) => Promise<T>): Promise<T> {
        return fn(client as unknown as PrismaClient);
      },
    };

    return client as unknown as PrismaClient;
  }
}

test('resolveSupabasePublicConfig validates public config without exposing secrets', () => {
  const missing = resolveSupabasePublicConfig('', '');
  assert.equal(missing.configured, false);
  assert.deepEqual(missing.missingFields, ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY']);
  assert.ok(missing.configError?.includes('VITE_SUPABASE_URL'));

  const invalidUrl = resolveSupabasePublicConfig('not-a-url', 'anon-key-value');
  assert.equal(invalidUrl.configured, false);
  assert.ok(invalidUrl.configError?.includes('valid HTTP or HTTPS'));

  const valid = resolveSupabasePublicConfig('https://project.supabase.co', 'public-anon-key');
  assert.equal(valid.configured, true);
  assert.equal(valid.url, 'https://project.supabase.co');
  assert.equal(valid.anonKeyPresent, true);
  assert.equal(valid.configError, null);
});

test('SupabaseAuthAdapter triggers Google OAuth, restores sessions, handles expired refresh failure, and signs out', async () => {
  let signInArgs: unknown = null;
  let signedOutCalls = 0;
  let currentSession: Session | null = buildFakeSession();
  let refreshError: Error | null = null;

  const mockClient = {
    auth: {
      async getSession() {
        return { data: { session: currentSession }, error: null };
      },
      async refreshSession() {
        if (refreshError) {
          return { data: { session: null }, error: refreshError };
        }
        const renewed = buildFakeSession();
        return { data: { session: renewed }, error: null };
      },
      onAuthStateChange() {
        return {
          data: {
            subscription: {
              unsubscribe() {
                // noop
              },
            },
          },
        };
      },
      async signInWithOAuth(args: unknown) {
        signInArgs = args;
        return { data: { provider: 'google', url: 'https://accounts.google.com/o/oauth2' }, error: null };
      },
      async signOut() {
        signedOutCalls += 1;
        currentSession = null;
        return { error: null };
      },
    },
  } as unknown as SupabaseClient;

  const adapter = createSupabaseAuthAdapter(
    () => mockClient,
    () => resolveSupabasePublicConfig('https://project.supabase.co', 'public-anon-key'),
  );

  // Active session restoration + user mapping
  const restored = await adapter.getSession();
  assert.equal(restored.errorMessage, null);
  assert.equal(restored.session?.access_token, 'supabase-jwt-token-sample');
  const user = mapSupabaseSessionToUser(restored.session);
  assert.equal(user?.email, 'resident@example.org');
  assert.equal(user?.fullName, 'Elena Vance');
  assert.equal(user?.provider, 'google');
  assert.equal(isSessionExpired(restored.session), false);

  // Google OAuth redirect trigger
  const oauthRes = await adapter.signInWithGoogle('https://wintershield.app/');
  assert.equal(oauthRes.errorMessage, null);
  assert.deepEqual(signInArgs, {
    provider: 'google',
    options: { redirectTo: 'https://wintershield.app/' },
  });

  // Expired session where refresh fails triggers local sign-out and clean expiry message
  currentSession = buildFakeSession({ expires_at: Math.floor(Date.now() / 1000) - 60 });
  refreshError = new Error('Refresh token expired');
  const expiredRes = await adapter.getSession();
  assert.equal(expiredRes.session, null);
  assert.ok(expiredRes.errorMessage?.includes('expired'));
  assert.equal(signedOutCalls, 1);

  // Manual sign out
  const signOutRes = await adapter.signOut();
  assert.equal(signOutRes.errorMessage, null);
  assert.equal(signedOutCalls, 2);
});

test('evaluateServerAccessFromListResult enforces server-authoritative gating and strict role isolation', () => {
  const unprovisioned = evaluateServerAccessFromListResult({
    ok: false,
    httpStatus: 401,
    code: 'IDENTITY_NOT_FOUND',
    message: 'Profile missing',
    requestId: null,
  });
  assert.equal(unprovisioned.status, 'identity_not_found');
  assert.equal(unprovisioned.canAccessOperationalDashboards, false);
  assert.equal(unprovisioned.canAccessOrganisationDashboard, false);
  assert.equal(unprovisioned.canAccessVolunteerDashboard, false);

  const pendingAccount = evaluateServerAccessFromListResult({
    ok: false,
    httpStatus: 403,
    code: 'ACCOUNT_INACTIVE',
    message: 'Pending activation',
    requestId: null,
  });
  assert.equal(pendingAccount.status, 'account_inactive');
  assert.equal(pendingAccount.canAccessOperationalDashboards, false);

  const unapprovedOrg = evaluateServerAccessFromListResult({
    ok: false,
    httpStatus: 403,
    code: 'ORGANISATION_NOT_APPROVED',
    message: 'Unapproved org',
    requestId: null,
  });
  assert.equal(unapprovedOrg.status, 'organisation_not_approved');
  assert.equal(unapprovedOrg.canAccessOrganisationDashboard, false);

  // Resident-projected payload must NOT unlock Organisation or Volunteer dashboards
  const residentRequest: HelpRequestView = {
    id: crypto.randomUUID(),
    residentId: crypto.randomUUID(),
    category: 'HEATING_SHELTER',
    description: 'Heating outage in winter apartment block.',
    approximateLocation: 'North Ward',
    contactInfo: null,
    priority: 'HIGH',
    verificationStatus: 'SUBMITTED',
    assistanceStatus: 'NOT_ASSIGNED',
    createdAt: '2026-12-10T12:00:00.000Z',
    updatedAt: '2026-12-10T12:00:00.000Z',
    dispatchNotice: 'Notice',
    assignments: [],
  };

  const residentAccess = evaluateServerAccessFromListResult({
    ok: true,
    httpStatus: 200,
    data: [residentRequest],
    requestId: null,
  });
  assert.equal(residentAccess.capability, 'resident_projection');
  assert.equal(residentAccess.canSubmitHelpRequest, true);
  assert.equal(residentAccess.canAccessOrganisationDashboard, false);
  assert.equal(residentAccess.canAccessVolunteerDashboard, false);
  assert.equal(selectResidentVisibleRequests([residentRequest], residentAccess).length, 1);
  assert.equal(selectOrganisationVisibleRequests([residentRequest], residentAccess).length, 0);
  assert.equal(selectVolunteerVisibleRequests([residentRequest], residentAccess).length, 0);

  // Empty 200 [] keeps elevated staff dashboards locked (no GET /api/v1/me exists)
  const emptyAccess = evaluateServerAccessFromListResult({
    ok: true,
    httpStatus: 200,
    data: [],
    requestId: null,
  });
  assert.equal(emptyAccess.capability, 'unverified_empty');
  assert.equal(emptyAccess.canAccessOrganisationDashboard, false);
  assert.equal(emptyAccess.canAccessVolunteerDashboard, false);
});

test('helpRequestsApi integrates with the untouched Express backend across Resident, Organisation, and Volunteer workflows', async () => {
  const store = new InMemoryFrontendTestStore();
  const approvedOrgId = crypto.randomUUID();
  const unapprovedOrgId = crypto.randomUUID();
  const residentId = crypto.randomUUID();
  const pendingUserId = crypto.randomUUID();
  const orgAdminId = crypto.randomUUID();
  const unapprovedOrgAdminId = crypto.randomUUID();
  const responderId = crypto.randomUUID();
  const platformAdminId = crypto.randomUUID();

  store.organisations.set(approvedOrgId, {
    id: approvedOrgId,
    name: 'North Warmth Coalition',
    approvalStatus: 'APPROVED',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  store.organisations.set(unapprovedOrgId, {
    id: unapprovedOrgId,
    name: 'Pending Mutual Aid Group',
    approvalStatus: 'PENDING',
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  store.profiles.set(residentId, {
    id: residentId,
    authSubject: 'sub-resident',
    displayName: 'Resident One',
    role: 'RESIDENT',
    accountStatus: 'ACTIVE',
    organisationId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  store.profiles.set(pendingUserId, {
    id: pendingUserId,
    authSubject: 'sub-pending',
    displayName: 'Pending Account',
    role: 'RESIDENT',
    accountStatus: 'PENDING',
    organisationId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  store.profiles.set(orgAdminId, {
    id: orgAdminId,
    authSubject: 'sub-org-admin',
    displayName: 'Org Coordinator',
    role: 'ORG_ADMIN',
    accountStatus: 'ACTIVE',
    organisationId: approvedOrgId,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  store.profiles.set(unapprovedOrgAdminId, {
    id: unapprovedOrgAdminId,
    authSubject: 'sub-unapproved-org',
    displayName: 'Pending Org Admin',
    role: 'ORG_ADMIN',
    accountStatus: 'ACTIVE',
    organisationId: unapprovedOrgId,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  store.profiles.set(responderId, {
    id: responderId,
    authSubject: 'sub-responder',
    displayName: 'Volunteer Responder',
    role: 'RESPONDER',
    accountStatus: 'ACTIVE',
    organisationId: approvedOrgId,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  store.profiles.set(platformAdminId, {
    id: platformAdminId,
    authSubject: 'sub-platform-admin',
    displayName: 'Platform Admin',
    role: 'PLATFORM_ADMIN',
    accountStatus: 'ACTIVE',
    organisationId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const tokenToSubject = new Map<string, string>([
    ['token-resident', 'sub-resident'],
    ['token-pending', 'sub-pending'],
    ['token-unprovisioned', 'sub-unknown'],
    ['token-org-admin', 'sub-org-admin'],
    ['token-unapproved-org', 'sub-unapproved-org'],
    ['token-responder', 'sub-responder'],
    ['token-platform-admin', 'sub-platform-admin'],
  ]);

  const tokenVerifier: TokenVerifier = {
    async verifyAccessToken(token: string) {
      const sub = tokenToSubject.get(token);
      if (!sub) {
        return null;
      }
      return { subject: sub };
    },
  };

  const prisma = store.createPrismaClientDouble();
  const database: DatabaseService = {
    isConfigured: () => true,
    getClient: () => prisma,
    async checkReadiness() {
      return {
        configured: true,
        reachable: true,
        state: 'connected',
        message: 'Connected',
      };
    },
    async disconnect() {},
  };

  const env = parseEnv({
    NODE_ENV: 'test',
    PORT: '3000',
    SUPABASE_URL: 'https://project.supabase.co',
  });
  const app = createApp({ env, database, tokenVerifier });
  attachApiErrorHandler(app);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const apiFetch: FetchImpl = (input, init) => {
    const target = typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : input;
    return fetch(target, init);
  };

  try {
    // 1. Missing profile returns 401 IDENTITY_NOT_FOUND -> UI stays locked
    const missingProfileRes = await listHelpRequests('token-unprovisioned', undefined, {
      fetchImpl: apiFetch,
    });
    assert.equal(missingProfileRes.ok, false);
    if (!missingProfileRes.ok) {
      assert.equal(missingProfileRes.code, 'IDENTITY_NOT_FOUND');
    }
    assert.equal(evaluateServerAccessFromListResult(missingProfileRes).status, 'identity_not_found');

    // 2. Pending profile returns 403 ACCOUNT_INACTIVE -> UI stays locked
    const pendingRes = await listHelpRequests('token-pending', undefined, {
      fetchImpl: apiFetch,
    });
    assert.equal(pendingRes.ok, false);
    if (!pendingRes.ok) {
      assert.equal(pendingRes.code, 'ACCOUNT_INACTIVE');
    }
    assert.equal(evaluateServerAccessFromListResult(pendingRes).status, 'account_inactive');

    // 3. Unapproved organisation receives 403 ORGANISATION_NOT_APPROVED
    const unapprovedOrgRes = await listHelpRequests('token-unapproved-org', undefined, {
      fetchImpl: apiFetch,
    });
    assert.equal(unapprovedOrgRes.ok, false);
    if (!unapprovedOrgRes.ok) {
      assert.equal(unapprovedOrgRes.code, 'ORGANISATION_NOT_APPROVED');
    }
    assert.equal(
      evaluateServerAccessFromListResult(unapprovedOrgRes).status,
      'organisation_not_approved',
    );

    // 4. Resident creates request, fetches details + history, and cannot escalate to verify
    const created = await createHelpRequest(
      'token-resident',
      {
        category: 'HEATING_SHELTER',
        priority: 'HIGH',
        description: 'Boiler failed during freeze; need emergency blankets and shelter routing.',
        approximateLocation: 'North Ward near Oak Ave',
        contactInfo: '555-0144',
      },
      { fetchImpl: apiFetch },
    );
    assert.equal(created.ok, true);
    if (!created.ok) {
      return;
    }

    const residentList = await listHelpRequests('token-resident', undefined, {
      fetchImpl: apiFetch,
    });
    assert.equal(residentList.ok, true);
    const residentEval = evaluateServerAccessFromListResult(residentList);
    assert.equal(residentEval.capability, 'resident_projection');
    assert.equal(residentEval.canAccessOrganisationDashboard, false);

    const residentVerifyAttempt = await verifyHelpRequest(
      'token-resident',
      created.data.id,
      { outcome: 'CONFIRMED', notes: 'Attempting privilege escalation' },
      { fetchImpl: apiFetch },
    );
    assert.equal(residentVerifyAttempt.ok, false);
    if (!residentVerifyAttempt.ok) {
      assert.equal(residentVerifyAttempt.httpStatus, 403);
    }

    // 5. Platform admin routes request to approved organisation
    const orgRoute = await assignHelpRequest(
      'token-platform-admin',
      created.data.id,
      { organisationId: approvedOrgId, notes: 'Route to approved warmth coalition' },
      { fetchImpl: apiFetch },
    );
    assert.equal(orgRoute.ok, true);

    // 6. Approved Org Admin sees request with verificationRecords -> Organisation Portal unlocks
    const orgList = await listHelpRequests('token-org-admin', undefined, {
      fetchImpl: apiFetch,
    });
    assert.equal(orgList.ok, true);
    const orgEval = evaluateServerAccessFromListResult(orgList);
    assert.equal(orgEval.canAccessOrganisationDashboard, true);
    assert.equal(orgEval.canSubmitHelpRequest, false);

    const verified = await verifyHelpRequest(
      'token-org-admin',
      created.data.id,
      { outcome: 'CONFIRMED', notes: 'Spoke with household and confirmed heating outage.' },
      { fetchImpl: apiFetch },
    );
    assert.equal(verified.ok, true);

    const assignedResponder = await assignHelpRequest(
      'token-org-admin',
      created.data.id,
      { responderId, notes: 'Deliver thermal blankets and portable heater.' },
      { fetchImpl: apiFetch },
    );
    assert.equal(assignedResponder.ok, true);

    // 7. Responder sees assigned request, accepts, marks in progress, and completes it
    const responderList = await listHelpRequests('token-responder', undefined, {
      fetchImpl: apiFetch,
    });
    assert.equal(responderList.ok, true);
    const responderEval = evaluateServerAccessFromListResult(responderList);
    assert.equal(responderEval.capability, 'responder_projection');
    assert.equal(responderEval.canAccessVolunteerDashboard, true);
    assert.equal(responderEval.canAccessOrganisationDashboard, false);

    const acceptRes = await updateAssistanceProgress(
      'token-responder',
      created.data.id,
      {
        assistanceStatus: 'ASSIGNED',
        assignmentStatus: 'ACCEPTED',
        reason: 'Responder accepted dispatch',
      },
      { fetchImpl: apiFetch },
    );
    assert.equal(acceptRes.ok, true);

    const inProgressRes = await updateAssistanceProgress(
      'token-responder',
      created.data.id,
      {
        assistanceStatus: 'IN_PROGRESS',
        assignmentStatus: 'IN_PROGRESS',
        reason: 'En route with thermal supplies',
      },
      { fetchImpl: apiFetch },
    );
    assert.equal(inProgressRes.ok, true);

    const completedRes = await updateAssistanceProgress(
      'token-responder',
      created.data.id,
      {
        assistanceStatus: 'RESOLVED',
        assignmentStatus: 'COMPLETED',
        reason: 'Heater and blankets delivered safely',
      },
      { fetchImpl: apiFetch },
    );
    assert.equal(completedRes.ok, true);
    if (completedRes.ok) {
      assert.equal(completedRes.data.assistanceStatus, 'RESOLVED');
    }

    // 8. Resident can inspect updated status and public timeline
    const finalDetail = await getHelpRequestById('token-resident', created.data.id, {
      fetchImpl: apiFetch,
    });
    assert.equal(finalDetail.ok, true);
    if (finalDetail.ok) {
      assert.equal(finalDetail.data.verificationStatus, 'CONFIRMED');
      assert.equal(finalDetail.data.assistanceStatus, 'RESOLVED');
    }

    const finalHistory = await getHelpRequestHistory('token-resident', created.data.id, {
      fetchImpl: apiFetch,
    });
    assert.equal(finalHistory.ok, true);
    if (finalHistory.ok) {
      assert.ok(finalHistory.data.length >= 3);
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

function createInMemoryCookieStore(https = true): CookieStoreAdapter & {
  cookies: Map<string, string>;
  rawWrites: string[];
} {
  const cookies = new Map<string, string>();
  const rawWrites: string[] = [];

  return {
    cookies,
    rawWrites,
    getAll() {
      return Array.from(cookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    },
    setCookie(serialized: string) {
      rawWrites.push(serialized);
      const [firstPart, ...attrs] = serialized.split(';').map((p) => p.trim());
      const eqIdx = firstPart.indexOf('=');
      if (eqIdx === -1) {
        return;
      }
      const name = firstPart.slice(0, eqIdx);
      const val = firstPart.slice(eqIdx + 1);
      if (attrs.some((a) => a.toLowerCase() === 'max-age=0')) {
        cookies.delete(name);
      } else {
        cookies.set(name, val);
      }
    },
    isHttps() {
      return https;
    },
  };
}

test('cookieConsent remembers person profile & role only when accepted, deletes on reject, and honors granular manage preferences', () => {
  const store = createInMemoryCookieStore(true);

  // 1. Before consent, no personal cookie is written or read
  assert.equal(readCookieConsent(store), null);
  assert.equal(readRememberedProfile(store), null);
  const deniedWrite = writeRememberedProfile(
    {
      role: 'volunteer',
      displayName: 'Alex Mercer',
      approximateArea: 'North Ward',
      contactHint: '555-0199',
    },
    null,
    store,
  );
  assert.equal(deniedWrite, null);
  assert.equal(store.cookies.has(PROFILE_COOKIE_NAME), false);

  // 2. User accepts all cookies -> consent & profile cookies are saved with Secure + SameSite=Lax
  const accepted = writeCookieConsent(
    {
      rememberProfile: true,
      rememberRoleSelection: true,
      rememberWorkspaceFilters: true,
    },
    store,
  );
  assert.equal(accepted.essential, true);
  assert.equal(accepted.rememberProfile, true);
  assert.equal(store.cookies.has(CONSENT_COOKIE_NAME), true);

  const saved = writeRememberedProfile(
    {
      role: 'organisation',
      displayName: '  Warmth Coalition  ',
      approximateArea: 'Central District',
      contactHint: 'After 18:00 via coordinator desk',
    },
    accepted,
    store,
  );
  assert.equal(saved?.role, 'organisation');
  assert.equal(saved?.displayName, 'Warmth Coalition');
  assert.equal(store.cookies.has(PROFILE_COOKIE_NAME), true);

  const restored = readRememberedProfile(store);
  assert.equal(restored?.role, 'organisation');
  assert.equal(restored?.displayName, 'Warmth Coalition');
  assert.equal(restored?.approximateArea, 'Central District');
  assert.equal(restored?.contactHint, 'After 18:00 via coordinator desk');

  const rawCookieString = store.rawWrites.at(-1) ?? '';
  assert.ok(rawCookieString.includes('SameSite=Lax'));
  assert.ok(rawCookieString.includes('Secure'));
  assert.equal(rawCookieString.includes('accessToken'), false);

  // 3. User opens Manage and disables rememberProfile while keeping rememberRoleSelection
  const roleOnlyConsent = writeCookieConsent(
    {
      rememberProfile: false,
      rememberRoleSelection: true,
      rememberWorkspaceFilters: false,
    },
    store,
  );
  assert.equal(roleOnlyConsent.rememberProfile, false);
  const roleOnlyProfile = readRememberedProfile(store);
  assert.equal(roleOnlyProfile?.role, 'organisation');
  assert.equal(roleOnlyProfile?.displayName, '');
  assert.equal(roleOnlyProfile?.approximateArea, '');
  assert.equal(roleOnlyProfile?.contactHint, '');

  // 4. User clicks Reject Optional -> profile cookie is immediately cleared (Max-Age=0)
  const rejected = writeCookieConsent(
    {
      rememberProfile: false,
      rememberRoleSelection: false,
      rememberWorkspaceFilters: false,
    },
    store,
  );
  assert.equal(rejected.rememberRoleSelection, false);
  assert.equal(store.cookies.has(PROFILE_COOKIE_NAME), false);
  assert.equal(readRememberedProfile(store), null);

  // 5. Explicit forget & full reset clear cookies cleanly
  clearRememberedProfileCookie(store);
  resetAllCookieConsent(store);
  assert.equal(store.cookies.has(CONSENT_COOKIE_NAME), false);
  assert.equal(store.cookies.has(PROFILE_COOKIE_NAME), false);
});
