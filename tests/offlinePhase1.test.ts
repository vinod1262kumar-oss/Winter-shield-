import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { attachApiErrorHandler, createApp } from '../server/app.ts';
import { parseEnv } from '../server/config/env.ts';
import { AppError } from '../server/middleware/errorHandler.ts';
import type { TokenVerifier } from '../server/middleware/authenticate.ts';
import type { DatabaseService } from '../server/services/database.ts';
import { sanitizeForLog } from '../server/services/logger.ts';
import {
  CloudKmsCertificateSigner,
  createOfflineCertificateSigner,
  EnvSecretCertificateSigner,
  EphemeralTestCertificateSigner,
  parseOpCertBody,
  verifyKeyBundlePayload,
  verifyOpCertToken,
  verifySignedCrlBundle,
} from '../server/services/offlineCerts.ts';
import {
  computeRoutingEpoch,
  decryptAndVerifyOfflinePacket,
  deriveX25519PublicBase64Url,
  generateTestDeviceKeyMaterial,
  generateX25519KeyPair,
  openServerRoutingBox,
  pkcs8DerToRaw32,
  rawEd25519PrivateToKeyObject,
  rawEd25519PublicToKeyObject,
  rawX25519PrivateToKeyObject,
  rawX25519PublicToKeyObject,
  sealAndSignOfflinePacket,
  spkiDerToRaw32,
} from '../server/services/offlineCrypto.ts';
import { createOfflineMessagingService } from '../server/services/offlineMessaging.ts';
import type {
  AccountStatus,
  AssignmentStatus,
  DeviceKeyStatus,
  IntakeDeviceStatus,
  OfflineTargetType,
  OrganisationApprovalStatus,
  PacketSyncStatus,
  ProfileRole,
} from '../shared/schemas.ts';

interface MemProfile {
  id: string;
  authSubject: string | null;
  displayName: string;
  role: ProfileRole;
  accountStatus: AccountStatus;
  organisationId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MemOrg {
  id: string;
  name: string;
  approvalStatus: OrganisationApprovalStatus;
  createdAt: Date;
  updatedAt: Date;
}

interface MemHelpRequest {
  id: string;
  residentId: string;
}

interface MemAssignment {
  id: string;
  requestId: string;
  organisationId: string | null;
  responderId: string | null;
  assignmentStatus: AssignmentStatus;
}

interface MemConsent {
  id: string;
  profileId: string;
  consentVersion: string;
  privacyNoticeAccepted: boolean;
  bluetoothEnabled: boolean;
  relayEnabled: boolean;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MemDeviceKey {
  id: string;
  profileId: string;
  deviceLabel: string;
  platform: string;
  identityPublicKey: string;
  encryptionPublicKey: string;
  keyFingerprint: string;
  keyVersion: number;
  status: DeviceKeyStatus;
  certSerial: string;
  certIssuedAt: Date;
  certExpiresAt: Date;
  lastRefreshedAt: Date;
  revokedAt: Date | null;
  revocationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MemIntakeDevice {
  id: string;
  organisationId: string;
  deviceKeyId: string;
  label: string;
  status: IntakeDeviceStatus;
  enrolledById: string | null;
  revokedById: string | null;
  enrolledAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MemRevocation {
  id: string;
  deviceKeyId: string;
  certSerial: string;
  crlEpoch: number;
  reason: string;
  revokedByActorId: string | null;
  revokedAt: Date;
}

interface MemPacket {
  id: string;
  packetId: string;
  protocolVersion: number;
  status: PacketSyncStatus;
  targetType: OfflineTargetType;
  targetUserId: string | null;
  targetOrganisationId: string | null;
  syncedByProfileId: string | null;
  routingHintEpoch: number;
  recipientKeyMatchTag: string;
  sealedEnvelope: string;
  payloadSha256: string;
  payloadBytes: number;
  hopCount: number;
  clientCreatedAt: Date;
  expiresAt: Date;
  syncedAt: Date;
  ackedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MemAck {
  id: string;
  packetId: string;
  ackedByProfileId: string | null;
  recipientDeviceKeyId: string;
  ackedAtClient: Date;
  createdAt: Date;
}

class InMemoryOfflineStore {
  public profiles = new Map<string, MemProfile>();
  public organisations = new Map<string, MemOrg>();
  public helpRequests = new Map<string, MemHelpRequest>();
  public assignments: MemAssignment[] = [];
  public consents = new Map<string, MemConsent>();
  public deviceKeys = new Map<string, MemDeviceKey>();
  public intakeDevices = new Map<string, MemIntakeDevice>();
  public revocations: MemRevocation[] = [];
  public packets = new Map<string, MemPacket>();
  public acks: MemAck[] = [];
  public auditLogs: Array<Record<string, unknown>> = [];

  public createPrismaClientDouble(): PrismaClient {
    const store = this;

    const hydrateProfile = (p: MemProfile, include?: Record<string, unknown>) => ({
      ...p,
      ...(include?.organisation
        ? {
            organisation: p.organisationId
              ? (store.organisations.get(p.organisationId) ?? null)
              : null,
          }
        : {}),
      ...(include?.communicationConsent
        ? {
            communicationConsent: store.consents.get(p.id) ?? null,
          }
        : {}),
      ...(include?.deviceKeys
        ? {
            deviceKeys: [...store.deviceKeys.values()].filter((d) => {
              if (d.profileId !== p.id) return false;
              const dkWhere = (include.deviceKeys as { where?: Record<string, unknown> })?.where;
              if (dkWhere?.status && d.status !== dkWhere.status) return false;
              if (
                dkWhere?.certExpiresAt &&
                typeof dkWhere.certExpiresAt === 'object' &&
                'gt' in dkWhere.certExpiresAt
              ) {
                const gt = (dkWhere.certExpiresAt as { gt: Date }).gt;
                if (!(d.certExpiresAt.getTime() > gt.getTime())) return false;
              }
              return true;
            }),
          }
        : {}),
    });

    const hydrateDeviceKey = (d: MemDeviceKey, include?: Record<string, unknown>) => ({
      ...d,
      ...(include?.profile
        ? {
            profile: hydrateProfile(
              store.profiles.get(d.profileId)!,
              (include.profile as { include?: Record<string, unknown> })?.include,
            ),
          }
        : {}),
    });

    const hydrateIntake = (row: MemIntakeDevice, include?: Record<string, unknown>) => ({
      ...row,
      ...(include?.organisation
        ? { organisation: store.organisations.get(row.organisationId) ?? null }
        : {}),
      ...(include?.deviceKey
        ? {
            deviceKey: hydrateDeviceKey(
              store.deviceKeys.get(row.deviceKeyId)!,
              (include.deviceKey as { include?: Record<string, unknown> })?.include,
            ),
          }
        : {}),
    });

    const prismaLike: Record<string, unknown> = {
      async $transaction<T>(fn: (tx: PrismaClient) => Promise<T>): Promise<T> {
        return fn(prismaLike as unknown as PrismaClient);
      },
      profile: {
        async findFirst({ where, include }: { where: Record<string, unknown>; include?: Record<string, unknown> }) {
          for (const p of store.profiles.values()) {
            if (where.authSubject !== undefined && p.authSubject !== where.authSubject) continue;
            if (where.id !== undefined && p.id !== where.id) continue;
            return hydrateProfile(p, include);
          }
          return null;
        },
        async findUnique({ where }: { where: { id: string } }) {
          return store.profiles.get(where.id) ?? null;
        },
      },
      organisation: {
        async findUnique({ where }: { where: { id: string } }) {
          return store.organisations.get(where.id) ?? null;
        },
      },
      auditLog: {
        async create({ data }: { data: Record<string, unknown> }) {
          const rec = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
          store.auditLogs.push(rec);
          return rec;
        },
      },
      requestAssignment: {
        async findMany({ where, include }: { where: Record<string, unknown>; include?: Record<string, unknown> }) {
          const statusFilter = where.assignmentStatus as { in?: AssignmentStatus[] } | undefined;
          const reqFilter = where.request as { residentId?: string } | undefined;
          return store.assignments
            .filter((a) => {
              if (statusFilter?.in && !statusFilter.in.includes(a.assignmentStatus)) return false;
              if (reqFilter?.residentId) {
                const req = store.helpRequests.get(a.requestId);
                if (!req || req.residentId !== reqFilter.residentId) return false;
              }
              return true;
            })
            .map((a) => ({
              ...a,
              ...(include?.responder
                ? {
                    responder: a.responderId
                      ? hydrateProfile(
                          store.profiles.get(a.responderId)!,
                          (include.responder as { include?: Record<string, unknown> })?.include,
                        )
                      : null,
                  }
                : {}),
              ...(include?.organisation
                ? {
                    organisation: a.organisationId
                      ? (store.organisations.get(a.organisationId) ?? null)
                      : null,
                  }
                : {}),
            }));
        },
      },
      communicationConsent: {
        async findUnique({ where }: { where: { profileId: string } }) {
          return store.consents.get(where.profileId) ?? null;
        },
        async create({ data }: { data: Record<string, unknown> }) {
          const now = new Date();
          const rec: MemConsent = {
            id: crypto.randomUUID(),
            profileId: data.profileId as string,
            consentVersion: data.consentVersion as string,
            privacyNoticeAccepted: Boolean(data.privacyNoticeAccepted),
            bluetoothEnabled: Boolean(data.bluetoothEnabled),
            relayEnabled: Boolean(data.relayEnabled),
            acceptedAt: (data.acceptedAt as Date | null) ?? null,
            revokedAt: (data.revokedAt as Date | null) ?? null,
            createdAt: now,
            updatedAt: now,
          };
          store.consents.set(rec.profileId, rec);
          return rec;
        },
        async update({ where, data }: { where: { profileId: string }; data: Record<string, unknown> }) {
          const existing = store.consents.get(where.profileId)!;
          const updated: MemConsent = {
            ...existing,
            ...(data as Partial<MemConsent>),
            updatedAt: new Date(),
          };
          store.consents.set(updated.profileId, updated);
          return updated;
        },
      },
      deviceKey: {
        async count({ where }: { where: { profileId: string; status: DeviceKeyStatus } }) {
          return [...store.deviceKeys.values()].filter(
            (d) => d.profileId === where.profileId && d.status === where.status,
          ).length;
        },
        async findMany({ where }: { where: { profileId: string; status: DeviceKeyStatus } }) {
          return [...store.deviceKeys.values()].filter(
            (d) => d.profileId === where.profileId && d.status === where.status,
          );
        },
        async findFirst({ where }: { where: { OR?: Array<Record<string, unknown>> } }) {
          for (const d of store.deviceKeys.values()) {
            if (where.OR) {
              for (const cond of where.OR) {
                if (cond.identityPublicKey && d.identityPublicKey === cond.identityPublicKey) return d;
                if (cond.encryptionPublicKey && d.encryptionPublicKey === cond.encryptionPublicKey) return d;
              }
            }
          }
          return null;
        },
        async findUnique({ where, include }: { where: { id: string }; include?: Record<string, unknown> }) {
          const dev = store.deviceKeys.get(where.id);
          return dev ? hydrateDeviceKey(dev, include) : null;
        },
        async create({ data }: { data: Record<string, unknown> }) {
          const now = new Date();
          const rec: MemDeviceKey = {
            id: crypto.randomUUID(),
            profileId: data.profileId as string,
            deviceLabel: data.deviceLabel as string,
            platform: (data.platform as string) ?? 'ANDROID',
            identityPublicKey: data.identityPublicKey as string,
            encryptionPublicKey: data.encryptionPublicKey as string,
            keyFingerprint: data.keyFingerprint as string,
            keyVersion: (data.keyVersion as number) ?? 1,
            status: (data.status as DeviceKeyStatus) ?? 'ACTIVE',
            certSerial: data.certSerial as string,
            certIssuedAt: data.certIssuedAt as Date,
            certExpiresAt: data.certExpiresAt as Date,
            lastRefreshedAt: data.lastRefreshedAt as Date,
            revokedAt: null,
            revocationReason: null,
            createdAt: now,
            updatedAt: now,
          };
          store.deviceKeys.set(rec.id, rec);
          return rec;
        },
        async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) {
          const existing = store.deviceKeys.get(where.id)!;
          const updated: MemDeviceKey = {
            ...existing,
            ...(data as Partial<MemDeviceKey>),
            updatedAt: new Date(),
          };
          store.deviceKeys.set(updated.id, updated);
          return updated;
        },
      },
      organisationIntakeDevice: {
        async findUnique({ where }: { where: { deviceKeyId: string } }) {
          return [...store.intakeDevices.values()].find((r) => r.deviceKeyId === where.deviceKeyId) ?? null;
        },
        async findFirst({ where }: { where: Record<string, unknown> }) {
          for (const r of store.intakeDevices.values()) {
            if (where.organisationId && r.organisationId !== where.organisationId) continue;
            if (where.deviceKeyId && r.deviceKeyId !== where.deviceKeyId) continue;
            if (where.status && r.status !== where.status) continue;
            if (where.deviceKey && typeof where.deviceKey === 'object') {
              const dk = store.deviceKeys.get(r.deviceKeyId);
              if (!dk) continue;
              const dkWhere = where.deviceKey as Record<string, unknown>;
              if (dkWhere.profileId && dk.profileId !== dkWhere.profileId) continue;
              if (dkWhere.status && dk.status !== dkWhere.status) continue;
              if (
                dkWhere.certExpiresAt &&
                typeof dkWhere.certExpiresAt === 'object' &&
                'gt' in dkWhere.certExpiresAt
              ) {
                const gt = (dkWhere.certExpiresAt as { gt: Date }).gt;
                if (!(dk.certExpiresAt.getTime() > gt.getTime())) continue;
              }
            }
            return r;
          }
          return null;
        },
        async findMany({ where, include }: { where: Record<string, unknown>; include?: Record<string, unknown> }) {
          return [...store.intakeDevices.values()]
            .filter((r) => {
              if (where.status && r.status !== where.status) return false;
              if (where.organisationId && r.organisationId !== where.organisationId) return false;
              const org = store.organisations.get(r.organisationId);
              if (
                where.organisation &&
                (where.organisation as { approvalStatus?: OrganisationApprovalStatus }).approvalStatus &&
                org?.approvalStatus !==
                  (where.organisation as { approvalStatus: OrganisationApprovalStatus }).approvalStatus
              ) {
                return false;
              }
              const dk = store.deviceKeys.get(r.deviceKeyId);
              if (!dk) return false;
              if (where.deviceKey && typeof where.deviceKey === 'object') {
                const dkWhere = where.deviceKey as Record<string, unknown>;
                if (dkWhere.status && dk.status !== dkWhere.status) return false;
                if (
                  dkWhere.certExpiresAt &&
                  typeof dkWhere.certExpiresAt === 'object' &&
                  'gt' in dkWhere.certExpiresAt
                ) {
                  const gt = (dkWhere.certExpiresAt as { gt: Date }).gt;
                  if (!(dk.certExpiresAt.getTime() > gt.getTime())) return false;
                }
                const profile = store.profiles.get(dk.profileId);
                if (dkWhere.profile && typeof dkWhere.profile === 'object') {
                  const pWhere = dkWhere.profile as Record<string, unknown>;
                  if (pWhere.accountStatus && profile?.accountStatus !== pWhere.accountStatus) {
                    return false;
                  }
                  if (pWhere.organisationId && profile?.organisationId !== pWhere.organisationId) {
                    return false;
                  }
                }
              }
              return true;
            })
            .map((r) => hydrateIntake(r, include));
        },
        async create({ data }: { data: Record<string, unknown> }) {
          const now = new Date();
          const rec: MemIntakeDevice = {
            id: crypto.randomUUID(),
            organisationId: data.organisationId as string,
            deviceKeyId: data.deviceKeyId as string,
            label: data.label as string,
            status: (data.status as IntakeDeviceStatus) ?? 'ACTIVE',
            enrolledById: (data.enrolledById as string | null) ?? null,
            revokedById: null,
            enrolledAt: (data.enrolledAt as Date) ?? now,
            revokedAt: null,
            createdAt: now,
            updatedAt: now,
          };
          store.intakeDevices.set(rec.id, rec);
          return rec;
        },
        async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) {
          const existing = store.intakeDevices.get(where.id)!;
          const updated: MemIntakeDevice = {
            ...existing,
            ...(data as Partial<MemIntakeDevice>),
            updatedAt: new Date(),
          };
          store.intakeDevices.set(updated.id, updated);
          return updated;
        },
        async updateMany({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) {
          let count = 0;
          for (const [id, r] of store.intakeDevices.entries()) {
            if (where.deviceKeyId && r.deviceKeyId !== where.deviceKeyId) continue;
            if (where.status && r.status !== where.status) continue;
            store.intakeDevices.set(id, { ...r, ...(data as Partial<MemIntakeDevice>), updatedAt: new Date() });
            count += 1;
          }
          return { count };
        },
      },
      offlineRevocation: {
        async findFirst({ orderBy }: { orderBy?: { crlEpoch?: 'desc' | 'asc' } }) {
          if (store.revocations.length === 0) return null;
          const sorted = [...store.revocations].sort((a, b) =>
            orderBy?.crlEpoch === 'desc' ? b.crlEpoch - a.crlEpoch : a.crlEpoch - b.crlEpoch,
          );
          return sorted[0] ?? null;
        },
        async findMany() {
          return [...store.revocations].sort((a, b) => a.crlEpoch - b.crlEpoch);
        },
        async create({ data }: { data: Record<string, unknown> }) {
          const rec: MemRevocation = {
            id: crypto.randomUUID(),
            deviceKeyId: data.deviceKeyId as string,
            certSerial: data.certSerial as string,
            crlEpoch: data.crlEpoch as number,
            reason: data.reason as string,
            revokedByActorId: (data.revokedByActorId as string | null) ?? null,
            revokedAt: (data.revokedAt as Date) ?? new Date(),
          };
          store.revocations.push(rec);
          return rec;
        },
      },
      offlineMessagePacket: {
        async findUnique({ where }: { where: { packetId: string } }) {
          return store.packets.get(where.packetId) ?? null;
        },
        async count({ where }: { where: Record<string, unknown> }) {
          return [...store.packets.values()].filter((p) => {
            if (where.targetUserId && p.targetUserId !== where.targetUserId) return false;
            if (where.targetOrganisationId && p.targetOrganisationId !== where.targetOrganisationId)
              return false;
            if (where.status && p.status !== where.status) return false;
            if (
              where.expiresAt &&
              typeof where.expiresAt === 'object' &&
              'gt' in where.expiresAt
            ) {
              const gt = (where.expiresAt as { gt: Date }).gt;
              if (!(p.expiresAt.getTime() > gt.getTime())) return false;
            }
            return true;
          }).length;
        },
        async create({ data }: { data: Record<string, unknown> }) {
          const now = new Date();
          const rec: MemPacket = {
            id: crypto.randomUUID(),
            packetId: data.packetId as string,
            protocolVersion: (data.protocolVersion as number) ?? 1,
            status: (data.status as PacketSyncStatus) ?? 'SYNCED',
            targetType: data.targetType as OfflineTargetType,
            targetUserId: (data.targetUserId as string | null) ?? null,
            targetOrganisationId: (data.targetOrganisationId as string | null) ?? null,
            syncedByProfileId: (data.syncedByProfileId as string | null) ?? null,
            routingHintEpoch: data.routingHintEpoch as number,
            recipientKeyMatchTag: data.recipientKeyMatchTag as string,
            sealedEnvelope: data.sealedEnvelope as string,
            payloadSha256: data.payloadSha256 as string,
            payloadBytes: data.payloadBytes as number,
            hopCount: (data.hopCount as number) ?? 0,
            clientCreatedAt: data.clientCreatedAt as Date,
            expiresAt: data.expiresAt as Date,
            syncedAt: (data.syncedAt as Date) ?? now,
            ackedAt: null,
            createdAt: now,
            updatedAt: now,
          };
          store.packets.set(rec.packetId, rec);
          return rec;
        },
        async findMany({ where, take }: { where: Record<string, unknown>; take?: number }) {
          const orList = (where.OR as Array<Record<string, unknown>>) ?? [];
          const list = [...store.packets.values()]
            .filter((p) => {
              if (where.status && p.status !== where.status) return false;
              if (
                where.expiresAt &&
                typeof where.expiresAt === 'object' &&
                'gt' in where.expiresAt
              ) {
                const gt = (where.expiresAt as { gt: Date }).gt;
                if (!(p.expiresAt.getTime() > gt.getTime())) return false;
              }
              if (orList.length > 0) {
                return orList.some(
                  (cond) =>
                    (!cond.targetType || p.targetType === cond.targetType) &&
                    (!cond.targetUserId || p.targetUserId === cond.targetUserId) &&
                    (!cond.targetOrganisationId ||
                      p.targetOrganisationId === cond.targetOrganisationId),
                );
              }
              return true;
            })
            .sort((a, b) => a.syncedAt.getTime() - b.syncedAt.getTime());
          return take ? list.slice(0, take) : list;
        },
        async update({ where, data }: { where: { packetId: string }; data: Record<string, unknown> }) {
          const existing = store.packets.get(where.packetId)!;
          const updated: MemPacket = {
            ...existing,
            ...(data as Partial<MemPacket>),
            updatedAt: new Date(),
          };
          store.packets.set(updated.packetId, updated);
          return updated;
        },
        async updateMany({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) {
          let count = 0;
          for (const [pid, p] of store.packets.entries()) {
            if (where.packetId && p.packetId !== where.packetId) continue;
            if (
              where.expiresAt &&
              typeof where.expiresAt === 'object' &&
              'lte' in where.expiresAt
            ) {
              const lte = (where.expiresAt as { lte: Date }).lte;
              if (!(p.expiresAt.getTime() <= lte.getTime())) continue;
            }
            if (where.status && typeof where.status === 'object') {
              const s = where.status as { not?: PacketSyncStatus; in?: PacketSyncStatus[] };
              if (s.not && p.status === s.not) continue;
              if (s.in && !s.in.includes(p.status)) continue;
            }
            store.packets.set(pid, { ...p, ...(data as Partial<MemPacket>), updatedAt: new Date() });
            count += 1;
          }
          return { count };
        },
        async deleteMany({ where }: { where: Record<string, unknown> }) {
          let count = 0;
          for (const [pid, p] of store.packets.entries()) {
            if (
              where.expiresAt &&
              typeof where.expiresAt === 'object' &&
              'lte' in where.expiresAt
            ) {
              const lte = (where.expiresAt as { lte: Date }).lte;
              if (!(p.expiresAt.getTime() <= lte.getTime())) continue;
            }
            store.packets.delete(pid);
            count += 1;
          }
          return { count };
        },
      },
      offlineDeliveryAck: {
        async findFirst({ where }: { where: { packetId: string; recipientDeviceKeyId: string } }) {
          return (
            store.acks.find(
              (a) =>
                a.packetId === where.packetId &&
                a.recipientDeviceKeyId === where.recipientDeviceKeyId,
            ) ?? null
          );
        },
        async create({ data }: { data: Record<string, unknown> }) {
          const rec: MemAck = {
            id: crypto.randomUUID(),
            packetId: data.packetId as string,
            ackedByProfileId: (data.ackedByProfileId as string | null) ?? null,
            recipientDeviceKeyId: data.recipientDeviceKeyId as string,
            ackedAtClient: data.ackedAtClient as Date,
            createdAt: new Date(),
          };
          store.acks.push(rec);
          return rec;
        },
      },
    };

    return prismaLike as unknown as PrismaClient;
  }
}

async function startHarness(options?: {
  nodeEnv?: 'test' | 'production' | 'development';
  offlineCaMode?: string;
  offlineCaPrivateKey?: string;
  offlineCaKmsKeyVersion?: string;
  useEnvSigner?: boolean;
  signer?: EphemeralTestCertificateSigner | CloudKmsCertificateSigner | null;
  routingKey?: { publicKeyBase64Url: string; privateKeyBase64Url: string } | null;
  nowRef?: { now: Date };
}) {
  const store = new InMemoryOfflineStore();
  const prisma = store.createPrismaClientDouble();
  const database: DatabaseService = {
    isConfigured: () => true,
    checkReadiness: async () => ({
      configured: true,
      reachable: true,
      state: 'connected',
      message: 'Connected',
    }),
    getClient: () => prisma,
    disconnect: async () => undefined,
  };

  const tokenVerifier: TokenVerifier = {
    async verifyAccessToken(token: string) {
      if (!token.startsWith('subj:')) return null;
      return { subject: token.slice('subj:'.length) };
    },
  };

  const routingKey = options?.routingKey === undefined ? generateX25519KeyPair() : options.routingKey;
  const signer = options?.useEnvSigner
    ? undefined
    : options?.signer === undefined
      ? new EphemeralTestCertificateSigner({ nodeEnv: 'test' })
      : options.signer;

  const env = parseEnv({
    NODE_ENV: options?.nodeEnv ?? 'test',
    PORT: '3000',
    OFFLINE_CA_MODE: options?.offlineCaMode,
    OFFLINE_CA_PRIVATE_KEY: options?.offlineCaPrivateKey,
    OFFLINE_CA_KMS_KEY_VERSION: options?.offlineCaKmsKeyVersion,
    OFFLINE_SERVER_ROUTING_PRIVATE_KEY: routingKey?.privateKeyBase64Url,
  });

  const app = createApp({
    env,
    database,
    tokenVerifier,
    offlineMessaging: {
      ...(options?.useEnvSigner ? {} : { signer }),
      routingPrivateKeyBase64Url: routingKey?.privateKeyBase64Url ?? null,
      nowProvider: () => options?.nowRef?.now ?? new Date('2026-12-17T12:00:00.000Z'),
    },
  });
  attachApiErrorHandler(app);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  async function api(
    method: string,
    urlPath: string,
    actorSubject?: string,
    body?: unknown,
  ) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        ...(actorSubject ? { Authorization: `Bearer subj:${actorSubject}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = (await res.json()) as {
      success: boolean;
      data?: Record<string, unknown>;
      error?: { code: string; message: string };
    };
    return { status: res.status, headers: res.headers, json };
  }

  return {
    store,
    database,
    signer,
    routingKey,
    api,
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

function seedProfile(
  store: InMemoryOfflineStore,
  opts: {
    id?: string;
    subject: string;
    role: ProfileRole;
    accountStatus?: AccountStatus;
    organisationId?: string | null;
  },
): MemProfile {
  const now = new Date('2026-12-17T10:00:00.000Z');
  const p: MemProfile = {
    id: opts.id ?? crypto.randomUUID(),
    authSubject: opts.subject,
    displayName: `User-${opts.subject}`,
    role: opts.role,
    accountStatus: opts.accountStatus ?? 'ACTIVE',
    organisationId: opts.organisationId ?? null,
    createdAt: now,
    updatedAt: now,
  };
  store.profiles.set(p.id, p);
  return p;
}

function seedOrg(
  store: InMemoryOfflineStore,
  name: string,
  approvalStatus: OrganisationApprovalStatus,
): MemOrg {
  const now = new Date('2026-12-17T10:00:00.000Z');
  const org: MemOrg = {
    id: crypto.randomUUID(),
    name,
    approvalStatus,
    createdAt: now,
    updatedAt: now,
  };
  store.organisations.set(org.id, org);
  return org;
}

test('Production Cloud KMS fail-closed: env fallback is rejected in production and missing KMS returns 503', async () => {
  const ecPair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const privPem = ecPair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();

  // Even if someone injects OFFLINE_CA_MODE=env and OFFLINE_CA_PRIVATE_KEY in production,
  // parseEnv must mark offlineCa unconfigured and strip privateKeyPem.
  const prodEnvWithEnvKey = parseEnv({
    NODE_ENV: 'production',
    PORT: '3000',
    OFFLINE_CA_MODE: 'env',
    OFFLINE_CA_PRIVATE_KEY: privPem,
  });
  assert.equal(prodEnvWithEnvKey.offlineCa.configured, false);
  assert.equal(prodEnvWithEnvKey.offlineCa.privateKeyPem, undefined);
  assert.equal(createOfflineCertificateSigner(prodEnvWithEnvKey), null);

  assert.throws(
    () =>
      new EnvSecretCertificateSigner({
        keyId: 'bad-prod',
        privateKeyPem: privPem,
        nodeEnv: 'production',
      }),
    (err: unknown) => err instanceof AppError && err.code === 'OFFLINE_CA_MISCONFIGURED',
  );

  // 1. Live HTTP harness in production WITH missing KMS returns 503 OFFLINE_CA_UNAVAILABLE while /health stays 200
  const prodMissingKms = await startHarness({
    nodeEnv: 'production',
    useEnvSigner: true,
  });
  try {
    seedProfile(prodMissingKms.store, { subject: 'prod-user', role: 'RESIDENT' });
    const health = await prodMissingKms.api('GET', '/api/v1/health');
    assert.equal(health.status, 200);

    await prodMissingKms.api('PUT', '/api/v1/me/communication-consent', 'prod-user', {
      privacyNoticeAccepted: true,
      bluetoothEnabled: true,
      relayEnabled: false,
    });

    const caRes = await prodMissingKms.api('GET', '/api/v1/devices/ca-keys', 'prod-user');
    assert.equal(caRes.status, 503);
    assert.equal(caRes.json.error?.code, 'OFFLINE_CA_UNAVAILABLE');

    const k = generateTestDeviceKeyMaterial();
    const regRes = await prodMissingKms.api('POST', '/api/v1/devices/register', 'prod-user', {
      deviceLabel: 'Prod Missing KMS Device',
      identityPublicKey: k.identityPublicKey,
      encryptionPublicKey: k.encryptionPublicKey,
    });
    assert.equal(regRes.status, 503);
    assert.equal(regRes.json.error?.code, 'OFFLINE_CA_UNAVAILABLE');

    const crlRes = await prodMissingKms.api('GET', '/api/v1/devices/revocations', 'prod-user');
    assert.equal(crlRes.status, 503);
    assert.equal(crlRes.json.error?.code, 'OFFLINE_CA_UNAVAILABLE');
  } finally {
    await prodMissingKms.close();
  }

  // 2. Live HTTP harness in production with OFFLINE_CA_MODE=env & OFFLINE_CA_PRIVATE_KEY NEVER falls back
  const prodWithEnvFallbackAttempt = await startHarness({
    nodeEnv: 'production',
    offlineCaMode: 'env',
    offlineCaPrivateKey: privPem,
    useEnvSigner: true,
  });
  try {
    seedProfile(prodWithEnvFallbackAttempt.store, { subject: 'prod-user-2', role: 'RESIDENT' });
    await prodWithEnvFallbackAttempt.api(
      'PUT',
      '/api/v1/me/communication-consent',
      'prod-user-2',
      {
        privacyNoticeAccepted: true,
        bluetoothEnabled: true,
        relayEnabled: false,
      },
    );
    const caRes = await prodWithEnvFallbackAttempt.api(
      'GET',
      '/api/v1/devices/ca-keys',
      'prod-user-2',
    );
    assert.equal(caRes.status, 503);
    assert.equal(caRes.json.error?.code, 'OFFLINE_CA_UNAVAILABLE');
  } finally {
    await prodWithEnvFallbackAttempt.close();
  }
});

test('Local development signing with dev-only P-256 env key and fail-closed packet sync when routing key is missing', async () => {
  const devPair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const devPrivPem = devPair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const devPubPem = devPair.publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const nowRef = { now: new Date('2026-12-17T12:00:00.000Z') };

  // Development mode succeeds with dev-only env private key and omits routing key -> sync fails closed with 503
  const devHarness = await startHarness({
    nodeEnv: 'development',
    offlineCaMode: 'env',
    offlineCaPrivateKey: devPrivPem,
    useEnvSigner: true,
    routingKey: null,
    nowRef,
  });
  try {
    seedProfile(devHarness.store, { subject: 'dev-user', role: 'RESIDENT' });
    const consentRes = await devHarness.api(
      'PUT',
      '/api/v1/me/communication-consent',
      'dev-user',
      {
        privacyNoticeAccepted: true,
        bluetoothEnabled: true,
        relayEnabled: true,
      },
    );
    assert.equal(consentRes.status, 200);

    const caRes = await devHarness.api('GET', '/api/v1/devices/ca-keys', 'dev-user');
    assert.equal(caRes.status, 200);
    assert.equal(caRes.json.data?.signingMode, 'env');
    assert.equal(caRes.json.data?.serverRoutingPublicKey, null);

    const devKeys = generateTestDeviceKeyMaterial();
    const regRes = await devHarness.api('POST', '/api/v1/devices/register', 'dev-user', {
      deviceLabel: 'Dev Phone',
      identityPublicKey: devKeys.identityPublicKey,
      encryptionPublicKey: devKeys.encryptionPublicKey,
    });
    assert.equal(regRes.status, 201);
    const verified = verifyOpCertToken(regRes.json.data?.opcertToken as string, devPubPem, {
      now: nowRef.now,
    });
    assert.equal(verified.deviceId, regRes.json.data?.deviceId);

    // Packet synchronization fails closed (503 OFFLINE_ROUTING_UNAVAILABLE) when OFFLINE_SERVER_ROUTING_PRIVATE_KEY is missing
    const syncNoRouting = await devHarness.api(
      'POST',
      '/api/v1/sync/offline-packets',
      'dev-user',
      {
        uploadRole: 'RELAY',
        packets: [
          {
            packetId: crypto.randomUUID(),
            protocolVersion: 1,
            routingHintEpoch: computeRoutingEpoch(nowRef.now),
            recipientKeyMatchTag: '0123456789abcdef0123456789abcdef',
            sealedEnvelope: Buffer.alloc(64, 0x11).toString('base64url'),
            serverRoutingBox: Buffer.alloc(48, 0x22).toString('base64url'),
            hopCount: 0,
            clientCreatedAt: nowRef.now.toISOString(),
            expiresAt: new Date(nowRef.now.getTime() + 3600 * 1000).toISOString(),
          },
        ],
      },
    );
    assert.equal(syncNoRouting.status, 503);
    assert.equal(syncNoRouting.json.error?.code, 'OFFLINE_ROUTING_UNAVAILABLE');
  } finally {
    await devHarness.close();
  }
});

test('CloudKmsCertificateSigner signs DER via injected KMS client, converts to IEEE P1363, and fails closed on corrupted KMS output', async () => {
  const kmsPair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pubPem = kmsPair.publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const kmsKeyVersion =
    'projects/ws-prod/locations/europe-west2/keyRings/ws-ring/cryptoKeys/ws-ca/cryptoKeyVersions/1';

  const payload = Buffer.from('WinterShield-OPCert-KMS-Payload');
  const expectedDigest = crypto.createHash('sha256').update(payload).digest();

  let calls = 0;
  const kmsSigner = new CloudKmsCertificateSigner({
    keyId: 'ws-ca-kms-v1',
    kmsKeyVersion,
    publicKeyPem: pubPem,
    kmsClient: {
      async asymmetricSign(request) {
        calls += 1;
        assert.equal(request.name, kmsKeyVersion);
        const digest = Buffer.from(request.digest.sha256);
        assert.equal(digest.length, 32);
        assert.equal(Buffer.compare(digest, expectedDigest), 0);
        // Simulate Cloud KMS EC_SIGN_P256_SHA256 ASN.1 DER output
        const sigDer = crypto.sign('sha256', payload, kmsPair.privateKey);
        return [{ signature: sigDer }];
      },
    },
  });

  const sig64 = await kmsSigner.signPayload(payload);
  assert.equal(calls, 1);
  assert.equal(sig64.length, 64);
  assert.equal(await kmsSigner.verifyPayload(payload, sig64), true);

  // Tamper / corrupted KMS response fails closed
  const badKmsSigner = new CloudKmsCertificateSigner({
    keyId: 'ws-ca-kms-v1',
    kmsKeyVersion,
    publicKeyPem: pubPem,
    kmsClient: {
      async asymmetricSign() {
        return [{ signature: Buffer.alloc(64, 0xaa) }];
      },
    },
  });
  await assert.rejects(() => badKmsSigner.signPayload(payload), /failed verification/i);
});

test('Consent gating, relay opt-in/out, multi-device limit, ownership, OPCert refresh, and revocation CRL cascade', async () => {
  const nowRef = { now: new Date('2026-12-17T12:00:00.000Z') };
  const harness = await startHarness({ nowRef });
  try {
    const alice = seedProfile(harness.store, { subject: 'alice-sub', role: 'RESIDENT' });
    const bob = seedProfile(harness.store, { subject: 'bob-sub', role: 'RESIDENT' });

    // Unauthenticated rejected fail-closed
    const unauth = await harness.api('GET', '/api/v1/devices/ca-keys');
    assert.equal(unauth.status, 401);

    // Without consent, device registration is rejected fail-closed
    const aliceKeys = generateTestDeviceKeyMaterial();
    const regNoConsent = await harness.api('POST', '/api/v1/devices/register', 'alice-sub', {
      deviceLabel: 'Alice Phone 1',
      identityPublicKey: aliceKeys.identityPublicKey,
      encryptionPublicKey: aliceKeys.encryptionPublicKey,
    });
    assert.equal(regNoConsent.status, 403);
    assert.equal(regNoConsent.json.error?.code, 'COMMUNICATION_CONSENT_REQUIRED');

    // Relay consent cannot be true without Bluetooth consent
    const invalidConsent = await harness.api(
      'PUT',
      '/api/v1/me/communication-consent',
      'alice-sub',
      {
        privacyNoticeVersion: '2026-12-v1',
        privacyNoticeAccepted: true,
        bluetoothEnabled: false,
        relayEnabled: true,
      },
    );
    assert.equal(invalidConsent.status, 400);

    // Valid Bluetooth-only consent (relay OFF)
    const btOnly = await harness.api('PUT', '/api/v1/me/communication-consent', 'alice-sub', {
      privacyNoticeVersion: '2026-12-v1',
      privacyNoticeAccepted: true,
      bluetoothEnabled: true,
      relayEnabled: false,
    });
    assert.equal(btOnly.status, 200);
    assert.equal(btOnly.json.data?.bluetoothEnabled, true);
    assert.equal(btOnly.json.data?.relayEnabled, false);
    assert.equal(btOnly.headers.get('cache-control'), 'no-store');

    // Register 1st device -> OPCert relayAuthorized=false
    const reg1 = await harness.api('POST', '/api/v1/devices/register', 'alice-sub', {
      deviceLabel: 'Alice Phone 1',
      identityPublicKey: aliceKeys.identityPublicKey,
      encryptionPublicKey: aliceKeys.encryptionPublicKey,
    });
    assert.equal(reg1.status, 201);
    assert.equal(reg1.json.data?.relayAuthorized, false);
    const dev1Id = reg1.json.data?.deviceId as string;

    const caPem = await harness.signer!.getPublicKeyPem();
    const parsedOpCert = verifyOpCertToken(reg1.json.data?.opcertToken as string, caPem, {
      now: nowRef.now,
    });
    assert.equal(parsedOpCert.userId, alice.id);
    assert.equal(parsedOpCert.deviceId, dev1Id);
    assert.equal(parsedOpCert.relayAuthorized, false);

    // Duplicate public key cannot be stolen by Bob
    const stealKey = await harness.api('PUT', '/api/v1/me/communication-consent', 'bob-sub', {
      privacyNoticeAccepted: true,
      bluetoothEnabled: true,
      relayEnabled: true,
    });
    assert.equal(stealKey.status, 200);
    const bobRegDup = await harness.api('POST', '/api/v1/devices/register', 'bob-sub', {
      deviceLabel: 'Bob Clone',
      identityPublicKey: aliceKeys.identityPublicKey,
      encryptionPublicKey: aliceKeys.encryptionPublicKey,
    });
    assert.equal(bobRegDup.status, 409);
    assert.equal(bobRegDup.json.error?.code, 'KEY_ALREADY_REGISTERED');

    // Enable relay consent for Alice and refresh cert -> relayAuthorized flips to true
    await harness.api('PUT', '/api/v1/me/communication-consent', 'alice-sub', {
      privacyNoticeAccepted: true,
      bluetoothEnabled: true,
      relayEnabled: true,
    });
    const refreshed = await harness.api('POST', '/api/v1/devices/cert/refresh', 'alice-sub', {
      deviceId: dev1Id,
    });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.json.data?.relayAuthorized, true);
    const refreshedCert = verifyOpCertToken(refreshed.json.data?.opcertToken as string, caPem, {
      now: nowRef.now,
    });
    assert.equal(refreshedCert.relayAuthorized, true);

    // Bob cannot refresh or delete Alice's device
    const bobRefreshAlice = await harness.api(
      'POST',
      '/api/v1/devices/cert/refresh',
      'bob-sub',
      { deviceId: dev1Id },
    );
    assert.equal(bobRefreshAlice.status, 403);
    const bobDeleteAlice = await harness.api('DELETE', `/api/v1/devices/${dev1Id}`, 'bob-sub');
    assert.equal(bobDeleteAlice.status, 403);

    // Register 4 more devices for Alice (total 5) -> 6th blocked at cap=5
    for (let i = 2; i <= 5; i += 1) {
      const k = generateTestDeviceKeyMaterial();
      const r = await harness.api('POST', '/api/v1/devices/register', 'alice-sub', {
        deviceLabel: `Alice Device ${i}`,
        identityPublicKey: k.identityPublicKey,
        encryptionPublicKey: k.encryptionPublicKey,
      });
      assert.equal(r.status, 201);
    }
    const k6 = generateTestDeviceKeyMaterial();
    const reg6 = await harness.api('POST', '/api/v1/devices/register', 'alice-sub', {
      deviceLabel: 'Alice Device 6',
      identityPublicKey: k6.identityPublicKey,
      encryptionPublicKey: k6.encryptionPublicKey,
    });
    assert.equal(reg6.status, 409);
    assert.equal(reg6.json.error?.code, 'DEVICE_LIMIT_EXCEEDED');

    // Revoking dev1 creates monotonic CRL entry & blocks refresh
    const del1 = await harness.api('DELETE', `/api/v1/devices/${dev1Id}`, 'alice-sub');
    assert.equal(del1.status, 200);
    assert.equal(del1.json.data?.status, 'REVOKED');
    assert.equal(del1.json.data?.crlEpoch, 2);

    const refreshRevoked = await harness.api(
      'POST',
      '/api/v1/devices/cert/refresh',
      'alice-sub',
      { deviceId: dev1Id },
    );
    assert.equal(refreshRevoked.status, 403);
    assert.equal(refreshRevoked.json.error?.code, 'DEVICE_REVOKED');

    // Withdrawing Alice's consent cascades revocation to remaining 4 active devices
    const withdraw = await harness.api('PUT', '/api/v1/me/communication-consent', 'alice-sub', {
      privacyNoticeAccepted: false,
      bluetoothEnabled: false,
      relayEnabled: false,
    });
    assert.equal(withdraw.status, 200);

    const crlRes = await harness.api('GET', '/api/v1/devices/revocations', 'bob-sub');
    assert.equal(crlRes.status, 200);
    const crl = crlRes.json.data as unknown as Parameters<typeof verifySignedCrlBundle>[0];
    assert.equal(crl.revokedDevices.length, 5);
    assert.equal(crl.crlEpoch, 6);

    // Fresh CRL passes verification; stale (>72h) or rollback epoch fails closed
    verifySignedCrlBundle(crl, caPem, { now: nowRef.now, minEpoch: 2 });
    assert.throws(
      () =>
        verifySignedCrlBundle(crl, caPem, {
          now: new Date(nowRef.now.getTime() + 73 * 3600 * 1000),
        }),
      (err: unknown) => err instanceof AppError && err.code === 'CRL_STALE',
    );
    assert.throws(
      () => verifySignedCrlBundle(crl, caPem, { now: nowRef.now, minEpoch: 99 }),
      (err: unknown) => err instanceof AppError && err.code === 'CRL_EPOCH_ROLLBACK',
    );
    assert.throws(
      () =>
        verifyOpCertToken(refreshed.json.data?.opcertToken as string, caPem, {
          now: nowRef.now,
          revokedDeviceIds: new Set(crl.revokedDevices.map((d) => d.deviceId)),
        }),
      (err: unknown) => err instanceof AppError && err.code === 'OPCERT_REVOKED',
    );
    void bob;
  } finally {
    await harness.close();
  }
});

test('Organisation intake isolation, ORG_ADMIN non-privilege, scoped recipient discovery, and encrypted packet sync/decrypt', async () => {
  const nowRef = { now: new Date('2026-12-17T12:00:00.000Z') };
  const harness = await startHarness({ nowRef });
  try {
    const approvedOrg = seedOrg(harness.store, 'North Shelter Org', 'APPROVED');
    const pendingOrg = seedOrg(harness.store, 'Pending Relief Org', 'PENDING');

    const resident = seedProfile(harness.store, { subject: 'res-1', role: 'RESIDENT' });
    const assignedResponder = seedProfile(harness.store, {
      subject: 'resp-assigned',
      role: 'RESPONDER',
      organisationId: approvedOrg.id,
    });
    const unassignedResponder = seedProfile(harness.store, {
      subject: 'resp-unassigned',
      role: 'RESPONDER',
      organisationId: approvedOrg.id,
    });
    const orgAdmin = seedProfile(harness.store, {
      subject: 'org-admin',
      role: 'ORG_ADMIN',
      organisationId: approvedOrg.id,
    });
    const relayUser = seedProfile(harness.store, { subject: 'relay-user', role: 'RESIDENT' });
    const pendingOrgAdmin = seedProfile(harness.store, {
      subject: 'pending-admin',
      role: 'ORG_ADMIN',
      organisationId: pendingOrg.id,
    });

    // Enable consent for participants
    for (const subj of ['res-1', 'resp-assigned', 'resp-unassigned', 'org-admin', 'relay-user', 'pending-admin']) {
      const r = await harness.api('PUT', '/api/v1/me/communication-consent', subj, {
        privacyNoticeAccepted: true,
        bluetoothEnabled: true,
        relayEnabled: true,
      });
      assert.equal(r.status, 200);
    }

    // Register devices
    const resKeys = generateTestDeviceKeyMaterial();
    const resReg = await harness.api('POST', '/api/v1/devices/register', 'res-1', {
      deviceLabel: 'Resident Phone',
      identityPublicKey: resKeys.identityPublicKey,
      encryptionPublicKey: resKeys.encryptionPublicKey,
    });
    const respKeys = generateTestDeviceKeyMaterial();
    const respReg = await harness.api('POST', '/api/v1/devices/register', 'resp-assigned', {
      deviceLabel: 'Assigned Responder Phone',
      identityPublicKey: respKeys.identityPublicKey,
      encryptionPublicKey: respKeys.encryptionPublicKey,
    });
    const unassignedKeys = generateTestDeviceKeyMaterial();
    const unassignedReg = await harness.api('POST', '/api/v1/devices/register', 'resp-unassigned', {
      deviceLabel: 'Unassigned Intake Tablet',
      identityPublicKey: unassignedKeys.identityPublicKey,
      encryptionPublicKey: unassignedKeys.encryptionPublicKey,
    });
    const adminKeys = generateTestDeviceKeyMaterial();
    const adminReg = await harness.api('POST', '/api/v1/devices/register', 'org-admin', {
      deviceLabel: 'Org Admin Phone (Unenrolled)',
      identityPublicKey: adminKeys.identityPublicKey,
      encryptionPublicKey: adminKeys.encryptionPublicKey,
    });

    const unassignedDeviceId = unassignedReg.json.data?.deviceId as string;
    const adminDeviceId = adminReg.json.data?.deviceId as string;

    // Pending org cannot enrol intake devices
    const pendingEnrol = await harness.api(
      'POST',
      `/api/v1/organisations/${pendingOrg.id}/intake-devices`,
      'pending-admin',
      { deviceKeyId: unassignedDeviceId },
    );
    assert.equal(pendingEnrol.status, 403);
    assert.equal(pendingEnrol.json.error?.code, 'ORGANISATION_NOT_APPROVED');

    // Enrol unassignedResponder's tablet as approved org's explicit intake device
    // NOTE: orgAdmin's own phone is intentionally NOT enrolled!
    const enrolOk = await harness.api(
      'POST',
      `/api/v1/organisations/${approvedOrg.id}/intake-devices`,
      'org-admin',
      { deviceKeyId: unassignedDeviceId, label: 'Night Shift Intake Tablet' },
    );
    assert.equal(enrolOk.status, 201);

    // 1. Scoped Recipient Discovery WITHOUT assignment -> APPROVED_ORG_FALLBACK (ONLY intake tablet, NEVER arbitrary responders!)
    const fallbackDisc = await harness.api('GET', '/api/v1/devices/recipients/assigned', 'res-1');
    assert.equal(fallbackDisc.status, 200);
    assert.equal(fallbackDisc.json.data?.discoveryMode, 'APPROVED_ORG_FALLBACK');
    const fallbackRecipients = fallbackDisc.json.data?.recipients as Array<Record<string, unknown>>;
    assert.equal(fallbackRecipients.length, 1);
    assert.equal(fallbackRecipients[0]?.targetType, 'ORG_INTAKE_DEVICE');
    assert.equal(fallbackRecipients[0]?.deviceKeyId, unassignedDeviceId);

    // Verify CA bundle signature over recipient discovery response
    const caPem = await harness.signer!.getPublicKeyPem();
    const { bundleSignature: sig1, ...unsignedFallback } = fallbackDisc.json.data!;
    assert.equal(verifyKeyBundlePayload(unsignedFallback, sig1 as string, caPem), true);

    // 2. Now assign assignedResponder to resident's help request -> discovery shifts to ASSIGNED_RESPONDER
    const reqId = crypto.randomUUID();
    harness.store.helpRequests.set(reqId, { id: reqId, residentId: resident.id });
    harness.store.assignments.push({
      id: crypto.randomUUID(),
      requestId: reqId,
      organisationId: null,
      responderId: assignedResponder.id,
      assignmentStatus: 'ACCEPTED',
    });

    const assignedDisc = await harness.api('GET', '/api/v1/devices/recipients/assigned', 'res-1');
    assert.equal(assignedDisc.status, 200);
    assert.equal(assignedDisc.json.data?.discoveryMode, 'ASSIGNED_RESPONDER');
    const assignedRecipients = assignedDisc.json.data?.recipients as Array<Record<string, unknown>>;
    assert.equal(assignedRecipients.length, 1);
    assert.equal(assignedRecipients[0]?.targetType, 'RESPONDER_DEVICE');
    assert.equal(assignedRecipients[0]?.deviceKeyId, respReg.json.data?.deviceId);

    // 3. Resident seals an offline message targeted to approvedOrg's intake tablet
    const caKeysRes = await harness.api('GET', '/api/v1/devices/ca-keys', 'res-1');
    assert.equal(caKeysRes.status, 200);
    const serverRoutingPub = caKeysRes.json.data?.serverRoutingPublicKey as string;
    assert.ok(serverRoutingPub);

    const packetId = crypto.randomUUID();
    const packet = sealAndSignOfflinePacket({
      packetId,
      senderDeviceId: resReg.json.data?.deviceId as string,
      senderOpCertToken: resReg.json.data?.opcertToken as string,
      senderEd25519PrivateSeed: resKeys.identityPrivateSeed,
      targetType: 'ORGANISATION_INTAKE',
      targetUserId: null,
      targetOrganisationId: approvedOrg.id,
      recipients: [
        {
          deviceKeyId: unassignedDeviceId,
          encryptionPublicKey: unassignedKeys.encryptionPublicKey,
        },
      ],
      serverRoutingPublicKey: serverRoutingPub,
      createdAt: nowRef.now,
      ttlHours: 24,
      message: {
        version: 1,
        packetId,
        messageType: 'EMERGENCY_HELP_REQUEST',
        category: 'HEATING_SHELTER',
        approximateLocation: 'Oak Street Block 4',
        body: 'Heating outage with elderly resident indoors.',
        createdAt: nowRef.now.toISOString(),
      },
    });

    // Relay user uploads via RELAY role (cannot read sealedEnvelope or serverRoutingBox!)
    assert.equal(packet.sealedEnvelope.includes('Heating outage'), false);
    assert.throws(() =>
      openServerRoutingBox(
        packet.serverRoutingBox,
        generateX25519KeyPair().privateKeyBase64Url,
        packet.envelopeSha256,
      ),
    );

    const syncRes = await harness.api('POST', '/api/v1/sync/offline-packets', 'relay-user', {
      uploadRole: 'RELAY',
      packets: [
        {
          packetId: packet.packetId,
          protocolVersion: 1,
          routingHintEpoch: packet.routingHintEpoch,
          recipientKeyMatchTag: packet.recipientKeyMatchTag,
          sealedEnvelope: packet.sealedEnvelope,
          serverRoutingBox: packet.serverRoutingBox,
          hopCount: 2,
          clientCreatedAt: packet.clientCreatedAt,
          expiresAt: packet.expiresAt,
        },
      ],
    });
    assert.equal(syncRes.status, 200);
    const syncOutcomes = syncRes.json.data?.results as Array<Record<string, unknown>>;
    assert.equal(syncOutcomes[0]?.outcome, 'ACCEPTED_SYNCED');
    assert.equal(syncOutcomes[0]?.status, 'SYNCED');

    // Duplicate packetId sync is idempotent
    const dupSyncRes = await harness.api('POST', '/api/v1/sync/offline-packets', 'relay-user', {
      uploadRole: 'RELAY',
      packets: [
        {
          packetId: packet.packetId,
          protocolVersion: 1,
          routingHintEpoch: packet.routingHintEpoch,
          recipientKeyMatchTag: packet.recipientKeyMatchTag,
          sealedEnvelope: packet.sealedEnvelope,
          serverRoutingBox: packet.serverRoutingBox,
          hopCount: 3,
          clientCreatedAt: packet.clientCreatedAt,
          expiresAt: packet.expiresAt,
        },
      ],
    });
    assert.equal(dupSyncRes.status, 200);
    assert.equal(
      (dupSyncRes.json.data?.results as Array<Record<string, unknown>>)[0]?.outcome,
      'DUPLICATE_ALREADY_SYNCED',
    );

    // 4. ORG_ADMIN alone WITHOUT enrolled intake device CANNOT fetch or decrypt org packets!
    const adminFetch = await harness.api('GET', '/api/v1/sync/offline-packets', 'org-admin');
    assert.equal(adminFetch.status, 403);
    assert.equal(adminFetch.json.error?.code, 'INTAKE_DEVICE_REQUIRED');

    const crlRes = await harness.api('GET', '/api/v1/devices/revocations', 'resp-unassigned');
    const crl = crlRes.json.data as unknown as Parameters<typeof verifySignedCrlBundle>[0];

    // Cryptographically, ORG_ADMIN's unenrolled key fails decryption
    assert.throws(
      () =>
        decryptAndVerifyOfflinePacket({
          sealedEnvelopeBase64Url: packet.sealedEnvelope,
          recipientEncryptionPublicKey: adminKeys.encryptionPublicKey,
          recipientEncryptionPrivateKey: adminKeys.encryptionPrivateRaw,
          caPublicKeyPem: caPem,
          signedCrlBundle: crl,
          now: nowRef.now,
        }),
      /NOT_AUTHORIZED_RECIPIENT|not an authorised recipient/i,
    );

    // 5. Enrolled intake tablet fetches & decrypts packet cleanly
    const intakeFetch = await harness.api(
      `GET`,
      `/api/v1/sync/offline-packets?deviceKeyId=${unassignedDeviceId}`,
      'resp-unassigned',
    );
    assert.equal(intakeFetch.status, 200);
    const fetchedPackets = intakeFetch.json.data?.packets as Array<Record<string, unknown>>;
    assert.equal(fetchedPackets.length, 1);
    assert.equal(fetchedPackets[0]?.syncedByProfileId, undefined); // Relay identity never leaked to recipient

    const decrypted = decryptAndVerifyOfflinePacket({
      sealedEnvelopeBase64Url: fetchedPackets[0]?.sealedEnvelope as string,
      recipientEncryptionPublicKey: unassignedKeys.encryptionPublicKey,
      recipientEncryptionPrivateKey: unassignedKeys.encryptionPrivateRaw,
      caPublicKeyPem: caPem,
      signedCrlBundle: crl,
      now: nowRef.now,
    });
    assert.equal(decrypted.senderUserId, resident.id);
    assert.equal(decrypted.message.body, 'Heating outage with elderly resident indoors.');

    // Unenrolled ORG_ADMIN cannot ACK org packet even if guessing packetId
    const adminAck = await harness.api('POST', '/api/v1/sync/offline-acks', 'org-admin', {
      acks: [
        {
          packetId: packet.packetId,
          recipientDeviceKeyId: adminDeviceId,
          ackedAtClient: nowRef.now.toISOString(),
        },
      ],
    });
    assert.equal(adminAck.status, 403);

    // Enrolled intake device ACKs packet -> transitions SYNCED -> RECIPIENT_ACKED
    const ackRes = await harness.api('POST', '/api/v1/sync/offline-acks', 'resp-unassigned', {
      acks: [
        {
          packetId: packet.packetId,
          recipientDeviceKeyId: unassignedDeviceId,
          ackedAtClient: nowRef.now.toISOString(),
        },
      ],
    });
    assert.equal(ackRes.status, 200);
    assert.equal(
      (ackRes.json.data?.results as Array<Record<string, unknown>>)[0]?.status,
      'RECIPIENT_ACKED',
    );

    // Removing intake device revokes access immediately
    const removeIntake = await harness.api(
      'DELETE',
      `/api/v1/organisations/${approvedOrg.id}/intake-devices/${unassignedDeviceId}`,
      'org-admin',
    );
    assert.equal(removeIntake.status, 200);
    assert.equal(removeIntake.json.data?.status, 'REVOKED');

    const keysAfterRemove = await harness.api(
      'GET',
      `/api/v1/devices/organisations/intake-keys?organisationId=${approvedOrg.id}`,
      'res-1',
    );
    assert.equal(keysAfterRemove.status, 200);
    assert.equal((keysAfterRemove.json.data?.intakeDevices as unknown[]).length, 0);

    void orgAdmin;
    void relayUser;
    void respKeys;
  } finally {
    await harness.close();
  }
});

test('Cryptographic security checks: tamper, replay, expired packet, CRL revoked sender, and deterministic DER/OPCert vectors', async () => {
  const now = new Date('2026-12-17T12:00:00.000Z');
  const signer = new EphemeralTestCertificateSigner({ nodeEnv: 'test' });
  const caPem = await signer.getPublicKeyPem();
  const routingPair = generateX25519KeyPair();

  const sender = generateTestDeviceKeyMaterial();
  const recipient = generateTestDeviceKeyMaterial();

  // Verify raw 32-byte <-> DER SPKI/PKCS8 interop roundtrips cleanly (Tink _RAW parity)
  const edPubObj = rawEd25519PublicToKeyObject(Buffer.from(sender.identityPublicKey, 'base64url'));
  const edPrivObj = rawEd25519PrivateToKeyObject(
    Buffer.from(sender.identityPrivateSeed, 'base64url'),
  );
  assert.equal(
    spkiDerToRaw32(edPubObj.export({ format: 'der', type: 'spki' })).toString('base64url'),
    sender.identityPublicKey,
  );
  assert.equal(
    pkcs8DerToRaw32(edPrivObj.export({ format: 'der', type: 'pkcs8' })).toString('base64url'),
    sender.identityPrivateSeed,
  );
  const xPubObj = rawX25519PublicToKeyObject(Buffer.from(recipient.encryptionPublicKey, 'base64url'));
  const xPrivObj = rawX25519PrivateToKeyObject(
    Buffer.from(recipient.encryptionPrivateRaw, 'base64url'),
  );
  assert.equal(
    spkiDerToRaw32(xPubObj.export({ format: 'der', type: 'spki' })).toString('base64url'),
    recipient.encryptionPublicKey,
  );
  assert.equal(
    pkcs8DerToRaw32(xPrivObj.export({ format: 'der', type: 'pkcs8' })).toString('base64url'),
    recipient.encryptionPrivateRaw,
  );

  // Use service to register sender and mint real OPCert + fresh CRL
  const store = new InMemoryOfflineStore();
  const db: DatabaseService = {
    isConfigured: () => true,
    checkReadiness: async () => ({
      configured: true,
      reachable: true,
      state: 'connected',
      message: 'ok',
    }),
    getClient: () => store.createPrismaClientDouble(),
    disconnect: async () => undefined,
  };
  const svc = createOfflineMessagingService(db, {
    signer,
    routingPrivateKeyBase64Url: routingPair.privateKeyBase64Url,
    nowProvider: () => now,
  });

  const senderUser = seedProfile(store, { subject: 's1', role: 'RESIDENT' });
  const actor = {
    id: senderUser.id,
    displayName: senderUser.displayName,
    role: 'RESIDENT' as const,
    accountStatus: 'ACTIVE' as const,
    organisationId: null,
    organisationApprovalStatus: null,
  };
  await svc.updateCommunicationConsent(actor, {
    privacyNoticeVersion: '2026-12-v1',
    privacyNoticeAccepted: true,
    bluetoothEnabled: true,
    relayEnabled: true,
  });
  const certView = await svc.registerDevice(actor, {
    deviceLabel: 'Vector Phone',
    platform: 'ANDROID',
    identityPublicKey: sender.identityPublicKey,
    encryptionPublicKey: sender.encryptionPublicKey,
    keyVersion: 1,
  });

  // Deterministic OPCert binary header check
  const rawToken = Buffer.from(certView.opcertToken, 'base64url');
  assert.equal(rawToken.subarray(0, 4).toString('ascii'), 'WSPC');
  const parsedBody = parseOpCertBody(rawToken.subarray(0, rawToken.length - 64));
  assert.equal(parsedBody.userId, senderUser.id);
  assert.equal(parsedBody.deviceId, certView.deviceId);

  const crl = await svc.getSignedRevocations();

  const packetId = crypto.randomUUID();
  const pkt1 = sealAndSignOfflinePacket({
    packetId,
    senderDeviceId: certView.deviceId,
    senderOpCertToken: certView.opcertToken,
    senderEd25519PrivateSeed: sender.identityPrivateSeed,
    targetType: 'RESPONDER_USER',
    targetUserId: crypto.randomUUID(),
    targetOrganisationId: null,
    recipients: [
      {
        deviceKeyId: crypto.randomUUID(),
        encryptionPublicKey: recipient.encryptionPublicKey,
      },
    ],
    serverRoutingPublicKey: routingPair.publicKeyBase64Url,
    createdAt: now,
    ttlHours: 12,
    message: {
      version: 1,
      packetId,
      messageType: 'STATUS_NOTE',
      body: 'Road blocked by ice near bridge.',
      createdAt: now.toISOString(),
    },
  });

  // Different packet/second encryption to same recipient produces completely different recipientKeyMatchTag (unlinkability)
  const pkt2 = sealAndSignOfflinePacket({
    packetId: crypto.randomUUID(),
    senderDeviceId: certView.deviceId,
    senderOpCertToken: certView.opcertToken,
    senderEd25519PrivateSeed: sender.identityPrivateSeed,
    targetType: 'RESPONDER_USER',
    targetUserId: crypto.randomUUID(),
    targetOrganisationId: null,
    recipients: [
      {
        deviceKeyId: crypto.randomUUID(),
        encryptionPublicKey: recipient.encryptionPublicKey,
      },
    ],
    serverRoutingPublicKey: routingPair.publicKeyBase64Url,
    createdAt: now,
    ttlHours: 12,
    message: {
      version: 1,
      packetId: pkt1.packetId,
      messageType: 'STATUS_NOTE',
      body: 'Different packet.',
      createdAt: now.toISOString(),
    },
  });
  assert.notEqual(pkt1.recipientKeyMatchTag, pkt2.recipientKeyMatchTag);

  // Tamper sealedEnvelope last byte -> AEAD / CEK check fails closed
  const envBytes = Buffer.from(pkt1.sealedEnvelope, 'base64url');
  envBytes[envBytes.length - 1] ^= 0xff;
  assert.throws(
    () =>
      decryptAndVerifyOfflinePacket({
        sealedEnvelopeBase64Url: envBytes.toString('base64url'),
        recipientEncryptionPublicKey: recipient.encryptionPublicKey,
        recipientEncryptionPrivateKey: recipient.encryptionPrivateRaw,
        caPublicKeyPem: caPem,
        signedCrlBundle: crl,
        now,
      }),
    (err: unknown) => err instanceof AppError && err.code === 'CEK_UNWRAP_FAILED',
  );

  // Replay cache blocks second decryption of same packetId
  const seen = new Set<string>();
  const ok = decryptAndVerifyOfflinePacket({
    sealedEnvelopeBase64Url: pkt1.sealedEnvelope,
    recipientEncryptionPublicKey: recipient.encryptionPublicKey,
    recipientEncryptionPrivateKey: recipient.encryptionPrivateRaw,
    caPublicKeyPem: caPem,
    signedCrlBundle: crl,
    seenPacketIds: seen,
    now,
  });
  assert.equal(ok.message.body, 'Road blocked by ice near bridge.');
  assert.throws(
    () =>
      decryptAndVerifyOfflinePacket({
        sealedEnvelopeBase64Url: pkt1.sealedEnvelope,
        recipientEncryptionPublicKey: recipient.encryptionPublicKey,
        recipientEncryptionPrivateKey: recipient.encryptionPrivateRaw,
        caPublicKeyPem: caPem,
        signedCrlBundle: crl,
        seenPacketIds: seen,
        now,
      }),
    (err: unknown) => err instanceof AppError && err.code === 'PACKET_REPLAY_DETECTED',
  );

  // Expired packet fails closed
  assert.throws(
    () =>
      decryptAndVerifyOfflinePacket({
        sealedEnvelopeBase64Url: pkt1.sealedEnvelope,
        recipientEncryptionPublicKey: recipient.encryptionPublicKey,
        recipientEncryptionPrivateKey: recipient.encryptionPrivateRaw,
        caPublicKeyPem: caPem,
        signedCrlBundle: crl,
        now: new Date(now.getTime() + 13 * 3600 * 1000),
      }),
    (err: unknown) => err instanceof AppError && err.code === 'PACKET_EXPIRED',
  );

  // Retention purge expires and deletes stale packets cleanly
  const respUser = seedProfile(store, { subject: 'r1', role: 'RESPONDER' });
  await svc.syncOfflinePackets(actor, {
    uploadRole: 'SENDER',
    packets: [
      {
        packetId: pkt1.packetId,
        protocolVersion: 1,
        routingHintEpoch: computeRoutingEpoch(now),
        recipientKeyMatchTag: pkt1.recipientKeyMatchTag,
        sealedEnvelope: pkt1.sealedEnvelope,
        serverRoutingBox: pkt1.serverRoutingBox,
        hopCount: 0,
        clientCreatedAt: pkt1.clientCreatedAt,
        expiresAt: pkt1.expiresAt,
      },
    ],
  });
  // Update targetUserId to real active responder before re-testing expiry purge on stored row
  const storedPkt = store.packets.get(pkt1.packetId);
  if (!storedPkt) {
    // Re-sync with active responder targetUserId
    const activeTargetPkt = sealAndSignOfflinePacket({
      packetId: pkt1.packetId,
      senderDeviceId: certView.deviceId,
      senderOpCertToken: certView.opcertToken,
      senderEd25519PrivateSeed: sender.identityPrivateSeed,
      targetType: 'RESPONDER_USER',
      targetUserId: respUser.id,
      targetOrganisationId: null,
      recipients: [
        {
          deviceKeyId: crypto.randomUUID(),
          encryptionPublicKey: recipient.encryptionPublicKey,
        },
      ],
      serverRoutingPublicKey: routingPair.publicKeyBase64Url,
      createdAt: now,
      ttlHours: 12,
      message: {
        version: 1,
        packetId: pkt1.packetId,
        messageType: 'STATUS_NOTE',
        body: 'Purge check',
        createdAt: now.toISOString(),
      },
    });
    await svc.syncOfflinePackets(actor, {
      uploadRole: 'SENDER',
      packets: [
        {
          packetId: activeTargetPkt.packetId,
          protocolVersion: 1,
          routingHintEpoch: activeTargetPkt.routingHintEpoch,
          recipientKeyMatchTag: activeTargetPkt.recipientKeyMatchTag,
          sealedEnvelope: activeTargetPkt.sealedEnvelope,
          serverRoutingBox: activeTargetPkt.serverRoutingBox,
          hopCount: 0,
          clientCreatedAt: activeTargetPkt.clientCreatedAt,
          expiresAt: activeTargetPkt.expiresAt,
        },
      ],
    });
  }
  const after13h = await svc.purgeExpiredOfflineData({
    now: new Date(now.getTime() + 13 * 3600 * 1000),
    retentionHoursAfterExpiry: 168,
  });
  assert.equal(after13h.markedExpiredCount, 1);
  assert.equal(after13h.purgedPacketCount, 0);
  assert.equal(store.packets.get(pkt1.packetId)?.status, 'EXPIRED');

  const after10Days = await svc.purgeExpiredOfflineData({
    now: new Date(now.getTime() + 240 * 3600 * 1000),
    retentionHoursAfterExpiry: 168,
  });
  assert.equal(after10Days.purgedPacketCount, 1);
  assert.equal(store.packets.size, 0);
});

test('SQL migration structure is additive-only and logger redacts offline secrets', () => {
  const migrationPath = path.resolve(
    process.cwd(),
    'prisma',
    'migrations',
    '20261217120000_offline_bluetooth_phase1',
    'migration.sql',
  );
  assert.equal(fs.existsSync(migrationPath), true);
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN|TYPE|INDEX)\b/i);
  for (const table of [
    'communication_consents',
    'device_keys',
    'organisation_intake_devices',
    'offline_revocations',
    'offline_message_packets',
    'offline_delivery_acks',
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE "${table}"`));
  }
  assert.match(sql, /communication_consents_relay_requires_bt_check/);
  assert.match(sql, /offline_message_packets_target_check/);

  const sanitized = sanitizeForLog({
    offlineCaPrivateKey: '-----BEGIN PRIVATE KEY-----\nSECRET_KEY_MATERIAL\n-----END PRIVATE KEY-----',
    sealedEnvelope: 'very-sensitive-base64',
    line: 'OFFLINE_CA_PRIVATE_KEY="abc123" OFFLINE_SERVER_ROUTING_PRIVATE_KEY=xyz',
  }) as Record<string, unknown>;
  assert.equal(sanitized.offlineCaPrivateKey, '[REDACTED]');
  assert.equal(sanitized.sealedEnvelope, '[REDACTED]');
  assert.equal(String(sanitized.line).includes('abc123'), false);
  assert.equal(String(sanitized.line).includes('xyz'), false);
});
