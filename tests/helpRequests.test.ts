import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { attachApiErrorHandler, createApp } from '../server/app.ts';
import { parseEnv } from '../server/config/env.ts';
import type { TokenVerifier } from '../server/middleware/authenticate.ts';
import type { DatabaseService } from '../server/services/database.ts';
import type {
  AccountStatus,
  AssistanceStatus,
  AssignmentStatus,
  HelpRequestCategory,
  HelpRequestPriority,
  OrganisationApprovalStatus,
  ProfileRole,
  StatusHistoryTrack,
  VerificationOutcome,
  VerificationStatus,
} from '../shared/schemas.ts';

interface InMemoryProfile {
  id: string;
  authSubject: string | null;
  displayName: string;
  role: ProfileRole;
  accountStatus: AccountStatus;
  organisationId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface InMemoryOrganisation {
  id: string;
  name: string;
  approvalStatus: OrganisationApprovalStatus;
  createdAt: Date;
  updatedAt: Date;
}

interface InMemoryHelpRequest {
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

interface InMemoryHistory {
  id: string;
  requestId: string;
  track: StatusHistoryTrack;
  previousStatus: string;
  newStatus: string;
  changedById: string | null;
  reason: string;
  isInternal: boolean;
  createdAt: Date;
}

interface InMemoryAssignment {
  id: string;
  requestId: string;
  organisationId: string | null;
  responderId: string | null;
  assignmentStatus: AssignmentStatus;
  assignedById: string | null;
  notes: string | null;
  assignedAt: Date;
  updatedAt: Date;
}

interface InMemoryVerification {
  id: string;
  requestId: string;
  organisationId: string | null;
  verifierId: string | null;
  outcome: VerificationOutcome;
  notes: string;
  createdAt: Date;
}

interface InMemoryAuditLog {
  id: string;
  actorId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  reason?: string | null;
  metadata?: unknown;
  createdAt: Date;
}

class InMemoryWinterShieldStore {
  public profiles = new Map<string, InMemoryProfile>();
  public organisations = new Map<string, InMemoryOrganisation>();
  public helpRequests = new Map<string, InMemoryHelpRequest>();
  public histories: InMemoryHistory[] = [];
  public assignments: InMemoryAssignment[] = [];
  public verifications: InMemoryVerification[] = [];
  public auditLogs: InMemoryAuditLog[] = [];
  public injectErrorOnNextCreate: Error | null = null;

  private tick = 0;

  private nextDate(): Date {
    this.tick += 1;
    return new Date(Date.UTC(2026, 11, 6, 20, 0, this.tick));
  }

  public createPrismaClientDouble(): PrismaClient {
    const store = this;

    const hydrateRequest = (
      req: InMemoryHelpRequest,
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

    const matchesAssignmentSome = (
      requestId: string,
      some: Record<string, unknown>,
    ): boolean => {
      return store.assignments.some((a) => {
        if (a.requestId !== requestId) {
          return false;
        }
        if (
          typeof some.organisationId === 'string' &&
          a.organisationId !== some.organisationId
        ) {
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
        async count(args: {
          where: {
            role?: ProfileRole;
            accountStatus?: AccountStatus;
            id?: { not?: string };
          };
        }) {
          return Array.from(store.profiles.values()).filter((p) => {
            if (args.where.role !== undefined && p.role !== args.where.role) {
              return false;
            }
            if (
              args.where.accountStatus !== undefined &&
              p.accountStatus !== args.where.accountStatus
            ) {
              return false;
            }
            if (args.where.id?.not !== undefined && p.id === args.where.id.not) {
              return false;
            }
            return true;
          }).length;
        },
        async update(args: {
          where: { id: string };
          data: Partial<Pick<InMemoryProfile, 'role' | 'organisationId' | 'accountStatus'>>;
        }) {
          const existing = store.profiles.get(args.where.id);
          if (!existing) {
            throw Object.assign(new Error('Record not found'), {
              name: 'PrismaClientKnownRequestError',
              code: 'P2025',
            });
          }
          const updated: InMemoryProfile = {
            ...existing,
            ...(args.data.role !== undefined ? { role: args.data.role } : {}),
            ...(args.data.organisationId !== undefined
              ? { organisationId: args.data.organisationId }
              : {}),
            ...(args.data.accountStatus !== undefined
              ? { accountStatus: args.data.accountStatus }
              : {}),
            updatedAt: store.nextDate(),
          };
          store.profiles.set(updated.id, updated);
          return updated;
        },
      },

      organisation: {
        async findUnique(args: { where: { id: string } }) {
          return store.organisations.get(args.where.id) ?? null;
        },
        async findMany(args?: {
          select?: { id?: boolean; name?: boolean; approvalStatus?: boolean };
          orderBy?: { name?: 'asc' | 'desc' };
        }) {
          const rows = Array.from(store.organisations.values());
          if (args?.orderBy?.name === 'asc') {
            rows.sort((a, b) => a.name.localeCompare(b.name));
          } else if (args?.orderBy?.name === 'desc') {
            rows.sort((a, b) => b.name.localeCompare(a.name));
          }
          if (!args?.select) {
            return rows;
          }
          return rows.map((org) => ({
            ...(args.select?.id ? { id: org.id } : {}),
            ...(args.select?.name ? { name: org.name } : {}),
            ...(args.select?.approvalStatus ? { approvalStatus: org.approvalStatus } : {}),
          }));
        },
        async update(args: {
          where: { id: string };
          data: { approvalStatus: OrganisationApprovalStatus };
        }) {
          const existing = store.organisations.get(args.where.id);
          if (!existing) {
            throw Object.assign(new Error('Organisation not found'), {
              name: 'PrismaClientKnownRequestError',
              code: 'P2025',
            });
          }
          const updated: InMemoryOrganisation = {
            ...existing,
            approvalStatus: args.data.approvalStatus,
            updatedAt: store.nextDate(),
          };
          store.organisations.set(updated.id, updated);
          return updated;
        },
      },

      emergencyHelpRequest: {
        async create(args: {
          data: Omit<InMemoryHelpRequest, 'id' | 'createdAt' | 'updatedAt'>;
          include?: { assignments?: unknown; verificationRecords?: unknown };
        }) {
          if (store.injectErrorOnNextCreate) {
            const err = store.injectErrorOnNextCreate;
            store.injectErrorOnNextCreate = null;
            throw err;
          }
          const now = store.nextDate();
          const created: InMemoryHelpRequest = {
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
          if (!found) {
            return null;
          }
          return hydrateRequest(found, args.include);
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
              typeof where.verificationStatus === 'string' &&
              req.verificationStatus !== where.verificationStatus
            ) {
              return false;
            }
            if (
              typeof where.assistanceStatus === 'string' &&
              req.assistanceStatus !== where.assistanceStatus
            ) {
              return false;
            }
            if (typeof where.priority === 'string' && req.priority !== where.priority) {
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
          const skip = args.skip ?? 0;
          const take = args.take ?? 25;
          rows = rows.slice(skip, skip + take);
          return rows.map((req) => hydrateRequest(req, args.include));
        },
        async update(args: {
          where: { id: string };
          data: Partial<Pick<InMemoryHelpRequest, 'verificationStatus' | 'assistanceStatus'>>;
        }) {
          const existing = store.helpRequests.get(args.where.id);
          if (!existing) {
            throw Object.assign(new Error('Help request not found'), {
              name: 'PrismaClientKnownRequestError',
              code: 'P2025',
            });
          }
          const updated: InMemoryHelpRequest = {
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
        async create(args: { data: Omit<InMemoryHistory, 'id' | 'createdAt'> }) {
          const entry: InMemoryHistory = {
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
          data: Omit<InMemoryAssignment, 'id' | 'assignedAt' | 'updatedAt'>;
        }) {
          const now = store.nextDate();
          const created: InMemoryAssignment = {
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
          data: Partial<Pick<InMemoryAssignment, 'assignmentStatus' | 'assignedById' | 'notes'>>;
        }) {
          const idx = store.assignments.findIndex((a) => a.id === args.where.id);
          if (idx === -1) {
            throw Object.assign(new Error('Assignment not found'), {
              name: 'PrismaClientKnownRequestError',
              code: 'P2025',
            });
          }
          const updated: InMemoryAssignment = {
            ...store.assignments[idx],
            ...(args.data.assignmentStatus !== undefined
              ? { assignmentStatus: args.data.assignmentStatus }
              : {}),
            ...(args.data.assignedById !== undefined
              ? { assignedById: args.data.assignedById }
              : {}),
            ...(args.data.notes !== undefined ? { notes: args.data.notes } : {}),
            updatedAt: store.nextDate(),
          };
          store.assignments[idx] = updated;
          return updated;
        },
        async updateMany(args: {
          where: {
            requestId?: string;
            assignmentStatus?: { notIn?: AssignmentStatus[]; in?: AssignmentStatus[] };
          };
          data: { assignmentStatus?: AssignmentStatus };
        }) {
          let count = 0;
          for (let i = 0; i < store.assignments.length; i += 1) {
            const a = store.assignments[i];
            if (args.where.requestId !== undefined && a.requestId !== args.where.requestId) {
              continue;
            }
            if (
              args.where.assignmentStatus?.notIn &&
              args.where.assignmentStatus.notIn.includes(a.assignmentStatus)
            ) {
              continue;
            }
            if (
              args.where.assignmentStatus?.in &&
              !args.where.assignmentStatus.in.includes(a.assignmentStatus)
            ) {
              continue;
            }
            store.assignments[i] = {
              ...a,
              ...(args.data.assignmentStatus !== undefined
                ? { assignmentStatus: args.data.assignmentStatus }
                : {}),
              updatedAt: store.nextDate(),
            };
            count += 1;
          }
          return { count };
        },
      },

      verificationRecord: {
        async create(args: { data: Omit<InMemoryVerification, 'id' | 'createdAt'> }) {
          const created: InMemoryVerification = {
            id: crypto.randomUUID(),
            ...args.data,
            createdAt: store.nextDate(),
          };
          store.verifications.push(created);
          return created;
        },
      },

      auditLog: {
        async create(args: { data: Omit<InMemoryAuditLog, 'id' | 'createdAt'> }) {
          const created: InMemoryAuditLog = {
            id: crypto.randomUUID(),
            ...args.data,
            createdAt: store.nextDate(),
          };
          store.auditLogs.push(created);
          return created;
        },
      },

      async $transaction<T>(fn: (tx: PrismaClient) => Promise<T>, _options?: unknown): Promise<T> {
        return fn(client as unknown as PrismaClient);
      },
    };

    return client as unknown as PrismaClient;
  }
}

interface TestActors {
  residentA: InMemoryProfile;
  residentB: InMemoryProfile;
  approvedOrg: InMemoryOrganisation;
  unapprovedOrg: InMemoryOrganisation;
  unrelatedOrg: InMemoryOrganisation;
  approvedOrgAdmin: InMemoryProfile;
  unapprovedOrgAdmin: InMemoryProfile;
  unrelatedOrgAdmin: InMemoryProfile;
  assignedResponder: InMemoryProfile;
  unrelatedResponder: InMemoryProfile;
  platformAdmin: InMemoryProfile;
}

function seedFixture(store: InMemoryWinterShieldStore): {
  actors: TestActors;
  tokens: Map<string, string>;
  tokenVerifier: TokenVerifier;
} {
  const now = new Date();
  const approvedOrg: InMemoryOrganisation = {
    id: crypto.randomUUID(),
    name: 'Hackstead Winter Relief',
    approvalStatus: 'APPROVED',
    createdAt: now,
    updatedAt: now,
  };
  const unapprovedOrg: InMemoryOrganisation = {
    id: crypto.randomUUID(),
    name: 'Pending Mutual Aid Group',
    approvalStatus: 'PENDING',
    createdAt: now,
    updatedAt: now,
  };
  const unrelatedOrg: InMemoryOrganisation = {
    id: crypto.randomUUID(),
    name: 'Northbridge Logistics',
    approvalStatus: 'APPROVED',
    createdAt: now,
    updatedAt: now,
  };

  store.organisations.set(approvedOrg.id, approvedOrg);
  store.organisations.set(unapprovedOrg.id, unapprovedOrg);
  store.organisations.set(unrelatedOrg.id, unrelatedOrg);

  const makeProfile = (
    displayName: string,
    role: ProfileRole,
    organisationId: string | null = null,
    accountStatus: AccountStatus = 'ACTIVE',
  ): InMemoryProfile => {
    const profile: InMemoryProfile = {
      id: crypto.randomUUID(),
      authSubject: null,
      displayName,
      role,
      accountStatus,
      organisationId,
      createdAt: now,
      updatedAt: now,
    };
    store.profiles.set(profile.id, profile);
    return profile;
  };

  const actors: TestActors = {
    residentA: makeProfile('Resident Alice', 'RESIDENT'),
    residentB: makeProfile('Resident Bob', 'RESIDENT'),
    approvedOrg,
    unapprovedOrg,
    unrelatedOrg,
    approvedOrgAdmin: makeProfile('Org Admin Approved', 'ORG_ADMIN', approvedOrg.id),
    unapprovedOrgAdmin: makeProfile('Org Admin Pending', 'ORG_ADMIN', unapprovedOrg.id),
    unrelatedOrgAdmin: makeProfile('Org Admin Unrelated', 'ORG_ADMIN', unrelatedOrg.id),
    assignedResponder: makeProfile('Responder Sam', 'RESPONDER', approvedOrg.id),
    unrelatedResponder: makeProfile('Responder Unrelated', 'RESPONDER', unrelatedOrg.id),
    platformAdmin: makeProfile('Platform Admin', 'PLATFORM_ADMIN'),
  };

  const tokens = new Map<string, string>([
    ['tok-resident-a', actors.residentA.id],
    ['tok-resident-b', actors.residentB.id],
    ['tok-org-approved', actors.approvedOrgAdmin.id],
    ['tok-org-pending', actors.unapprovedOrgAdmin.id],
    ['tok-org-unrelated', actors.unrelatedOrgAdmin.id],
    ['tok-responder', actors.assignedResponder.id],
    ['tok-responder-unrelated', actors.unrelatedResponder.id],
    ['tok-admin', actors.platformAdmin.id],
  ]);

  const tokenVerifier: TokenVerifier = {
    async verifyAccessToken(token: string) {
      const profileId = tokens.get(token);
      return profileId ? { profileId } : null;
    },
  };

  return { actors, tokens, tokenVerifier };
}

async function withWorkflowServer(
  run: (ctx: {
    baseUrl: string;
    store: InMemoryWinterShieldStore;
    actors: TestActors;
  }) => Promise<void>,
  options?: { omitTokenVerifier?: boolean },
): Promise<void> {
  const store = new InMemoryWinterShieldStore();
  const { actors, tokenVerifier } = seedFixture(store);
  const prismaDouble = store.createPrismaClientDouble();

  const database: DatabaseService = {
    isConfigured: () => true,
    getClient: () => prismaDouble,
    async checkReadiness() {
      return {
        configured: true,
        reachable: true,
        state: 'connected',
        message: 'PostgreSQL connection verified.',
      };
    },
    async disconnect() {
      return;
    },
  };

  const env = parseEnv({ NODE_ENV: 'test', PORT: '3000' });
  const app = createApp({
    env,
    database,
    ...(options?.omitTokenVerifier ? {} : { tokenVerifier }),
  });
  attachApiErrorHandler(app);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    await run({ baseUrl, store, actors });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

async function apiJson(
  url: string,
  init: { method?: string; token?: string; body?: unknown },
): Promise<{ status: number; headers: Headers; json: Record<string, unknown>; text: string }> {
  const res = await fetch(url, {
    method: init.method ?? 'GET',
    headers: {
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    json: JSON.parse(text) as Record<string, unknown>,
    text,
  };
}

test('Unauthenticated requests and missing server tokenVerifier fail closed', async () => {
  await withWorkflowServer(async ({ baseUrl }) => {
    const noToken = await apiJson(`${baseUrl}/api/v1/help-requests`, { method: 'GET' });
    assert.equal(noToken.status, 401);

    const badToken = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'forged-token',
      body: {
        category: 'HEATING_SHELTER',
        description: 'Boiler failed during freezing storm.',
        approximateLocation: 'Oak Lane Sector 4',
      },
    });
    assert.equal(badToken.status, 401);
  });

  await withWorkflowServer(
    async ({ baseUrl }) => {
      const failClosed = await apiJson(`${baseUrl}/api/v1/help-requests`, {
        method: 'GET',
        token: 'tok-resident-a',
      });
      assert.equal(failClosed.status, 503);
      assert.equal((failClosed.json.error as { code: string }).code, 'AUTH_PROVIDER_UNCONFIGURED');
    },
    { omitTokenVerifier: true },
  );
});

test('Resident creates a request and cannot access another resident request', async () => {
  await withWorkflowServer(async ({ baseUrl, store, actors }) => {
    const createRes = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'HEATING_SHELTER',
        description: 'Heating outage in ground-floor flat with elderly occupant.',
        approximateLocation: 'Maple Street North',
        contactInfo: '555-0142',
        priority: 'HIGH',
      },
    });

    assert.equal(createRes.status, 201);
    const created = createRes.json.data as Record<string, unknown>;
    assert.equal(created.residentId, actors.residentA.id);
    assert.equal(created.verificationStatus, 'SUBMITTED');
    assert.equal(created.assistanceStatus, 'NOT_ASSIGNED');
    assert.match(String(created.dispatchNotice), /does not automatically contact or dispatch/i);
    assert.equal(store.histories.length, 1);
    assert.equal(store.auditLogs.length, 1);

    // Reject mass assignment of residentId or verificationStatus via strict Zod validation
    const escalateAttempt = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'POWER_OUTAGE',
        description: 'Attempted status injection.',
        approximateLocation: 'Maple Street North',
        verificationStatus: 'CONFIRMED',
      },
    });
    assert.equal(escalateAttempt.status, 400);

    // Resident B cannot view Resident A's request or history
    const otherRead = await apiJson(`${baseUrl}/api/v1/help-requests/${String(created.id)}`, {
      token: 'tok-resident-b',
    });
    assert.equal(otherRead.status, 403);

    const otherHistory = await apiJson(
      `${baseUrl}/api/v1/help-requests/${String(created.id)}/history`,
      { token: 'tok-resident-b' },
    );
    assert.equal(otherHistory.status, 403);

    const otherList = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      token: 'tok-resident-b',
    });
    assert.equal(otherList.status, 200);
    assert.deepEqual(otherList.json.data, []);
  });
});

test('Unapproved organisations cannot review requests and unrelated organisations cannot access them', async () => {
  await withWorkflowServer(async ({ baseUrl, actors }) => {
    const createRes = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'MEDICAL_ASSISTANCE',
        description: 'Need insulin cooler backup power before midnight.',
        approximateLocation: 'Pine Grove Avenue',
        priority: 'CRITICAL',
      },
    });
    assert.equal(createRes.status, 201);
    const requestId = String((createRes.json.data as { id: string }).id);

    // Platform admin cannot assign an unapproved organisation
    const assignUnapproved = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assignments`,
      {
        method: 'POST',
        token: 'tok-admin',
        body: { organisationId: actors.unapprovedOrg.id },
      },
    );
    assert.equal(assignUnapproved.status, 409);

    // Assign to approved organisation
    const assignApproved = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assignments`,
      {
        method: 'POST',
        token: 'tok-admin',
        body: { organisationId: actors.approvedOrg.id },
      },
    );
    assert.equal(assignApproved.status, 200);

    // Unapproved org admin cannot list or review requests
    const pendingOrgList = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      token: 'tok-org-pending',
    });
    assert.equal(pendingOrgList.status, 403);

    const pendingOrgVerify = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/verification`,
      {
        method: 'POST',
        token: 'tok-org-pending',
        body: {
          outcome: 'CONFIRMED',
          notes: 'Should be blocked.',
        },
      },
    );
    assert.equal(pendingOrgVerify.status, 403);

    // Unrelated approved org cannot view or verify this request
    const unrelatedOrgGet = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}`, {
      token: 'tok-org-unrelated',
    });
    assert.equal(unrelatedOrgGet.status, 403);

    const unrelatedOrgList = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      token: 'tok-org-unrelated',
    });
    assert.equal(unrelatedOrgList.status, 200);
    assert.deepEqual(unrelatedOrgList.json.data, []);
  });
});

test('Responder cannot self-assign privileges or access unrelated incidents', async () => {
  await withWorkflowServer(async ({ baseUrl, actors }) => {
    const createRes = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'FOOD_WATER',
        description: 'Snowed-in household needs bottled water delivery.',
        approximateLocation: 'Birch Road',
      },
    });
    const requestId = String((createRes.json.data as { id: string }).id);

    // Responder cannot assign themselves or others
    const selfAssign = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assignments`,
      {
        method: 'POST',
        token: 'tok-responder',
        body: { responderId: actors.assignedResponder.id },
      },
    );
    assert.equal(selfAssign.status, 403);

    // Responder cannot grant themselves elevated role
    const selfElevate = await apiJson(
      `${baseUrl}/api/v1/admin/profiles/${actors.assignedResponder.id}/role`,
      {
        method: 'PATCH',
        token: 'tok-responder',
        body: { role: 'PLATFORM_ADMIN', reason: 'Self escalation test' },
      },
    );
    assert.equal(selfElevate.status, 403);
    // Responder cannot approve an organisation
    const unauthorizedApproval = await apiJson(
      `${baseUrl}/api/v1/admin/organisations/${actors.unapprovedOrg.id}/approval`,
      {
        method: 'PATCH',
        token: 'tok-responder',
        body: {
          approvalStatus: 'APPROVED',
          reason: 'Non-admin approval attempt',
        },
      },
    );
    assert.equal(unauthorizedApproval.status, 403);
    // Unrelated responder cannot view incident
    const unrelatedRead = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}`, {
      token: 'tok-responder-unrelated',
    });
    assert.equal(unrelatedRead.status, 403);
  });
});

test('Verification and assistance stay separate, invalid transitions fail, history tracks all updates, and private verification notes stay hidden from residents', async () => {
  await withWorkflowServer(async ({ baseUrl, store, actors }) => {
    const createRes = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'POWER_OUTAGE',
        description: 'Line down near community hall; backup lantern needed.',
        approximateLocation: 'Station Road',
      },
    });
    const requestId = String((createRes.json.data as { id: string }).id);

    // Invalid jump: NOT_ASSIGNED -> RESOLVED rejected
    const invalidAssistJump = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assistance`,
      {
        method: 'PATCH',
        token: 'tok-admin',
        body: {
          assistanceStatus: 'RESOLVED',
          reason: 'Invalid direct jump',
        },
      },
    );
    assert.equal(invalidAssistJump.status, 409);

    // Assign to approved org first so org can verify
    const assignOrgRes = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assignments`,
      {
        method: 'POST',
        token: 'tok-admin',
        body: { organisationId: actors.approvedOrg.id },
      },
    );
    assert.equal(assignOrgRes.status, 200);

    // Verify request as CONFIRMED with private internal verification notes
    const privateNote = 'INTERNAL_CALLBACK_CONFIRMED_VULNERABILITY_NOTE';
    const verifyRes = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/verification`,
      {
        method: 'POST',
        token: 'tok-org-approved',
        body: {
          outcome: 'CONFIRMED',
          notes: privateNote,
          reason: 'Verified by local coordinator.',
        },
      },
    );
    assert.equal(verifyRes.status, 200);
    const verifiedData = verifyRes.json.data as Record<string, unknown>;
    assert.equal(verifiedData.verificationStatus, 'CONFIRMED');
    // Assistance status must remain separate (not auto-RESOLVED or auto-IN_PROGRESS)
    assert.equal(verifiedData.assistanceStatus, 'ASSIGNED');
    assert.ok(Array.isArray(verifiedData.verificationRecords));

    // Confirm separation: create a second request and confirm it without assigning -> assistance stays NOT_ASSIGNED
    const req2Res = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'WELLBEING_CHECK',
        description: 'Check on neighbor after blizzard overnight.',
        approximateLocation: 'Elm Crescent',
      },
    });
    const req2Id = String((req2Res.json.data as { id: string }).id);
    const adminVerifyReq2 = await apiJson(
      `${baseUrl}/api/v1/help-requests/${req2Id}/verification`,
      {
        method: 'POST',
        token: 'tok-admin',
        body: {
          outcome: 'CONFIRMED',
          notes: 'Phone check completed internally.',
        },
      },
    );
    assert.equal(adminVerifyReq2.status, 200);
    const req2Data = adminVerifyReq2.json.data as Record<string, unknown>;
    assert.equal(req2Data.verificationStatus, 'CONFIRMED');
    assert.equal(req2Data.assistanceStatus, 'NOT_ASSIGNED');

    // Resident reading their own verified request MUST NOT see private verification notes or assignment notes
    const residentRead = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}`, {
      token: 'tok-resident-a',
    });
    assert.equal(residentRead.status, 200);
    assert.equal(residentRead.text.includes(privateNote), false);
    assert.equal('verificationRecords' in (residentRead.json.data as object), false);

    // Responder assigned via org progresses assistance: ASSIGNED -> IN_PROGRESS -> RESOLVED
    const inProgressRes = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assistance`,
      {
        method: 'PATCH',
        token: 'tok-responder',
        body: {
          assistanceStatus: 'IN_PROGRESS',
          assignmentStatus: 'IN_PROGRESS',
          reason: 'Responder en route with portable heater.',
          notes: 'Responder internal route note.',
        },
      },
    );
    assert.equal(inProgressRes.status, 200);

    const resolvedRes = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assistance`,
      {
        method: 'PATCH',
        token: 'tok-responder',
        body: {
          assistanceStatus: 'RESOLVED',
          assignmentStatus: 'COMPLETED',
          reason: 'Heating restored and resident safe.',
        },
      },
    );
    assert.equal(resolvedRes.status, 200);

    // Terminal RESOLVED cannot transition backwards
    const reopenAttempt = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/status`,
      {
        method: 'PATCH',
        token: 'tok-admin',
        body: {
          track: 'ASSISTANCE',
          status: 'IN_PROGRESS',
          reason: 'Should fail on terminal resolved state',
        },
      },
    );
    assert.equal(reopenAttempt.status, 409);

    // Every status update created history (SUBMITTED, ASSIGNED, CONFIRMED, IN_PROGRESS, RESOLVED)
    const historyRes = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}/history`, {
      token: 'tok-resident-a',
    });
    assert.equal(historyRes.status, 200);
    const historyList = historyRes.json.data as Array<{ newStatus: string }>;
    assert.deepEqual(
      historyList.map((h) => h.newStatus),
      ['SUBMITTED', 'ASSIGNED', 'CONFIRMED', 'IN_PROGRESS', 'RESOLVED'],
    );
    assert.equal(historyRes.text.includes(privateNote), false);
    assert.ok(store.auditLogs.length >= 5);
  });
});

test('Database errors are handled safely without leaking SQL or connection secrets', async () => {
  await withWorkflowServer(async ({ baseUrl, store }) => {
    store.injectErrorOnNextCreate = Object.assign(
      new Error('postgresql://postgres:LeakySecret99@db.internal:5432/wintershield relation failed'),
      { name: 'PrismaClientInitializationError' },
    );

    const res = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'OTHER',
        description: 'Testing safe database error handling.',
        approximateLocation: 'Market Square',
      },
    });

    assert.equal(res.status, 503);
    assert.equal(res.text.includes('LeakySecret99'), false);
    assert.equal(res.text.includes('postgresql://'), false);
    assert.equal(res.text.includes('relation failed'), false);
    assert.equal((res.json.error as { code: string }).code, 'DATABASE_UNAVAILABLE');
  });
});

test('Platform admin organisation approval and role updates are audited, and rate limiting protects request creation', async () => {
  await withWorkflowServer(async ({ baseUrl, store, actors }) => {
    const approveRes = await apiJson(
      `${baseUrl}/api/v1/admin/organisations/${actors.unapprovedOrg.id}/approval`,
      {
        method: 'PATCH',
        token: 'tok-admin',
        body: {
          approvalStatus: 'APPROVED',
          reason: 'Verified local winter volunteer credentials.',
        },
      },
    );
    assert.equal(approveRes.status, 200);
    assert.equal((approveRes.json.data as { approvalStatus: string }).approvalStatus, 'APPROVED');

    const roleRes = await apiJson(
      `${baseUrl}/api/v1/admin/profiles/${actors.residentB.id}/role`,
      {
        method: 'PATCH',
        token: 'tok-admin',
        body: {
          role: 'RESPONDER',
          organisationId: actors.approvedOrg.id,
          reason: 'Onboarded trained responder.',
        },
      },
    );
    assert.equal(roleRes.status, 200);
    assert.equal((roleRes.json.data as { role: string }).role, 'RESPONDER');
    assert.ok(store.auditLogs.some((log) => log.action === 'ORGANISATION_APPROVAL_APPROVED'));
    assert.ok(store.auditLogs.some((log) => log.action === 'PROFILE_ROLE_SET_RESPONDER'));

    // Verify rate limit headers & 429 enforcement after 20 requests
    for (let i = 0; i < 20; i += 1) {
      const okRes = await apiJson(`${baseUrl}/api/v1/help-requests`, {
        method: 'POST',
        token: 'tok-resident-a',
        body: {
          category: 'OTHER',
          description: `Rate limit probe request number ${i + 1}.`,
          approximateLocation: 'Town Hall Plaza',
        },
      });
      assert.equal(okRes.status, 201);
    }

    const throttled = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'OTHER',
        description: 'Request 21 should be rate-limited.',
        approximateLocation: 'Town Hall Plaza',
      },
    });
    assert.equal(throttled.status, 429);
    assert.equal((throttled.json.error as { code: string }).code, 'RATE_LIMIT_EXCEEDED');
  });
});

test('Phase 1: Unassignment cancels active assignments atomically and immediately revokes org/responder access and resident contactInfo', async () => {
  await withWorkflowServer(async ({ baseUrl, store, actors }) => {
    const contactSecret = '555-991-PRIVATE-CONTACT';
    const createRes = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'HEATING_SHELTER',
        description: 'Urgent furnace outage with infant in home.',
        approximateLocation: 'Cedar Court',
        contactInfo: contactSecret,
        priority: 'CRITICAL',
      },
    });
    assert.equal(createRes.status, 201);
    const requestId = String((createRes.json.data as { id: string }).id);

    // Assign both approved org and direct responder
    const assignRes = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}/assignments`, {
      method: 'POST',
      token: 'tok-admin',
      body: {
        organisationId: actors.approvedOrg.id,
        responderId: actors.assignedResponder.id,
        notes: 'Initial winter relief dispatch.',
      },
    });
    assert.equal(assignRes.status, 200);

    // Confirm both can read request and contactInfo while assigned
    const orgReadBefore = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}`, {
      token: 'tok-org-approved',
    });
    assert.equal(orgReadBefore.status, 200);
    assert.equal((orgReadBefore.json.data as { contactInfo: string }).contactInfo, contactSecret);

    const responderReadBefore = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}`, {
      token: 'tok-responder',
    });
    assert.equal(responderReadBefore.status, 200);
    assert.equal(
      (responderReadBefore.json.data as { contactInfo: string }).contactInfo,
      contactSecret,
    );

    // Unassign back to NOT_ASSIGNED
    const unassignRes = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assistance`,
      {
        method: 'PATCH',
        token: 'tok-admin',
        body: {
          assistanceStatus: 'NOT_ASSIGNED',
          reason: 'Re-routing to municipal warming center.',
        },
      },
    );
    assert.equal(unassignRes.status, 200);
    const activeAssignmentsRemaining = store.assignments.filter(
      (a) =>
        a.requestId === requestId &&
        a.assignmentStatus !== 'CANCELLED' &&
        a.assignmentStatus !== 'DECLINED',
    );
    assert.equal(activeAssignmentsRemaining.length, 0);

    // Previously assigned org and responder immediately lose access + list visibility + contactInfo
    const orgReadAfter = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}`, {
      token: 'tok-org-approved',
    });
    assert.equal(orgReadAfter.status, 403);
    assert.equal(orgReadAfter.text.includes(contactSecret), false);

    const responderReadAfter = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}`, {
      token: 'tok-responder',
    });
    assert.equal(responderReadAfter.status, 403);
    assert.equal(responderReadAfter.text.includes(contactSecret), false);

    const orgListAfter = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      token: 'tok-org-approved',
    });
    assert.equal(orgListAfter.status, 200);
    assert.deepEqual(orgListAfter.json.data, []);

    const responderListAfter = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      token: 'tok-responder',
    });
    assert.equal(responderListAfter.status, 200);
    assert.deepEqual(responderListAfter.json.data, []);

    // Cancelled assignment cannot be updated by responder
    const updateCancelledAttempt = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assistance`,
      {
        method: 'PATCH',
        token: 'tok-responder',
        body: {
          assistanceStatus: 'IN_PROGRESS',
          assignmentStatus: 'IN_PROGRESS',
          reason: 'Trying to act on cancelled assignment.',
        },
      },
    );
    assert.equal(updateCancelledAttempt.status, 403);
  });
});

test('Phase 1 & 2: Direct responder assignment is preferred, ACCEPTED/IN_PROGRESS preserved on reassignment, UNABLE_TO_PROVIDE -> ASSIGNED works, and contradictory states fail', async () => {
  await withWorkflowServer(async ({ baseUrl, store, actors }) => {
    const createRes = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'FOOD_WATER',
        description: 'Need emergency thermal blankets and drinking water.',
        approximateLocation: 'Spruce Hollow',
      },
    });
    const requestId = String((createRes.json.data as { id: string }).id);

    // Assign org first, then assign responder specifically
    const assignBoth = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}/assignments`, {
      method: 'POST',
      token: 'tok-admin',
      body: {
        organisationId: actors.approvedOrg.id,
        responderId: actors.assignedResponder.id,
        notes: 'Initial assignment.',
      },
    });
    assert.equal(assignBoth.status, 200);

    // Contradictory state: ASSIGNED + COMPLETED must fail 409
    const contradictoryCompleted = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assistance`,
      {
        method: 'PATCH',
        token: 'tok-responder',
        body: {
          assistanceStatus: 'ASSIGNED',
          assignmentStatus: 'COMPLETED',
          reason: 'Invalid contradictory pair.',
        },
      },
    );
    assert.equal(contradictoryCompleted.status, 409);

    // Responder accepts their direct responder assignment (must update direct responder row, NOT org row)
    const acceptDirect = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assistance`,
      {
        method: 'PATCH',
        token: 'tok-responder',
        body: {
          assistanceStatus: 'ASSIGNED',
          assignmentStatus: 'ACCEPTED',
          reason: 'Direct responder accepted.',
        },
      },
    );
    assert.equal(acceptDirect.status, 200);
    const orgRow = store.assignments.find(
      (a) => a.requestId === requestId && a.organisationId === actors.approvedOrg.id,
    );
    const directRow = store.assignments.find(
      (a) => a.requestId === requestId && a.responderId === actors.assignedResponder.id,
    );
    assert.equal(orgRow?.assignmentStatus, 'PENDING');
    assert.equal(directRow?.assignmentStatus, 'ACCEPTED');

    // Re-calling assignment endpoint MUST preserve ACCEPTED status (not overwrite to PENDING)
    const reassignSame = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}/assignments`, {
      method: 'POST',
      token: 'tok-admin',
      body: {
        responderId: actors.assignedResponder.id,
        notes: 'Updated coordination note only.',
      },
    });
    assert.equal(reassignSame.status, 200);
    const directRowAfterReassign = store.assignments.find((a) => a.id === directRow?.id);
    assert.equal(directRowAfterReassign?.assignmentStatus, 'ACCEPTED');

    // Progress to IN_PROGRESS, verify IN_PROGRESS is also preserved on reassignment
    const startProgress = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assistance`,
      {
        method: 'PATCH',
        token: 'tok-responder',
        body: {
          assistanceStatus: 'IN_PROGRESS',
          assignmentStatus: 'IN_PROGRESS',
          reason: 'Responder en route.',
        },
      },
    );
    assert.equal(startProgress.status, 200);

    const reassignWhileInProgress = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assignments`,
      {
        method: 'POST',
        token: 'tok-admin',
        body: {
          responderId: actors.assignedResponder.id,
          notes: 'Adding backup note.',
        },
      },
    );
    assert.equal(reassignWhileInProgress.status, 200);
    assert.equal(
      store.assignments.find((a) => a.id === directRow?.id)?.assignmentStatus,
      'IN_PROGRESS',
    );

    // Transition to UNABLE_TO_PROVIDE, then reassign to unrelatedOrg -> ASSIGNED
    const unableRes = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assistance`,
      {
        method: 'PATCH',
        token: 'tok-responder',
        body: {
          assistanceStatus: 'UNABLE_TO_PROVIDE',
          assignmentStatus: 'DECLINED',
          reason: 'Road blocked by fallen tree.',
        },
      },
    );
    assert.equal(unableRes.status, 200);
    assert.equal(
      (unableRes.json.data as { assistanceStatus: string }).assistanceStatus,
      'UNABLE_TO_PROVIDE',
    );

    const reassignAfterUnable = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assignments`,
      {
        method: 'POST',
        token: 'tok-admin',
        body: {
          organisationId: actors.unrelatedOrg.id,
          notes: 'Handed over to Northbridge Logistics.',
        },
      },
    );
    assert.equal(reassignAfterUnable.status, 200);
    assert.equal(
      (reassignAfterUnable.json.data as { assistanceStatus: string }).assistanceStatus,
      'ASSIGNED',
    );

    // Complete request and verify assignment endpoint rejects terminal RESOLVED requests
    await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}/assistance`, {
      method: 'PATCH',
      token: 'tok-org-unrelated',
      body: {
        assistanceStatus: 'IN_PROGRESS',
        assignmentStatus: 'IN_PROGRESS',
        reason: 'Northbridge dispatched supplies.',
      },
    });
    await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}/assistance`, {
      method: 'PATCH',
      token: 'tok-org-unrelated',
      body: {
        assistanceStatus: 'RESOLVED',
        assignmentStatus: 'COMPLETED',
        reason: 'Supplies delivered.',
      },
    });
    const assignResolvedAttempt = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assignments`,
      {
        method: 'POST',
        token: 'tok-admin',
        body: { organisationId: actors.approvedOrg.id },
      },
    );
    assert.equal(assignResolvedAttempt.status, 409);
  });
});

test('Phase 3: Last active PLATFORM_ADMIN cannot demote/deactivate themselves, while demoting another admin succeeds with full AuditLog metadata', async () => {
  await withWorkflowServer(async ({ baseUrl, store, actors }) => {
    // Last active admin self-demotion rejected (409)
    const selfDemote = await apiJson(
      `${baseUrl}/api/v1/admin/profiles/${actors.platformAdmin.id}/role`,
      {
        method: 'PATCH',
        token: 'tok-admin',
        body: {
          role: 'RESIDENT',
          reason: 'Attempting self-demotion when sole admin.',
        },
      },
    );
    assert.equal(selfDemote.status, 409);

    // Last active admin self-suspension rejected (409)
    const selfSuspend = await apiJson(
      `${baseUrl}/api/v1/admin/profiles/${actors.platformAdmin.id}/role`,
      {
        method: 'PATCH',
        token: 'tok-admin',
        body: {
          role: 'PLATFORM_ADMIN',
          accountStatus: 'SUSPENDED',
          reason: 'Attempting self-suspension.',
        },
      },
    );
    assert.equal(selfSuspend.status, 409);

    // Promote residentB as a second PLATFORM_ADMIN, then demote residentB safely
    const auditReason = 'Temporary storm coordinator elevation';
    const promoteRes = await apiJson(
      `${baseUrl}/api/v1/admin/profiles/${actors.residentB.id}/role`,
      {
        method: 'PATCH',
        token: 'tok-admin',
        body: {
          role: 'PLATFORM_ADMIN',
          reason: auditReason,
        },
      },
    );
    assert.equal(promoteRes.status, 200);

    const demoteSecondAdmin = await apiJson(
      `${baseUrl}/api/v1/admin/profiles/${actors.residentB.id}/role`,
      {
        method: 'PATCH',
        token: 'tok-admin',
        body: {
          role: 'RESIDENT',
          reason: 'Rotation complete while primary admin remains active.',
        },
      },
    );
    assert.equal(demoteSecondAdmin.status, 200);

    const roleAudit = store.auditLogs.find(
      (log) =>
        log.resourceId === actors.residentB.id && log.action === 'PROFILE_ROLE_SET_PLATFORM_ADMIN',
    );
    assert.ok(roleAudit);
    assert.equal(roleAudit.reason, auditReason);
    assert.deepEqual(roleAudit.metadata, {
      previousRole: 'RESIDENT',
      newRole: 'PLATFORM_ADMIN',
      previousAccountStatus: 'ACTIVE',
      newAccountStatus: 'ACTIVE',
      previousOrganisationId: null,
      newOrganisationId: null,
    });
  });
});

test('Phase 4: Resident responses strip staff UUIDs and internal verification reasons, and Responders do not see verificationRecords or internal verification reasons', async () => {
  await withWorkflowServer(async ({ baseUrl, actors }) => {
    const createRes = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'WELLBEING_CHECK',
        description: 'Vulnerable resident without phone battery.',
        approximateLocation: 'Willow Terrace',
      },
    });
    const requestId = String((createRes.json.data as { id: string }).id);

    await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}/assignments`, {
      method: 'POST',
      token: 'tok-admin',
      body: {
        organisationId: actors.approvedOrg.id,
        responderId: actors.assignedResponder.id,
        notes: 'Responder operational route: use side gate.',
      },
    });

    const internalReason = 'INTERNAL_ONLY_CALLBACK_VERIFICATION_REASON';
    const internalNote = 'INTERNAL_VERIFICATION_ASSESSMENT_NOTES';
    await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}/verification`, {
      method: 'POST',
      token: 'tok-org-approved',
      body: {
        outcome: 'CONFIRMED',
        notes: internalNote,
        reason: internalReason,
      },
    });

    // Resident GET omits responderId, assignedById, notes, verificationRecords, and internal reason
    const residentGet = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}`, {
      token: 'tok-resident-a',
    });
    assert.equal(residentGet.status, 200);
    const residentBody = residentGet.json.data as {
      assignments: Array<Record<string, unknown>>;
      verificationRecords?: unknown;
    };
    assert.equal('verificationRecords' in residentBody, false);
    assert.ok(residentBody.assignments.length >= 1);
    for (const assignment of residentBody.assignments) {
      assert.equal('responderId' in assignment, false);
      assert.equal('assignedById' in assignment, false);
      assert.equal('notes' in assignment, false);
    }

    // Resident history omits changedById and internal verification reasons
    const residentHistory = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}/history`, {
      token: 'tok-resident-a',
    });
    assert.equal(residentHistory.status, 200);
    assert.equal(residentHistory.text.includes(internalReason), false);
    assert.equal(residentHistory.text.includes(internalNote), false);
    for (const entry of residentHistory.json.data as Array<Record<string, unknown>>) {
      assert.equal('changedById' in entry, false);
    }

    // Responder GET retains operational details + assignment notes, but withholds verificationRecords
    const responderGet = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}`, {
      token: 'tok-responder',
    });
    assert.equal(responderGet.status, 200);
    assert.equal('verificationRecords' in (responderGet.json.data as object), false);
    assert.equal(responderGet.text.includes('Responder operational route: use side gate.'), true);
    assert.equal(responderGet.text.includes(internalNote), false);

    // Responder history withholds internal verification reasons
    const responderHistory = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/history`,
      { token: 'tok-responder' },
    );
    assert.equal(responderHistory.status, 200);
    assert.equal(responderHistory.text.includes(internalReason), false);

    // ORG_ADMIN still sees verificationRecords and internal history reason
    const orgAdminGet = await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}`, {
      token: 'tok-org-approved',
    });
    assert.equal(orgAdminGet.status, 200);
    assert.ok(Array.isArray((orgAdminGet.json.data as { verificationRecords?: unknown }).verificationRecords));
    assert.equal(orgAdminGet.text.includes(internalNote), true);

    const orgAdminHistory = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/history`,
      { token: 'tok-org-approved' },
    );
    assert.equal(orgAdminHistory.status, 200);
    assert.equal(orgAdminHistory.text.includes(internalReason), true);
  });
});

test('Assistance status transitions via /status keep assignment state consistent and reject all contradictory pairs', async () => {
  await withWorkflowServer(async ({ baseUrl, store, actors }) => {
    const createRes = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'MOBILITY_TRANSPORT',
        description: 'Need wheelchair-accessible transport to warming center.',
        approximateLocation: 'Oakridge Drive',
      },
    });
    const requestId = String((createRes.json.data as { id: string }).id);

    await apiJson(`${baseUrl}/api/v1/help-requests/${requestId}/assignments`, {
      method: 'POST',
      token: 'tok-admin',
      body: { organisationId: actors.approvedOrg.id },
    });

    // Contradictory NOT_ASSIGNED + IN_PROGRESS fails 409
    const badNotAssigned = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assistance`,
      {
        method: 'PATCH',
        token: 'tok-admin',
        body: {
          assistanceStatus: 'NOT_ASSIGNED',
          assignmentStatus: 'IN_PROGRESS',
          reason: 'Invalid contradictory combination.',
        },
      },
    );
    assert.equal(badNotAssigned.status, 409);

    // Contradictory UNABLE_TO_PROVIDE + ACCEPTED fails 409
    const badUnable = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assistance`,
      {
        method: 'PATCH',
        token: 'tok-org-approved',
        body: {
          assistanceStatus: 'UNABLE_TO_PROVIDE',
          assignmentStatus: 'ACCEPTED',
          reason: 'Invalid contradictory combination.',
        },
      },
    );
    assert.equal(badUnable.status, 409);

    // Advancing via /status ASSISTANCE track aligns PENDING assignment -> IN_PROGRESS -> COMPLETED
    const statusInProgress = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/status`,
      {
        method: 'PATCH',
        token: 'tok-org-approved',
        body: {
          track: 'ASSISTANCE',
          status: 'IN_PROGRESS',
          reason: 'Vehicle dispatched via coordinator console.',
        },
      },
    );
    assert.equal(statusInProgress.status, 200);
    assert.equal(
      store.assignments.find((a) => a.requestId === requestId)?.assignmentStatus,
      'IN_PROGRESS',
    );

    const statusResolved = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/status`,
      {
        method: 'PATCH',
        token: 'tok-org-approved',
        body: {
          track: 'ASSISTANCE',
          status: 'RESOLVED',
          reason: 'Transport completed safely.',
        },
      },
    );
    assert.equal(statusResolved.status, 200);
    assert.equal(
      store.assignments.find((a) => a.requestId === requestId)?.assignmentStatus,
      'COMPLETED',
    );
  });
});

test('GET /api/v1/me rejects unauthenticated or inactive callers and returns verified actor profile fields', async () => {
  const store = new InMemoryWinterShieldStore();
  const { actors, tokens } = seedFixture(store);
  const pendingResident: InMemoryProfile = {
    id: crypto.randomUUID(),
    authSubject: null,
    displayName: 'Pending Resident',
    role: 'RESIDENT',
    accountStatus: 'PENDING',
    organisationId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  store.profiles.set(pendingResident.id, pendingResident);
  tokens.set('tok-pending-me', pendingResident.id);

  const tokenVerifier: TokenVerifier = {
    async verifyAccessToken(token: string) {
      if (token === 'tok-unprovisioned') {
        return { subject: 'sub-unprovisioned-me' };
      }
      const profileId = tokens.get(token);
      return profileId ? { profileId } : null;
    },
  };

  const prismaDouble = store.createPrismaClientDouble();
  const database: DatabaseService = {
    isConfigured: () => true,
    getClient: () => prismaDouble,
    async checkReadiness() {
      return {
        configured: true,
        reachable: true,
        state: 'connected',
        message: 'Connected',
      };
    },
    async disconnect() {
      return;
    },
  };

  const env = parseEnv({ NODE_ENV: 'test', PORT: '3000' });
  const app = createApp({ env, database, tokenVerifier });
  attachApiErrorHandler(app);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const noToken = await apiJson(`${baseUrl}/api/v1/me`, {});
    assert.equal(noToken.status, 401);
    assert.equal((noToken.json.error as { code: string }).code, 'UNAUTHENTICATED');

    const badToken = await apiJson(`${baseUrl}/api/v1/me`, { token: 'invalid-jwt' });
    assert.equal(badToken.status, 401);
    assert.equal((badToken.json.error as { code: string }).code, 'INVALID_TOKEN');

    const unprovisioned = await apiJson(`${baseUrl}/api/v1/me`, { token: 'tok-unprovisioned' });
    assert.equal(unprovisioned.status, 401);
    assert.equal((unprovisioned.json.error as { code: string }).code, 'IDENTITY_NOT_FOUND');

    const inactive = await apiJson(`${baseUrl}/api/v1/me`, { token: 'tok-pending-me' });
    assert.equal(inactive.status, 403);
    assert.equal((inactive.json.error as { code: string }).code, 'ACCOUNT_INACTIVE');

    const adminMe = await apiJson(`${baseUrl}/api/v1/me`, { token: 'tok-admin' });
    assert.equal(adminMe.status, 200);
    assert.equal(adminMe.headers.get('cache-control'), 'no-store');
    assert.deepEqual(adminMe.json.data, {
      id: actors.platformAdmin.id,
      displayName: actors.platformAdmin.displayName,
      role: 'PLATFORM_ADMIN',
      accountStatus: 'ACTIVE',
      organisationId: null,
      organisationApprovalStatus: null,
    });

    const orgAdminMe = await apiJson(`${baseUrl}/api/v1/me`, { token: 'tok-org-approved' });
    assert.equal(orgAdminMe.status, 200);
    assert.deepEqual(orgAdminMe.json.data, {
      id: actors.approvedOrgAdmin.id,
      displayName: actors.approvedOrgAdmin.displayName,
      role: 'ORG_ADMIN',
      accountStatus: 'ACTIVE',
      organisationId: actors.approvedOrg.id,
      organisationApprovalStatus: 'APPROVED',
    });

    const pendingOrgAdminMe = await apiJson(`${baseUrl}/api/v1/me`, { token: 'tok-org-pending' });
    assert.equal(pendingOrgAdminMe.status, 200);
    assert.deepEqual(pendingOrgAdminMe.json.data, {
      id: actors.unapprovedOrgAdmin.id,
      displayName: actors.unapprovedOrgAdmin.displayName,
      role: 'ORG_ADMIN',
      accountStatus: 'ACTIVE',
      organisationId: actors.unapprovedOrg.id,
      organisationApprovalStatus: 'PENDING',
    });
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test('GET /api/v1/admin/organisations enforces PLATFORM_ADMIN only and returns non-PII organisation summaries', async () => {
  await withWorkflowServer(async ({ baseUrl, actors }) => {
    const unauth = await apiJson(`${baseUrl}/api/v1/admin/organisations`, {});
    assert.equal(unauth.status, 401);

    for (const nonAdminToken of ['tok-resident-a', 'tok-org-approved', 'tok-responder']) {
      const forbidden = await apiJson(`${baseUrl}/api/v1/admin/organisations`, {
        token: nonAdminToken,
      });
      assert.equal(forbidden.status, 403);
      assert.equal((forbidden.json.error as { code: string }).code, 'FORBIDDEN');
    }

    const adminList = await apiJson(`${baseUrl}/api/v1/admin/organisations`, {
      token: 'tok-admin',
    });
    assert.equal(adminList.status, 200);
    assert.equal(adminList.headers.get('cache-control'), 'no-store');
    const orgs = adminList.json.data as Array<Record<string, unknown>>;
    assert.equal(orgs.length, 3);
    assert.deepEqual(
      orgs.map((org) => org.name),
      ['Hackstead Winter Relief', 'Northbridge Logistics', 'Pending Mutual Aid Group'],
    );
    for (const org of orgs) {
      assert.deepEqual(Object.keys(org).sort(), ['approvalStatus', 'id', 'name']);
    }

    // Existing authorization restriction: ORG_ADMIN, RESPONDER, RESIDENT cannot assign an unassigned request
    const createRes = await apiJson(`${baseUrl}/api/v1/help-requests`, {
      method: 'POST',
      token: 'tok-resident-a',
      body: {
        category: 'HEATING_SHELTER',
        description: 'Authorization verification request for initial assignment guard.',
        approximateLocation: 'Pinecrest Ward',
      },
    });
    assert.equal(createRes.status, 201);
    const requestId = String((createRes.json.data as { id: string }).id);

    for (const token of ['tok-resident-a', 'tok-responder', 'tok-org-approved']) {
      const assignForbidden = await apiJson(
        `${baseUrl}/api/v1/help-requests/${requestId}/assignments`,
        {
          method: 'POST',
          token,
          body: { organisationId: actors.approvedOrg.id },
        },
      );
      assert.equal(assignForbidden.status, 403);
    }

    // PLATFORM_ADMIN assigns approved org -> updates assistanceStatus to ASSIGNED
    const assignOk = await apiJson(
      `${baseUrl}/api/v1/help-requests/${requestId}/assignments`,
      {
        method: 'POST',
        token: 'tok-admin',
        body: {
          organisationId: actors.approvedOrg.id,
          notes: 'Controlled demonstration assignment',
        },
      },
    );
    assert.equal(assignOk.status, 200);
    assert.equal((assignOk.json.data as { assistanceStatus: string }).assistanceStatus, 'ASSIGNED');
  });
});



