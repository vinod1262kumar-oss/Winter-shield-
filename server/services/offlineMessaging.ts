import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import {
  CURRENT_PRIVACY_NOTICE_VERSION,
  MAX_ACTIVE_DEVICES_PER_PROFILE,
  MAX_PACKET_ENVELOPE_BYTES,
  OFFLINE_PACKET_MAX_TTL_HOURS,
  OPCERT_TTL_HOURS,
  type CommunicationConsentView,
  type DeviceCertificateView,
  type EnrolIntakeDeviceInput,
  type GetOfflinePacketsQuery,
  type OfflineDeliveryAckBatchInput,
  type PacketSyncStatus,
  type ProfileRole,
  type RefreshDeviceCertInput,
  type RegisterDeviceInput,
  type SyncOfflinePacketsInput,
  type UpdateCommunicationConsentInput,
} from '../../shared/schemas.ts';
import type { EnvConfig } from '../config/env.ts';
import type { AuthenticatedActor } from '../middleware/authenticate.ts';
import { AppError } from '../middleware/errorHandler.ts';
import type { DatabaseService } from './database.ts';
import {
  buildSignedCrlBundle,
  createOfflineCertificateSigner,
  issueSignedOpCertToken,
  type OfflineCertificateSigner,
  type SignedCrlBundle,
  signKeyBundlePayload,
} from './offlineCerts.ts';
import {
  assertValidDeviceKeyPairBase64Url,
  computeKeyFingerprint,
  deriveX25519PublicBase64Url,
  openServerRoutingBox,
} from './offlineCrypto.ts';

const MAX_ACTIVE_PACKETS_PER_TARGET = 200;

function requireDbClient(database: DatabaseService): PrismaClient {
  const client = database.getClient();
  if (!client) {
    throw new AppError(
      503,
      'DATABASE_UNAVAILABLE',
      'Database service is not configured for this operation.',
    );
  }
  return client;
}

export interface OfflineMessagingOptions {
  env?: EnvConfig;
  signer?: OfflineCertificateSigner | null;
  routingPrivateKeyBase64Url?: string | null;
  nowProvider?: () => Date;
}

export interface DiscoveredRecipientKey {
  targetType: 'RESPONDER_DEVICE' | 'ORG_INTAKE_DEVICE';
  recipientId: string;
  organisationId: string | null;
  organisationName: string | null;
  label: string;
  deviceKeyId: string;
  identityPublicKey: string;
  encryptionPublicKey: string;
  keyFingerprint: string;
  keyVersion: number;
  certSerial: string;
  certExpiresAt: string;
  opcertToken: string;
}

export interface ScopedRecipientDiscoveryResult {
  discoveryMode: 'ASSIGNED_RESPONDER' | 'APPROVED_ORG_FALLBACK' | 'NONE_AVAILABLE';
  caKeyId: string;
  issuedAt: string;
  recipients: DiscoveredRecipientKey[];
  bundleSignature: string;
}

export interface SyncPacketOutcome {
  packetId: string;
  status: PacketSyncStatus;
  outcome:
    | 'ACCEPTED_SYNCED'
    | 'DUPLICATE_ALREADY_SYNCED'
    | 'REJECTED_EXPIRED'
    | 'REJECTED_INVALID'
    | 'REJECTED_CONFLICT'
    | 'REJECTED_QUOTA';
  reason?: string;
}

export function createOfflineMessagingService(
  database: DatabaseService,
  options?: OfflineMessagingOptions,
) {
  const nowFn = options?.nowProvider ?? (() => new Date());
  const signer =
    options?.signer !== undefined
      ? options.signer
      : options?.env
        ? createOfflineCertificateSigner(options.env)
        : null;
  const routingPrivateKeyBase64Url =
    options?.routingPrivateKeyBase64Url !== undefined
      ? options.routingPrivateKeyBase64Url
      : (options?.env?.offlineRouting.privateKeyBase64Url ?? null);

  function requireSigner(): OfflineCertificateSigner {
    if (!signer) {
      throw new AppError(
        503,
        'OFFLINE_CA_UNAVAILABLE',
        options?.env?.offlineCa.misconfigurationReason ??
          'Offline Certificate Authority signer is not configured; failing closed.',
      );
    }
    return signer;
  }

  function requireRoutingPrivateKey(): string {
    if (!routingPrivateKeyBase64Url) {
      throw new AppError(
        503,
        'OFFLINE_ROUTING_UNAVAILABLE',
        'Server offline routing decryption key is not configured; failing closed.',
      );
    }
    return routingPrivateKeyBase64Url;
  }

  async function requireActiveCommunicationConsent(
    client: PrismaClient,
    profileId: string,
    opts?: { requireRelay?: boolean },
  ) {
    const consent = await client.communicationConsent.findUnique({
      where: { profileId },
    });

    if (!consent || !consent.privacyNoticeAccepted || !consent.bluetoothEnabled) {
      throw new AppError(
        403,
        'COMMUNICATION_CONSENT_REQUIRED',
        'Explicit privacy notice and Bluetooth communication consent are required before using offline features.',
      );
    }
    if (opts?.requireRelay && !consent.relayEnabled) {
      throw new AppError(
        403,
        'RELAY_CONSENT_REQUIRED',
        'Explicit store-and-forward relay consent is required to upload relayed packets.',
      );
    }
    return consent;
  }

  async function getNextCrlEpoch(tx: PrismaClient): Promise<number> {
    const latest = await tx.offlineRevocation.findFirst({
      orderBy: { crlEpoch: 'desc' },
      select: { crlEpoch: true },
    });
    const currentMax = latest?.crlEpoch ?? 1;
    return Math.max(1, currentMax) + 1;
  }

  async function buildDeviceCertView(
    caSigner: OfflineCertificateSigner,
    device: {
      id: string;
      profileId: string;
      deviceLabel: string;
      platform: string;
      status: 'ACTIVE' | 'REVOKED';
      keyVersion: number;
      keyFingerprint: string;
      identityPublicKey: string;
      encryptionPublicKey: string;
      certSerial: string;
      certIssuedAt: Date;
      certExpiresAt: Date;
      lastRefreshedAt: Date;
    },
    claimsContext: {
      role: ProfileRole;
      organisationId: string | null;
      relayAuthorized: boolean;
      intakeAuthorized: boolean;
    },
  ): Promise<DeviceCertificateView> {
    const opcertToken = await issueSignedOpCertToken(caSigner, {
      certSerial: device.certSerial,
      deviceId: device.id,
      userId: device.profileId,
      role: claimsContext.role,
      organisationId: claimsContext.organisationId,
      relayAuthorized: claimsContext.relayAuthorized,
      intakeAuthorized: claimsContext.intakeAuthorized,
      identityPublicKey: device.identityPublicKey,
      encryptionPublicKey: device.encryptionPublicKey,
      issuedAt: device.certIssuedAt,
      expiresAt: device.certExpiresAt,
    });

    return {
      deviceId: device.id,
      deviceKeyId: device.id,
      deviceLabel: device.deviceLabel,
      platform: device.platform,
      status: device.status,
      keyVersion: device.keyVersion,
      keyFingerprint: device.keyFingerprint,
      identityPublicKey: device.identityPublicKey,
      encryptionPublicKey: device.encryptionPublicKey,
      certSerial: device.certSerial,
      certIssuedAt: device.certIssuedAt.toISOString(),
      certExpiresAt: device.certExpiresAt.toISOString(),
      lastRefreshedAt: device.lastRefreshedAt.toISOString(),
      caKeyId: caSigner.keyId,
      opcertToken,
      relayAuthorized: claimsContext.relayAuthorized,
      intakeAuthorized: claimsContext.intakeAuthorized,
    };
  }

  return {
    async getCommunicationConsent(actor: AuthenticatedActor): Promise<CommunicationConsentView> {
      const client = requireDbClient(database);
      const consent = await client.communicationConsent.findUnique({
        where: { profileId: actor.id },
      });

      if (!consent) {
        return {
          profileId: actor.id,
          consentVersion: CURRENT_PRIVACY_NOTICE_VERSION,
          privacyNoticeAccepted: false,
          bluetoothEnabled: false,
          relayEnabled: false,
          acceptedAt: null,
          revokedAt: null,
          updatedAt: nowFn().toISOString(),
        };
      }

      return {
        profileId: consent.profileId,
        consentVersion: consent.consentVersion,
        privacyNoticeAccepted: consent.privacyNoticeAccepted,
        bluetoothEnabled: consent.bluetoothEnabled,
        relayEnabled: consent.relayEnabled,
        acceptedAt: consent.acceptedAt ? consent.acceptedAt.toISOString() : null,
        revokedAt: consent.revokedAt ? consent.revokedAt.toISOString() : null,
        updatedAt: consent.updatedAt.toISOString(),
      };
    },

    async updateCommunicationConsent(
      actor: AuthenticatedActor,
      input: UpdateCommunicationConsentInput,
    ): Promise<CommunicationConsentView> {
      const client = requireDbClient(database);
      const now = nowFn();
      const consentActive = input.privacyNoticeAccepted && input.bluetoothEnabled;

      const updated = await client.$transaction(async (tx) => {
        const txClient = tx as unknown as PrismaClient;
        const existing = await txClient.communicationConsent.findUnique({
          where: { profileId: actor.id },
        });

        const nextRecord = existing
          ? await txClient.communicationConsent.update({
              where: { profileId: actor.id },
              data: {
                consentVersion: input.privacyNoticeVersion,
                privacyNoticeAccepted: input.privacyNoticeAccepted,
                bluetoothEnabled: input.bluetoothEnabled,
                relayEnabled: input.relayEnabled,
                acceptedAt: consentActive ? (existing.acceptedAt ?? now) : existing.acceptedAt,
                revokedAt: consentActive ? null : now,
              },
            })
          : await txClient.communicationConsent.create({
              data: {
                profileId: actor.id,
                consentVersion: input.privacyNoticeVersion,
                privacyNoticeAccepted: input.privacyNoticeAccepted,
                bluetoothEnabled: input.bluetoothEnabled,
                relayEnabled: input.relayEnabled,
                acceptedAt: consentActive ? now : null,
                revokedAt: consentActive ? null : now,
              },
            });

        let revokedDeviceCount = 0;
        if (!consentActive) {
          const activeDevices = await txClient.deviceKey.findMany({
            where: { profileId: actor.id, status: 'ACTIVE' },
          });
          if (activeDevices.length > 0) {
            let epoch = await getNextCrlEpoch(txClient);
            for (const dev of activeDevices) {
              await txClient.deviceKey.update({
                where: { id: dev.id },
                data: {
                  status: 'REVOKED',
                  revokedAt: now,
                  revocationReason: 'CONSENT_REVOKED',
                },
              });
              await txClient.organisationIntakeDevice.updateMany({
                where: { deviceKeyId: dev.id, status: 'ACTIVE' },
                data: {
                  status: 'REVOKED',
                  revokedAt: now,
                  revokedById: actor.id,
                },
              });
              await txClient.offlineRevocation.create({
                data: {
                  deviceKeyId: dev.id,
                  certSerial: dev.certSerial,
                  crlEpoch: epoch,
                  reason: 'CONSENT_REVOKED',
                  revokedByActorId: actor.id,
                  revokedAt: now,
                },
              });
              epoch += 1;
              revokedDeviceCount += 1;
            }
          }
        }

        await txClient.auditLog.create({
          data: {
            actorId: actor.id,
            action: consentActive
              ? 'COMMUNICATION_CONSENT_UPDATED'
              : 'COMMUNICATION_CONSENT_REVOKED',
            resourceType: 'communication_consent',
            resourceId: actor.id,
            reason: consentActive
              ? 'User updated explicit offline communication consent.'
              : 'User withdrew offline communication consent.',
            metadata: {
              consentVersion: input.privacyNoticeVersion,
              privacyNoticeAccepted: input.privacyNoticeAccepted,
              bluetoothEnabled: input.bluetoothEnabled,
              relayEnabled: input.relayEnabled,
              revokedDeviceCount,
            },
          },
        });

        return nextRecord;
      });

      return {
        profileId: updated.profileId,
        consentVersion: updated.consentVersion,
        privacyNoticeAccepted: updated.privacyNoticeAccepted,
        bluetoothEnabled: updated.bluetoothEnabled,
        relayEnabled: updated.relayEnabled,
        acceptedAt: updated.acceptedAt ? updated.acceptedAt.toISOString() : null,
        revokedAt: updated.revokedAt ? updated.revokedAt.toISOString() : null,
        updatedAt: updated.updatedAt.toISOString(),
      };
    },

    async registerDevice(
      actor: AuthenticatedActor,
      input: RegisterDeviceInput,
    ): Promise<DeviceCertificateView> {
      const caSigner = requireSigner();
      const client = requireDbClient(database);
      assertValidDeviceKeyPairBase64Url(input.identityPublicKey, input.encryptionPublicKey);

      const now = nowFn();
      const issuedAt = new Date(Math.floor(now.getTime() / 1000) * 1000);
      const expiresAt = new Date(issuedAt.getTime() + OPCERT_TTL_HOURS * 3600 * 1000);
      const keyFingerprint = computeKeyFingerprint(
        input.identityPublicKey,
        input.encryptionPublicKey,
      );

      const result = await client.$transaction(async (tx) => {
        const txClient = tx as unknown as PrismaClient;
        const consent = await requireActiveCommunicationConsent(txClient, actor.id);

        const activeCount = await txClient.deviceKey.count({
          where: { profileId: actor.id, status: 'ACTIVE' },
        });
        if (activeCount >= MAX_ACTIVE_DEVICES_PER_PROFILE) {
          throw new AppError(
            409,
            'DEVICE_LIMIT_EXCEEDED',
            `Maximum of ${MAX_ACTIVE_DEVICES_PER_PROFILE} active registered devices per account reached.`,
          );
        }

        const existingKey = await txClient.deviceKey.findFirst({
          where: {
            OR: [
              { identityPublicKey: input.identityPublicKey },
              { encryptionPublicKey: input.encryptionPublicKey },
            ],
          },
        });
        if (existingKey) {
          throw new AppError(
            409,
            'KEY_ALREADY_REGISTERED',
            'Submitted public key material is already registered to a device.',
          );
        }

        const certSerial = crypto.randomUUID();
        const created = await txClient.deviceKey.create({
          data: {
            profileId: actor.id,
            deviceLabel: input.deviceLabel,
            platform: input.platform,
            identityPublicKey: input.identityPublicKey,
            encryptionPublicKey: input.encryptionPublicKey,
            keyFingerprint,
            keyVersion: input.keyVersion,
            status: 'ACTIVE',
            certSerial,
            certIssuedAt: issuedAt,
            certExpiresAt: expiresAt,
            lastRefreshedAt: issuedAt,
          },
        });

        await txClient.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'DEVICE_KEY_REGISTERED',
            resourceType: 'device_key',
            resourceId: created.id,
            reason: 'Registered active device cryptographic keys and issued OPCert v1.',
            metadata: {
              keyFingerprint,
              certSerial,
              relayAuthorized: consent.relayEnabled,
            },
          },
        });

        return { created, consent };
      });

      return buildDeviceCertView(caSigner, result.created, {
        role: actor.role,
        organisationId: actor.organisationId,
        relayAuthorized: result.consent.relayEnabled,
        intakeAuthorized: false,
      });
    },

    async refreshDeviceCert(
      actor: AuthenticatedActor,
      input: RefreshDeviceCertInput,
    ): Promise<DeviceCertificateView> {
      const caSigner = requireSigner();
      const client = requireDbClient(database);
      const now = nowFn();
      const issuedAt = new Date(Math.floor(now.getTime() / 1000) * 1000);
      const expiresAt = new Date(issuedAt.getTime() + OPCERT_TTL_HOURS * 3600 * 1000);

      const result = await client.$transaction(async (tx) => {
        const txClient = tx as unknown as PrismaClient;
        const consent = await requireActiveCommunicationConsent(txClient, actor.id);

        const device = await txClient.deviceKey.findUnique({
          where: { id: input.deviceId },
        });
        if (!device) {
          throw new AppError(404, 'DEVICE_NOT_FOUND', 'Registered device was not found.');
        }
        if (device.profileId !== actor.id) {
          throw new AppError(
            403,
            'FORBIDDEN',
            'You may only refresh offline certificates for your own registered devices.',
          );
        }
        if (device.status !== 'ACTIVE') {
          throw new AppError(
            403,
            'DEVICE_REVOKED',
            'Cannot refresh certificate for a revoked device key.',
          );
        }

        const intakeEnrolment = actor.organisationId
          ? await txClient.organisationIntakeDevice.findFirst({
              where: {
                deviceKeyId: device.id,
                organisationId: actor.organisationId,
                status: 'ACTIVE',
              },
            })
          : null;
        const intakeAuthorized =
          Boolean(intakeEnrolment) && actor.organisationApprovalStatus === 'APPROVED';

        const nextSerial = crypto.randomUUID();
        const updated = await txClient.deviceKey.update({
          where: { id: device.id },
          data: {
            certSerial: nextSerial,
            certIssuedAt: issuedAt,
            certExpiresAt: expiresAt,
            lastRefreshedAt: issuedAt,
          },
        });

        await txClient.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'DEVICE_CERT_REFRESHED',
            resourceType: 'device_key',
            resourceId: updated.id,
            reason: 'Refreshed 72-hour OPCert v1 for active device.',
            metadata: {
              certSerial: nextSerial,
              relayAuthorized: consent.relayEnabled,
              intakeAuthorized,
            },
          },
        });

        return { updated, consent, intakeAuthorized };
      });

      return buildDeviceCertView(caSigner, result.updated, {
        role: actor.role,
        organisationId: actor.organisationId,
        relayAuthorized: result.consent.relayEnabled,
        intakeAuthorized: result.intakeAuthorized,
      });
    },

    async revokeDevice(actor: AuthenticatedActor, deviceId: string) {
      const client = requireDbClient(database);
      const now = nowFn();

      return client.$transaction(async (tx) => {
        const txClient = tx as unknown as PrismaClient;
        const device = await txClient.deviceKey.findUnique({
          where: { id: deviceId },
        });
        if (!device) {
          throw new AppError(404, 'DEVICE_NOT_FOUND', 'Registered device was not found.');
        }
        if (device.profileId !== actor.id && actor.role !== 'PLATFORM_ADMIN') {
          throw new AppError(
            403,
            'FORBIDDEN',
            'You may only revoke your own registered devices.',
          );
        }

        if (device.status === 'REVOKED') {
          const existingRevocation = await txClient.offlineRevocation.findFirst({
            where: { deviceKeyId: device.id },
            orderBy: { crlEpoch: 'desc' },
          });
          return {
            deviceId: device.id,
            status: 'REVOKED' as const,
            revokedAt: (device.revokedAt ?? now).toISOString(),
            crlEpoch: existingRevocation?.crlEpoch ?? null,
            alreadyRevoked: true,
          };
        }

        const reason = actor.id === device.profileId ? 'USER_REVOKED' : 'ADMIN_REVOKED';
        const revoked = await txClient.deviceKey.update({
          where: { id: device.id },
          data: {
            status: 'REVOKED',
            revokedAt: now,
            revocationReason: reason,
          },
        });

        await txClient.organisationIntakeDevice.updateMany({
          where: { deviceKeyId: device.id, status: 'ACTIVE' },
          data: {
            status: 'REVOKED',
            revokedAt: now,
            revokedById: actor.id,
          },
        });

        const nextEpoch = await getNextCrlEpoch(txClient);
        await txClient.offlineRevocation.create({
          data: {
            deviceKeyId: device.id,
            certSerial: device.certSerial,
            crlEpoch: nextEpoch,
            reason,
            revokedByActorId: actor.id,
            revokedAt: now,
          },
        });

        await txClient.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'DEVICE_KEY_REVOKED',
            resourceType: 'device_key',
            resourceId: device.id,
            reason: `Device key revoked (${reason}).`,
            metadata: { crlEpoch: nextEpoch, certSerial: device.certSerial },
          },
        });

        return {
          deviceId: revoked.id,
          status: revoked.status,
          revokedAt: (revoked.revokedAt ?? now).toISOString(),
          crlEpoch: nextEpoch,
          alreadyRevoked: false,
        };
      });
    },

    async getCaKeys() {
      const caSigner = requireSigner();
      const [publicKeyPem, publicKeyRaw] = await Promise.all([
        caSigner.getPublicKeyPem(),
        caSigner.getPublicKeyRaw(),
      ]);

      const serverRoutingPublicKey = routingPrivateKeyBase64Url
        ? deriveX25519PublicBase64Url(routingPrivateKeyBase64Url)
        : null;

      return {
        caKeyId: caSigner.keyId,
        signingMode: caSigner.mode,
        algorithm: 'ECDSA_P256_SHA256',
        publicKeyPem,
        publicKeyUncompressedBase64Url: publicKeyRaw.toString('base64url'),
        opcertMaxTtlHours: OPCERT_TTL_HOURS,
        crlMaxFreshnessHours: 72,
        serverRoutingPublicKey,
      };
    },

    async getSignedRevocations(): Promise<SignedCrlBundle> {
      const caSigner = requireSigner();
      const client = requireDbClient(database);
      const revocations = await client.offlineRevocation.findMany({
        orderBy: { crlEpoch: 'asc' },
      });
      const maxEpoch =
        revocations.length > 0
          ? Math.max(...revocations.map((entry) => entry.crlEpoch))
          : 1;

      return buildSignedCrlBundle(caSigner, {
        crlEpoch: maxEpoch,
        issuedAt: nowFn(),
        revokedDevices: revocations.map((entry) => ({
          deviceId: entry.deviceKeyId,
          certSerial: entry.certSerial,
          revokedAt: entry.revokedAt.toISOString(),
          reason: entry.reason,
        })),
      });
    },

    async enrolIntakeDevice(
      actor: AuthenticatedActor,
      organisationId: string,
      input: EnrolIntakeDeviceInput,
    ) {
      if (actor.role !== 'PLATFORM_ADMIN') {
        if (actor.role !== 'ORG_ADMIN' || actor.organisationId !== organisationId) {
          throw new AppError(
            403,
            'FORBIDDEN',
            'Only an administrator of the target organisation or platform admin may enrol intake devices.',
          );
        }
      }

      const client = requireDbClient(database);
      const now = nowFn();

      return client.$transaction(async (tx) => {
        const txClient = tx as unknown as PrismaClient;
        const org = await txClient.organisation.findUnique({
          where: { id: organisationId },
        });
        if (!org) {
          throw new AppError(404, 'ORGANISATION_NOT_FOUND', 'Organisation was not found.');
        }
        if (org.approvalStatus !== 'APPROVED') {
          throw new AppError(
            403,
            'ORGANISATION_NOT_APPROVED',
            'Only APPROVED organisations may enrol authorised intake decryption devices.',
          );
        }

        const device = await txClient.deviceKey.findUnique({
          where: { id: input.deviceKeyId },
          include: {
            profile: {
              include: {
                communicationConsent: true,
              },
            },
          },
        });
        if (!device) {
          throw new AppError(404, 'DEVICE_NOT_FOUND', 'Target device key was not found.');
        }
        if (device.status !== 'ACTIVE' || device.certExpiresAt.getTime() <= now.getTime()) {
          throw new AppError(
            409,
            'DEVICE_INACTIVE_OR_EXPIRED',
            'Only active devices with a valid certificate may be enrolled as intake devices.',
          );
        }
        if (device.profile.accountStatus !== 'ACTIVE') {
          throw new AppError(
            403,
            'TARGET_ACCOUNT_INACTIVE',
            'Device owner account is not active.',
          );
        }
        if (device.profile.organisationId !== organisationId) {
          throw new AppError(
            403,
            'ORGANISATION_MISMATCH',
            'Intake device owner must belong to the same organisation.',
          );
        }
        if (device.profile.role !== 'RESPONDER' && device.profile.role !== 'ORG_ADMIN') {
          throw new AppError(
            403,
            'FORBIDDEN_ROLE',
            'Only active RESPONDER or ORG_ADMIN devices of the organisation may be enrolled.',
          );
        }
        if (
          !device.profile.communicationConsent?.privacyNoticeAccepted ||
          !device.profile.communicationConsent?.bluetoothEnabled
        ) {
          throw new AppError(
            403,
            'TARGET_CONSENT_REQUIRED',
            'Device owner must have active communication consent before intake enrolment.',
          );
        }

        const existing = await txClient.organisationIntakeDevice.findUnique({
          where: { deviceKeyId: device.id },
        });
        if (existing && existing.organisationId !== organisationId) {
          throw new AppError(
            409,
            'DEVICE_BOUND_TO_OTHER_ORG',
            'Device is already bound to a different organisation intake group.',
          );
        }

        const label = input.label ?? device.deviceLabel;
        const record = existing
          ? await txClient.organisationIntakeDevice.update({
              where: { id: existing.id },
              data: {
                label,
                status: 'ACTIVE',
                enrolledById: actor.id,
                enrolledAt: now,
                revokedAt: null,
                revokedById: null,
              },
            })
          : await txClient.organisationIntakeDevice.create({
              data: {
                organisationId,
                deviceKeyId: device.id,
                label,
                status: 'ACTIVE',
                enrolledById: actor.id,
                enrolledAt: now,
              },
            });

        await txClient.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'ORG_INTAKE_DEVICE_ENROLLED',
            resourceType: 'organisation_intake_device',
            resourceId: record.id,
            reason: 'Explicitly authorised organisation intake device for encrypted triage.',
            metadata: {
              organisationId,
              deviceKeyId: device.id,
              targetProfileId: device.profileId,
            },
          },
        });

        return {
          id: record.id,
          organisationId: record.organisationId,
          deviceKeyId: record.deviceKeyId,
          label: record.label,
          status: record.status,
          enrolledAt: record.enrolledAt.toISOString(),
        };
      });
    },

    async removeIntakeDevice(
      actor: AuthenticatedActor,
      organisationId: string,
      deviceKeyId: string,
    ) {
      if (actor.role !== 'PLATFORM_ADMIN') {
        if (actor.role !== 'ORG_ADMIN' || actor.organisationId !== organisationId) {
          throw new AppError(
            403,
            'FORBIDDEN',
            'Only an administrator of the target organisation or platform admin may remove intake devices.',
          );
        }
        if (actor.organisationApprovalStatus !== 'APPROVED') {
          throw new AppError(
            403,
            'ORGANISATION_NOT_APPROVED',
            'Organisation is not approved for intake device management.',
          );
        }
      }

      const client = requireDbClient(database);
      const now = nowFn();

      return client.$transaction(async (tx) => {
        const txClient = tx as unknown as PrismaClient;
        const record = await txClient.organisationIntakeDevice.findFirst({
          where: { organisationId, deviceKeyId },
        });
        if (!record) {
          throw new AppError(
            404,
            'INTAKE_DEVICE_NOT_FOUND',
            'Authorised intake device was not found for this organisation.',
          );
        }

        const updated = await txClient.organisationIntakeDevice.update({
          where: { id: record.id },
          data: {
            status: 'REVOKED',
            revokedAt: now,
            revokedById: actor.id,
          },
        });

        await txClient.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'ORG_INTAKE_DEVICE_REVOKED',
            resourceType: 'organisation_intake_device',
            resourceId: updated.id,
            reason: 'Removed device from organisation intake decryption group.',
            metadata: {
              organisationId,
              deviceKeyId,
            },
          },
        });

        return {
          id: updated.id,
          organisationId: updated.organisationId,
          deviceKeyId: updated.deviceKeyId,
          status: updated.status,
          revokedAt: (updated.revokedAt ?? now).toISOString(),
        };
      });
    },

    async listOrganisationIntakeKeys(
      actor: AuthenticatedActor,
      query: { organisationId?: string },
    ) {
      const caSigner = requireSigner();
      const client = requireDbClient(database);
      const now = nowFn();
      await requireActiveCommunicationConsent(client, actor.id);

      const isOrgManager =
        actor.role === 'PLATFORM_ADMIN' ||
        (Boolean(query.organisationId) &&
          actor.role === 'ORG_ADMIN' &&
          actor.organisationId === query.organisationId);

      if (query.organisationId) {
        const org = await client.organisation.findUnique({
          where: { id: query.organisationId },
        });
        if (!org) {
          throw new AppError(404, 'ORGANISATION_NOT_FOUND', 'Organisation was not found.');
        }
        if (org.approvalStatus !== 'APPROVED') {
          throw new AppError(
            403,
            'ORGANISATION_NOT_APPROVED',
            'Only APPROVED organisations have active offline intake keys.',
          );
        }
      }

      const intakeRows = await client.organisationIntakeDevice.findMany({
        where: {
          status: 'ACTIVE',
          ...(query.organisationId ? { organisationId: query.organisationId } : {}),
          organisation: {
            approvalStatus: 'APPROVED',
          },
          deviceKey: {
            status: 'ACTIVE',
            certExpiresAt: { gt: now },
            profile: {
              accountStatus: 'ACTIVE',
            },
          },
        },
        include: {
          organisation: true,
          deviceKey: {
            include: {
              profile: {
                include: {
                  communicationConsent: true,
                },
              },
            },
          },
        },
      });

      const entries: DiscoveredRecipientKey[] = [];
      for (const row of intakeRows) {
        const dev = row.deviceKey;
        const owner = dev.profile;
        const ownerConsent = owner.communicationConsent;
        if (
          owner.organisationId !== row.organisationId ||
          !ownerConsent?.privacyNoticeAccepted ||
          !ownerConsent?.bluetoothEnabled
        ) {
          continue;
        }
        const opcertToken = await issueSignedOpCertToken(caSigner, {
          certSerial: dev.certSerial,
          deviceId: dev.id,
          userId: dev.profileId,
          role: owner.role,
          organisationId: row.organisationId,
          relayAuthorized: ownerConsent.relayEnabled,
          intakeAuthorized: true,
          identityPublicKey: dev.identityPublicKey,
          encryptionPublicKey: dev.encryptionPublicKey,
          issuedAt: dev.certIssuedAt,
          expiresAt: dev.certExpiresAt,
        });

        entries.push({
          targetType: 'ORG_INTAKE_DEVICE',
          recipientId: row.organisationId,
          organisationId: row.organisationId,
          organisationName: row.organisation.name,
          label: isOrgManager ? row.label : row.organisation.name,
          deviceKeyId: dev.id,
          identityPublicKey: dev.identityPublicKey,
          encryptionPublicKey: dev.encryptionPublicKey,
          keyFingerprint: dev.keyFingerprint,
          keyVersion: dev.keyVersion,
          certSerial: dev.certSerial,
          certExpiresAt: dev.certExpiresAt.toISOString(),
          opcertToken,
        });
      }

      const issuedAt = now.toISOString();
      const unsignedBundle = {
        caKeyId: caSigner.keyId,
        issuedAt,
        intakeDevices: entries,
      };
      const bundleSignature = await signKeyBundlePayload(caSigner, unsignedBundle);

      return {
        ...unsignedBundle,
        bundleSignature,
      };
    },

    async discoverAssignedRecipients(
      actor: AuthenticatedActor,
    ): Promise<ScopedRecipientDiscoveryResult> {
      const caSigner = requireSigner();
      const client = requireDbClient(database);
      const now = nowFn();

      await requireActiveCommunicationConsent(client, actor.id);

      const activeAssignments = await client.requestAssignment.findMany({
        where: {
          assignmentStatus: { in: ['PENDING', 'ACCEPTED', 'IN_PROGRESS'] },
          request: {
            residentId: actor.id,
          },
        },
        include: {
          responder: {
            include: {
              organisation: true,
              communicationConsent: true,
              deviceKeys: {
                where: {
                  status: 'ACTIVE',
                  certExpiresAt: { gt: now },
                },
              },
            },
          },
          organisation: true,
        },
      });

      const seenDeviceIds = new Set<string>();
      const recipients: DiscoveredRecipientKey[] = [];

      // 1. Assigned responder(s) first (plus assigned approved organisation intake devices)
      for (const assignment of activeAssignments) {
        const responder = assignment.responder;
        if (
          responder &&
          responder.accountStatus === 'ACTIVE' &&
          responder.role === 'RESPONDER' &&
          responder.communicationConsent?.privacyNoticeAccepted &&
          responder.communicationConsent?.bluetoothEnabled &&
          (!responder.organisationId || responder.organisation?.approvalStatus === 'APPROVED')
        ) {
          for (const dev of responder.deviceKeys) {
            if (seenDeviceIds.has(dev.id)) continue;
            seenDeviceIds.add(dev.id);
            const opcertToken = await issueSignedOpCertToken(caSigner, {
              certSerial: dev.certSerial,
              deviceId: dev.id,
              userId: dev.profileId,
              role: responder.role,
              organisationId: responder.organisationId,
              relayAuthorized: responder.communicationConsent.relayEnabled,
              intakeAuthorized: false,
              identityPublicKey: dev.identityPublicKey,
              encryptionPublicKey: dev.encryptionPublicKey,
              issuedAt: dev.certIssuedAt,
              expiresAt: dev.certExpiresAt,
            });
            recipients.push({
              targetType: 'RESPONDER_DEVICE',
              recipientId: responder.id,
              organisationId: responder.organisationId,
              organisationName: responder.organisation?.name ?? null,
              label: 'Assigned Responder',
              deviceKeyId: dev.id,
              identityPublicKey: dev.identityPublicKey,
              encryptionPublicKey: dev.encryptionPublicKey,
              keyFingerprint: dev.keyFingerprint,
              keyVersion: dev.keyVersion,
              certSerial: dev.certSerial,
              certExpiresAt: dev.certExpiresAt.toISOString(),
              opcertToken,
            });
          }
        }

        if (
          assignment.organisationId &&
          assignment.organisation?.approvalStatus === 'APPROVED'
        ) {
          const assignedOrgIntake = await client.organisationIntakeDevice.findMany({
            where: {
              organisationId: assignment.organisationId,
              status: 'ACTIVE',
              deviceKey: {
                status: 'ACTIVE',
                certExpiresAt: { gt: now },
                profile: { accountStatus: 'ACTIVE', organisationId: assignment.organisationId },
              },
            },
            include: {
              organisation: true,
              deviceKey: {
                include: {
                  profile: {
                    include: { communicationConsent: true },
                  },
                },
              },
            },
          });

          for (const intake of assignedOrgIntake) {
            const dev = intake.deviceKey;
            const owner = dev.profile;
            const ownerConsent = owner.communicationConsent;
            if (
              seenDeviceIds.has(dev.id) ||
              !ownerConsent?.privacyNoticeAccepted ||
              !ownerConsent?.bluetoothEnabled
            ) {
              continue;
            }
            seenDeviceIds.add(dev.id);
            const opcertToken = await issueSignedOpCertToken(caSigner, {
              certSerial: dev.certSerial,
              deviceId: dev.id,
              userId: dev.profileId,
              role: owner.role,
              organisationId: intake.organisationId,
              relayAuthorized: ownerConsent.relayEnabled,
              intakeAuthorized: true,
              identityPublicKey: dev.identityPublicKey,
              encryptionPublicKey: dev.encryptionPublicKey,
              issuedAt: dev.certIssuedAt,
              expiresAt: dev.certExpiresAt,
            });
            recipients.push({
              targetType: 'ORG_INTAKE_DEVICE',
              recipientId: intake.organisationId,
              organisationId: intake.organisationId,
              organisationName: intake.organisation.name,
              label: intake.organisation.name,
              deviceKeyId: dev.id,
              identityPublicKey: dev.identityPublicKey,
              encryptionPublicKey: dev.encryptionPublicKey,
              keyFingerprint: dev.keyFingerprint,
              keyVersion: dev.keyVersion,
              certSerial: dev.certSerial,
              certExpiresAt: dev.certExpiresAt.toISOString(),
              opcertToken,
            });
          }
        }
      }

      let discoveryMode: ScopedRecipientDiscoveryResult['discoveryMode'] =
        recipients.length > 0 ? 'ASSIGNED_RESPONDER' : 'NONE_AVAILABLE';

      // 2. Strict fallback: approved organisation intake devices ONLY if no assigned responder/org key exists
      if (recipients.length === 0) {
        const fallbackIntakes = await client.organisationIntakeDevice.findMany({
          where: {
            status: 'ACTIVE',
            organisation: { approvalStatus: 'APPROVED' },
            deviceKey: {
              status: 'ACTIVE',
              certExpiresAt: { gt: now },
              profile: { accountStatus: 'ACTIVE' },
            },
          },
          include: {
            organisation: true,
            deviceKey: {
              include: {
                profile: {
                  include: { communicationConsent: true },
                },
              },
            },
          },
        });

        for (const intake of fallbackIntakes) {
          const dev = intake.deviceKey;
          const owner = dev.profile;
          const ownerConsent = owner.communicationConsent;
          if (
            seenDeviceIds.has(dev.id) ||
            owner.organisationId !== intake.organisationId ||
            !ownerConsent?.privacyNoticeAccepted ||
            !ownerConsent?.bluetoothEnabled
          ) {
            continue;
          }
          seenDeviceIds.add(dev.id);
          const opcertToken = await issueSignedOpCertToken(caSigner, {
            certSerial: dev.certSerial,
            deviceId: dev.id,
            userId: dev.profileId,
            role: owner.role,
            organisationId: intake.organisationId,
            relayAuthorized: ownerConsent.relayEnabled,
            intakeAuthorized: true,
            identityPublicKey: dev.identityPublicKey,
            encryptionPublicKey: dev.encryptionPublicKey,
            issuedAt: dev.certIssuedAt,
            expiresAt: dev.certExpiresAt,
          });
          recipients.push({
            targetType: 'ORG_INTAKE_DEVICE',
            recipientId: intake.organisationId,
            organisationId: intake.organisationId,
            organisationName: intake.organisation.name,
            label: intake.organisation.name,
            deviceKeyId: dev.id,
            identityPublicKey: dev.identityPublicKey,
            encryptionPublicKey: dev.encryptionPublicKey,
            keyFingerprint: dev.keyFingerprint,
            keyVersion: dev.keyVersion,
            certSerial: dev.certSerial,
            certExpiresAt: dev.certExpiresAt.toISOString(),
            opcertToken,
          });
        }

        if (recipients.length > 0) {
          discoveryMode = 'APPROVED_ORG_FALLBACK';
        }
      }

      const issuedAt = now.toISOString();
      const unsigned = {
        discoveryMode,
        caKeyId: caSigner.keyId,
        issuedAt,
        recipients,
      };
      const bundleSignature = await signKeyBundlePayload(caSigner, unsigned);

      return {
        ...unsigned,
        bundleSignature,
      };
    },

    async syncOfflinePackets(actor: AuthenticatedActor, input: SyncOfflinePacketsInput) {
      const routingPrivKey = requireRoutingPrivateKey();
      const client = requireDbClient(database);
      const now = nowFn();

      await requireActiveCommunicationConsent(client, actor.id, {
        requireRelay: input.uploadRole === 'RELAY',
      });

      const outcomes: SyncPacketOutcome[] = [];
      const maxTtlMs = OFFLINE_PACKET_MAX_TTL_HOURS * 3600 * 1000;

      for (const item of input.packets) {
        const envelopeBytes = Buffer.from(item.sealedEnvelope, 'base64url');
        if (envelopeBytes.length === 0 || envelopeBytes.length > MAX_PACKET_ENVELOPE_BYTES) {
          outcomes.push({
            packetId: item.packetId,
            status: 'QUEUED',
            outcome: 'REJECTED_INVALID',
            reason: `Envelope exceeds ${MAX_PACKET_ENVELOPE_BYTES} byte cap.`,
          });
          continue;
        }

        const clientCreatedAt = new Date(item.clientCreatedAt);
        const expiresAt = new Date(item.expiresAt);
        if (
          Number.isNaN(clientCreatedAt.getTime()) ||
          Number.isNaN(expiresAt.getTime()) ||
          expiresAt.getTime() <= clientCreatedAt.getTime()
        ) {
          outcomes.push({
            packetId: item.packetId,
            status: 'QUEUED',
            outcome: 'REJECTED_INVALID',
            reason: 'Invalid packet timestamps.',
          });
          continue;
        }

        if (expiresAt.getTime() - clientCreatedAt.getTime() > maxTtlMs) {
          outcomes.push({
            packetId: item.packetId,
            status: 'QUEUED',
            outcome: 'REJECTED_INVALID',
            reason: 'Packet TTL exceeds 48-hour maximum.',
          });
          continue;
        }

        if (expiresAt.getTime() <= now.getTime()) {
          await client.offlineMessagePacket.updateMany({
            where: { packetId: item.packetId, status: { not: 'RECIPIENT_ACKED' } },
            data: { status: 'EXPIRED' },
          });
          outcomes.push({
            packetId: item.packetId,
            status: 'EXPIRED',
            outcome: 'REJECTED_EXPIRED',
            reason: 'Packet has already expired.',
          });
          continue;
        }

        const payloadSha256 = crypto.createHash('sha256').update(envelopeBytes).digest('hex');

        // Idempotency check BEFORE routing box / write
        const existing = await client.offlineMessagePacket.findUnique({
          where: { packetId: item.packetId },
        });
        if (existing) {
          if (existing.payloadSha256 !== payloadSha256) {
            outcomes.push({
              packetId: item.packetId,
              status: existing.status,
              outcome: 'REJECTED_CONFLICT',
              reason: 'packetId already exists with a different sealed payload hash.',
            });
            continue;
          }
          outcomes.push({
            packetId: item.packetId,
            status: existing.status,
            outcome: 'DUPLICATE_ALREADY_SYNCED',
          });
          continue;
        }

        let routing;
        try {
          routing = openServerRoutingBox(item.serverRoutingBox, routingPrivKey, payloadSha256);
        } catch {
          outcomes.push({
            packetId: item.packetId,
            status: 'QUEUED',
            outcome: 'REJECTED_INVALID',
            reason: 'serverRoutingBox failed decryption or integrity binding.',
          });
          continue;
        }

        if (
          routing.packetId !== item.packetId ||
          routing.routingHintEpoch !== item.routingHintEpoch
        ) {
          outcomes.push({
            packetId: item.packetId,
            status: 'QUEUED',
            outcome: 'REJECTED_INVALID',
            reason: 'serverRoutingBox metadata does not match packet envelope.',
          });
          continue;
        }

        if (routing.targetType === 'RESPONDER_USER') {
          if (!routing.targetUserId || routing.targetOrganisationId !== null) {
            outcomes.push({
              packetId: item.packetId,
              status: 'QUEUED',
              outcome: 'REJECTED_INVALID',
              reason: 'Invalid RESPONDER_USER target in serverRoutingBox.',
            });
            continue;
          }
          const targetUser = await client.profile.findUnique({
            where: { id: routing.targetUserId },
          });
          if (
            !targetUser ||
            targetUser.accountStatus !== 'ACTIVE' ||
            targetUser.role !== 'RESPONDER'
          ) {
            outcomes.push({
              packetId: item.packetId,
              status: 'QUEUED',
              outcome: 'REJECTED_INVALID',
              reason: 'Target responder account is missing or inactive.',
            });
            continue;
          }
          const queuedCount = await client.offlineMessagePacket.count({
            where: {
              targetUserId: routing.targetUserId,
              status: 'SYNCED',
              expiresAt: { gt: now },
            },
          });
          if (queuedCount >= MAX_ACTIVE_PACKETS_PER_TARGET) {
            outcomes.push({
              packetId: item.packetId,
              status: 'QUEUED',
              outcome: 'REJECTED_QUOTA',
              reason: 'Target responder offline inbox quota exceeded.',
            });
            continue;
          }
        } else {
          if (!routing.targetOrganisationId || routing.targetUserId !== null) {
            outcomes.push({
              packetId: item.packetId,
              status: 'QUEUED',
              outcome: 'REJECTED_INVALID',
              reason: 'Invalid ORGANISATION_INTAKE target in serverRoutingBox.',
            });
            continue;
          }
          const targetOrg = await client.organisation.findUnique({
            where: { id: routing.targetOrganisationId },
          });
          if (!targetOrg || targetOrg.approvalStatus !== 'APPROVED') {
            outcomes.push({
              packetId: item.packetId,
              status: 'QUEUED',
              outcome: 'REJECTED_INVALID',
              reason: 'Target organisation does not exist or is not APPROVED.',
            });
            continue;
          }
          const queuedCount = await client.offlineMessagePacket.count({
            where: {
              targetOrganisationId: routing.targetOrganisationId,
              status: 'SYNCED',
              expiresAt: { gt: now },
            },
          });
          if (queuedCount >= MAX_ACTIVE_PACKETS_PER_TARGET) {
            outcomes.push({
              packetId: item.packetId,
              status: 'QUEUED',
              outcome: 'REJECTED_QUOTA',
              reason: 'Target organisation offline inbox quota exceeded.',
            });
            continue;
          }
        }

        await client.offlineMessagePacket.create({
          data: {
            packetId: item.packetId,
            protocolVersion: item.protocolVersion,
            status: 'SYNCED',
            targetType: routing.targetType,
            targetUserId: routing.targetType === 'RESPONDER_USER' ? routing.targetUserId : null,
            targetOrganisationId:
              routing.targetType === 'ORGANISATION_INTAKE' ? routing.targetOrganisationId : null,
            syncedByProfileId: actor.id,
            routingHintEpoch: item.routingHintEpoch,
            recipientKeyMatchTag: item.recipientKeyMatchTag,
            sealedEnvelope: item.sealedEnvelope,
            payloadSha256,
            payloadBytes: envelopeBytes.length,
            hopCount: item.hopCount,
            clientCreatedAt,
            expiresAt,
            syncedAt: now,
          },
        });

        outcomes.push({
          packetId: item.packetId,
          status: 'SYNCED',
          outcome: 'ACCEPTED_SYNCED',
        });
      }

      await client.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'OFFLINE_PACKETS_SYNCED',
          resourceType: 'offline_message_packet_batch',
          resourceId: null,
          reason: `Processed ${input.packets.length} offline packet(s) via ${input.uploadRole} sync.`,
          metadata: {
            uploadRole: input.uploadRole,
            acceptedCount: outcomes.filter((o) => o.outcome === 'ACCEPTED_SYNCED').length,
            duplicateCount: outcomes.filter((o) => o.outcome === 'DUPLICATE_ALREADY_SYNCED').length,
            rejectedCount: outcomes.filter(
              (o) =>
                o.outcome !== 'ACCEPTED_SYNCED' && o.outcome !== 'DUPLICATE_ALREADY_SYNCED',
            ).length,
          },
        },
      });

      return { results: outcomes };
    },

    async getOfflinePackets(actor: AuthenticatedActor, query: GetOfflinePacketsQuery) {
      const client = requireDbClient(database);
      const now = nowFn();
      await requireActiveCommunicationConsent(client, actor.id);

      if (actor.role === 'RESIDENT' || actor.role === 'PLATFORM_ADMIN') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only authorised responder or enrolled organisation intake accounts may retrieve incoming offline packets.',
        );
      }

      let activeIntakeOrgId: string | null = null;
      if (actor.organisationId && actor.organisationApprovalStatus === 'APPROVED') {
        const ownedIntakeDevice = await client.organisationIntakeDevice.findFirst({
          where: {
            organisationId: actor.organisationId,
            status: 'ACTIVE',
            ...(query.deviceKeyId ? { deviceKeyId: query.deviceKeyId } : {}),
            deviceKey: {
              profileId: actor.id,
              status: 'ACTIVE',
              certExpiresAt: { gt: now },
            },
          },
        });
        if (ownedIntakeDevice) {
          activeIntakeOrgId = actor.organisationId;
        }
      }

      if (actor.role === 'ORG_ADMIN' && !activeIntakeOrgId) {
        throw new AppError(
          403,
          'INTAKE_DEVICE_REQUIRED',
          'ORG_ADMIN role alone does not grant offline packet access; an active enrolled intake device is required.',
        );
      }

      const orConditions: Array<Record<string, unknown>> = [];
      if (actor.role === 'RESPONDER') {
        orConditions.push({
          targetType: 'RESPONDER_USER',
          targetUserId: actor.id,
        });
      }
      if (activeIntakeOrgId) {
        orConditions.push({
          targetType: 'ORGANISATION_INTAKE',
          targetOrganisationId: activeIntakeOrgId,
        });
      }

      if (orConditions.length === 0) {
        return { packets: [] };
      }

      const rows = await client.offlineMessagePacket.findMany({
        where: {
          status: 'SYNCED',
          expiresAt: { gt: now },
          OR: orConditions,
        },
        orderBy: { syncedAt: 'asc' },
        take: query.limit,
      });

      return {
        packets: rows.map((row) => ({
          packetId: row.packetId,
          protocolVersion: row.protocolVersion,
          status: row.status,
          targetType: row.targetType,
          targetUserId: row.targetUserId,
          targetOrganisationId: row.targetOrganisationId,
          routingHintEpoch: row.routingHintEpoch,
          recipientKeyMatchTag: row.recipientKeyMatchTag,
          sealedEnvelope: row.sealedEnvelope,
          payloadSha256: row.payloadSha256,
          payloadBytes: row.payloadBytes,
          hopCount: row.hopCount,
          clientCreatedAt: row.clientCreatedAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
          syncedAt: row.syncedAt.toISOString(),
        })),
      };
    },

    async ackOfflinePackets(actor: AuthenticatedActor, input: OfflineDeliveryAckBatchInput) {
      const client = requireDbClient(database);
      const now = nowFn();
      await requireActiveCommunicationConsent(client, actor.id);

      const results: Array<{
        packetId: string;
        status: PacketSyncStatus;
        acknowledged: boolean;
      }> = [];

      for (const ack of input.acks) {
        const device = await client.deviceKey.findUnique({
          where: { id: ack.recipientDeviceKeyId },
        });
        if (!device || device.profileId !== actor.id || device.status !== 'ACTIVE') {
          throw new AppError(
            403,
            'FORBIDDEN',
            'Recipient device key must be active and owned by the acknowledging user.',
          );
        }

        const packet = await client.offlineMessagePacket.findUnique({
          where: { packetId: ack.packetId },
        });
        if (!packet) {
          throw new AppError(404, 'PACKET_NOT_FOUND', `Offline packet ${ack.packetId} was not found.`);
        }

        if (packet.targetType === 'RESPONDER_USER') {
          if (actor.role !== 'RESPONDER' || packet.targetUserId !== actor.id) {
            throw new AppError(403, 'FORBIDDEN', 'Only the targeted responder may acknowledge this packet.');
          }
        } else {
          if (
            !actor.organisationId ||
            actor.organisationApprovalStatus !== 'APPROVED' ||
            packet.targetOrganisationId !== actor.organisationId
          ) {
            throw new AppError(
              403,
              'FORBIDDEN',
              'Packet belongs to a different or unapproved organisation.',
            );
          }
          const intake = await client.organisationIntakeDevice.findFirst({
            where: {
              organisationId: actor.organisationId,
              deviceKeyId: ack.recipientDeviceKeyId,
              status: 'ACTIVE',
            },
          });
          if (!intake) {
            throw new AppError(
              403,
              'INTAKE_DEVICE_REQUIRED',
              'Only an explicitly enrolled active intake device may acknowledge organisation packets.',
            );
          }
        }

        if (packet.expiresAt.getTime() <= now.getTime() && packet.status !== 'RECIPIENT_ACKED') {
          await client.offlineMessagePacket.update({
            where: { packetId: packet.packetId },
            data: { status: 'EXPIRED' },
          });
          throw new AppError(410, 'PACKET_EXPIRED', 'Cannot acknowledge an expired offline packet.');
        }

        const ackedAtClient = new Date(ack.ackedAtClient);
        await client.$transaction(async (tx) => {
          const txClient = tx as unknown as PrismaClient;
          const existingAck = await txClient.offlineDeliveryAck.findFirst({
            where: {
              packetId: packet.packetId,
              recipientDeviceKeyId: ack.recipientDeviceKeyId,
            },
          });
          if (!existingAck) {
            await txClient.offlineDeliveryAck.create({
              data: {
                packetId: packet.packetId,
                ackedByProfileId: actor.id,
                recipientDeviceKeyId: ack.recipientDeviceKeyId,
                ackedAtClient,
              },
            });
          }
          await txClient.offlineMessagePacket.update({
            where: { packetId: packet.packetId },
            data: {
              status: 'RECIPIENT_ACKED',
              ackedAt: packet.ackedAt ?? now,
            },
          });
        });

        results.push({
          packetId: packet.packetId,
          status: 'RECIPIENT_ACKED',
          acknowledged: true,
        });
      }

      await client.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'OFFLINE_PACKETS_ACKED',
          resourceType: 'offline_delivery_ack',
          resourceId: null,
          reason: `Recipient acknowledged ${results.length} offline packet(s).`,
          metadata: { ackCount: results.length },
        },
      });

      return { results };
    },

    async purgeExpiredOfflineData(purgeOpts?: { now?: Date; retentionHoursAfterExpiry?: number }) {
      const client = requireDbClient(database);
      const now = purgeOpts?.now ?? nowFn();
      const retentionHours = purgeOpts?.retentionHoursAfterExpiry ?? 24 * 7;
      const purgeCutoff = new Date(now.getTime() - retentionHours * 3600 * 1000);

      const marked = await client.offlineMessagePacket.updateMany({
        where: {
          expiresAt: { lte: now },
          status: { in: ['QUEUED', 'RELAYED', 'SYNCED'] },
        },
        data: {
          status: 'EXPIRED',
        },
      });

      const deleted = await client.offlineMessagePacket.deleteMany({
        where: {
          expiresAt: { lte: purgeCutoff },
        },
      });

      return {
        markedExpiredCount: marked.count,
        purgedPacketCount: deleted.count,
      };
    },
  };
}

export type OfflineMessagingService = ReturnType<typeof createOfflineMessagingService>;
