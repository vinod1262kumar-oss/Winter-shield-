import crypto from 'node:crypto';
import { KeyManagementServiceClient } from '@google-cloud/kms';
import {
  CRL_MAX_FRESHNESS_HOURS,
  OPCERT_TTL_HOURS,
  type ProfileRole,
} from '../../shared/schemas.ts';
import type { EnvConfig } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';

export const OPCERT_DOMAIN_SEPARATOR = Buffer.from('WinterShield-OPCert-v1\0', 'utf8');
export const CRL_DOMAIN_SEPARATOR = Buffer.from('WinterShield-CRL-v1\0', 'utf8');
export const BUNDLE_DOMAIN_SEPARATOR = Buffer.from('WinterShield-KeyBundle-v1\0', 'utf8');

const OPCERT_MAGIC = Buffer.from('WSPC', 'ascii');
const OPCERT_VERSION = 1;
const OPCERT_SIG_BYTES = 64;

const ROLE_TO_CODE: Record<ProfileRole, number> = {
  RESIDENT: 1,
  RESPONDER: 2,
  ORG_ADMIN: 3,
  PLATFORM_ADMIN: 4,
};

const CODE_TO_ROLE: Record<number, ProfileRole> = {
  1: 'RESIDENT',
  2: 'RESPONDER',
  3: 'ORG_ADMIN',
  4: 'PLATFORM_ADMIN',
};

export interface KmsSigningClient {
  asymmetricSign(request: {
    name: string;
    digest: { sha256: Uint8Array | Buffer };
  }): Promise<[{ signature?: Uint8Array | Buffer | string | null }]>;
  getPublicKey?(request: { name: string }): Promise<[{ pem?: string | null }]>;
}

export interface OfflineCertificateSigner {
  readonly mode: 'kms' | 'env' | 'ephemeral-test';
  readonly keyId: string;
  getPublicKeyPem(): Promise<string>;
  getPublicKeyRaw(): Promise<Buffer>;
  signPayload(payload: Buffer): Promise<Buffer>;
  verifyPayload(payload: Buffer, signature: Buffer): Promise<boolean>;
}

export interface OpCertClaims {
  version: 1;
  certSerial: string;
  deviceId: string;
  userId: string;
  role: ProfileRole;
  organisationId: string | null;
  relayAuthorized: boolean;
  intakeAuthorized: boolean;
  identityPublicKey: string;
  encryptionPublicKey: string;
  issuedAt: Date;
  expiresAt: Date;
  caKeyId: string;
}

export interface SignedCrlEntry {
  deviceId: string;
  certSerial: string;
  revokedAt: string;
  reason: string;
}

export interface SignedCrlBundle {
  version: 1;
  caKeyId: string;
  crlEpoch: number;
  maxFreshnessHours: number;
  issuedAt: string;
  expiresAt: string;
  revokedDevices: SignedCrlEntry[];
  signature: string;
}

export function uuidToBytes(uuid: string): Buffer {
  const hex = uuid.replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) {
    throw new AppError(400, 'INVALID_UUID', `Invalid UUID value for binary encoding: ${uuid}`);
  }
  return Buffer.from(hex, 'hex');
}

export function bytesToUuid(buf: Buffer): string {
  if (buf.length !== 16) {
    throw new AppError(400, 'INVALID_BINARY_UUID', 'UUID byte slice must be 16 bytes.');
  }
  const hex = buf.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function extractP256UncompressedPoint(publicKeyPem: string): Buffer {
  const keyObj = crypto.createPublicKey(publicKeyPem);
  if (keyObj.asymmetricKeyType !== 'ec') {
    throw new AppError(500, 'INVALID_CA_KEY', 'CA public key must be an EC P-256 key.');
  }
  const jwk = keyObj.export({ format: 'jwk' }) as { crv?: string; x?: string; y?: string };
  if (jwk.crv !== 'P-256' || !jwk.x || !jwk.y) {
    throw new AppError(500, 'INVALID_CA_KEY', 'CA public key curve must be NIST P-256.');
  }
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  if (x.length !== 32 || y.length !== 32) {
    throw new AppError(500, 'INVALID_CA_KEY', 'Invalid P-256 point coordinate length.');
  }
  return Buffer.concat([Buffer.from([0x04]), x, y]);
}

function readDerLength(buf: Buffer, offset: number): { length: number; nextOffset: number } {
  if (offset >= buf.length) {
    throw new Error('Truncated DER length');
  }
  const first = buf[offset]!;
  if ((first & 0x80) === 0) {
    return { length: first, nextOffset: offset + 1 };
  }
  const numBytes = first & 0x7f;
  if (numBytes === 0 || numBytes > 2 || offset + 1 + numBytes > buf.length) {
    throw new Error('Unsupported DER length encoding');
  }
  let length = 0;
  for (let i = 0; i < numBytes; i += 1) {
    length = (length << 8) | buf[offset + 1 + i]!;
  }
  return { length, nextOffset: offset + 1 + numBytes };
}

function leftPadUnsignedTo32(bytes: Buffer): Buffer {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) {
    start += 1;
  }
  const trimmed = bytes.subarray(start);
  if (trimmed.length > 32) {
    throw new Error('ECDSA integer component exceeds 32 bytes');
  }
  if (trimmed.length === 32) {
    return Buffer.from(trimmed);
  }
  const out = Buffer.alloc(32, 0);
  trimmed.copy(out, 32 - trimmed.length);
  return out;
}

export function derEcdsaToIeeeP1363(der: Buffer): Buffer {
  if (der.length < 8 || der[0] !== 0x30) {
    throw new AppError(500, 'INVALID_SIGNATURE_FORMAT', 'Expected ASN.1 DER ECDSA SEQUENCE.');
  }
  const seqLen = readDerLength(der, 1);
  if (seqLen.nextOffset + seqLen.length !== der.length) {
    throw new AppError(500, 'INVALID_SIGNATURE_FORMAT', 'Malformed ASN.1 DER ECDSA SEQUENCE length.');
  }
  let pos = seqLen.nextOffset;
  if (der[pos] !== 0x02) {
    throw new AppError(500, 'INVALID_SIGNATURE_FORMAT', 'Expected INTEGER tag for ECDSA r.');
  }
  const rLen = readDerLength(der, pos + 1);
  const rBytes = der.subarray(rLen.nextOffset, rLen.nextOffset + rLen.length);
  pos = rLen.nextOffset + rLen.length;

  if (der[pos] !== 0x02) {
    throw new AppError(500, 'INVALID_SIGNATURE_FORMAT', 'Expected INTEGER tag for ECDSA s.');
  }
  const sLen = readDerLength(der, pos + 1);
  const sBytes = der.subarray(sLen.nextOffset, sLen.nextOffset + sLen.length);
  if (sLen.nextOffset + sLen.length !== der.length) {
    throw new AppError(500, 'INVALID_SIGNATURE_FORMAT', 'Trailing bytes after ECDSA DER signature.');
  }

  return Buffer.concat([leftPadUnsignedTo32(rBytes), leftPadUnsignedTo32(sBytes)]);
}

function verifyP256SignatureSync(publicKeyPem: string, payload: Buffer, sig64: Buffer): boolean {
  if (sig64.length !== OPCERT_SIG_BYTES) {
    return false;
  }
  try {
    return crypto.verify(
      'sha256',
      payload,
      { key: publicKeyPem, dsaEncoding: 'ieee-p1363' },
      sig64,
    );
  } catch {
    return false;
  }
}

export class CloudKmsCertificateSigner implements OfflineCertificateSigner {
  public readonly mode = 'kms' as const;
  public readonly keyId: string;
  private readonly kmsKeyVersion: string;
  private readonly client: KmsSigningClient;
  private cachedPublicKeyPem: string | null;
  private cachedPublicKeyRaw: Buffer | null = null;

  constructor(options: {
    keyId: string;
    kmsKeyVersion: string;
    publicKeyPem?: string;
    kmsClient?: KmsSigningClient;
  }) {
    if (!options.kmsKeyVersion) {
      throw new AppError(
        503,
        'OFFLINE_CA_UNAVAILABLE',
        'Google Cloud KMS key version is required for CloudKmsCertificateSigner.',
      );
    }
    this.keyId = options.keyId;
    this.kmsKeyVersion = options.kmsKeyVersion;
    this.cachedPublicKeyPem = options.publicKeyPem ?? null;
    if (this.cachedPublicKeyPem) {
      this.cachedPublicKeyRaw = extractP256UncompressedPoint(this.cachedPublicKeyPem);
    }
    this.client = options.kmsClient ?? (new KeyManagementServiceClient() as unknown as KmsSigningClient);
  }

  public async getPublicKeyPem(): Promise<string> {
    if (this.cachedPublicKeyPem) {
      return this.cachedPublicKeyPem;
    }
    if (!this.client.getPublicKey) {
      throw new AppError(
        503,
        'OFFLINE_CA_UNAVAILABLE',
        'Cloud KMS public key PEM is not configured and client does not support getPublicKey.',
      );
    }
    const [response] = await this.client.getPublicKey({ name: this.kmsKeyVersion });
    const pem = response?.pem?.trim();
    if (!pem) {
      throw new AppError(503, 'OFFLINE_CA_UNAVAILABLE', 'Cloud KMS did not return a CA public key PEM.');
    }
    this.cachedPublicKeyRaw = extractP256UncompressedPoint(pem);
    this.cachedPublicKeyPem = pem;
    return pem;
  }

  public async getPublicKeyRaw(): Promise<Buffer> {
    if (!this.cachedPublicKeyRaw) {
      await this.getPublicKeyPem();
    }
    return Buffer.from(this.cachedPublicKeyRaw!);
  }

  public async signPayload(payload: Buffer): Promise<Buffer> {
    const digest = crypto.createHash('sha256').update(payload).digest();
    const [response] = await this.client.asymmetricSign({
      name: this.kmsKeyVersion,
      digest: { sha256: digest },
    });

    const rawSig = response?.signature;
    if (!rawSig) {
      throw new AppError(503, 'OFFLINE_CA_SIGNING_FAILED', 'Cloud KMS asymmetricSign returned no signature.');
    }

    const derBuffer =
      typeof rawSig === 'string'
        ? Buffer.from(rawSig, 'base64')
        : Buffer.from(rawSig);
    const sig64 = derBuffer.length === 64 ? derBuffer : derEcdsaToIeeeP1363(derBuffer);

    const publicKeyPem = await this.getPublicKeyPem();
    if (!verifyP256SignatureSync(publicKeyPem, payload, sig64)) {
      throw new AppError(
        500,
        'OFFLINE_CA_SIGNATURE_VERIFICATION_FAILED',
        'Cloud KMS produced a signature that failed verification against the configured CA public key.',
      );
    }

    return sig64;
  }

  public async verifyPayload(payload: Buffer, signature: Buffer): Promise<boolean> {
    const pem = await this.getPublicKeyPem();
    return verifyP256SignatureSync(pem, payload, signature);
  }
}

export class EnvSecretCertificateSigner implements OfflineCertificateSigner {
  public readonly mode = 'env' as const;
  public readonly keyId: string;
  private readonly privateKey: crypto.KeyObject;
  private readonly publicKeyPem: string;
  private readonly publicKeyRaw: Buffer;

  constructor(options: { keyId: string; privateKeyPem: string; nodeEnv: string }) {
    if (options.nodeEnv === 'production') {
      throw new AppError(
        503,
        'OFFLINE_CA_MISCONFIGURED',
        'EnvSecretCertificateSigner is strictly prohibited when NODE_ENV=production.',
      );
    }
    this.keyId = options.keyId;
    this.privateKey = crypto.createPrivateKey(options.privateKeyPem);
    if (
      this.privateKey.asymmetricKeyType !== 'ec' ||
      this.privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
    ) {
      throw new AppError(
        500,
        'OFFLINE_CA_MISCONFIGURED',
        'OFFLINE_CA_PRIVATE_KEY must be an EC NIST P-256 (prime256v1) private key.',
      );
    }
    const pubKey = crypto.createPublicKey(this.privateKey);
    this.publicKeyPem = pubKey.export({ format: 'pem', type: 'spki' }).toString();
    this.publicKeyRaw = extractP256UncompressedPoint(this.publicKeyPem);
  }

  public async getPublicKeyPem(): Promise<string> {
    return this.publicKeyPem;
  }

  public async getPublicKeyRaw(): Promise<Buffer> {
    return Buffer.from(this.publicKeyRaw);
  }

  public async signPayload(payload: Buffer): Promise<Buffer> {
    return crypto.sign('sha256', payload, {
      key: this.privateKey,
      dsaEncoding: 'ieee-p1363',
    });
  }

  public async verifyPayload(payload: Buffer, signature: Buffer): Promise<boolean> {
    return verifyP256SignatureSync(this.publicKeyPem, payload, signature);
  }
}

export class EphemeralTestCertificateSigner implements OfflineCertificateSigner {
  public readonly mode = 'ephemeral-test' as const;
  public readonly keyId: string;
  private readonly privateKey: crypto.KeyObject;
  private readonly publicKeyPem: string;
  private readonly publicKeyRaw: Buffer;

  constructor(options?: { keyId?: string; nodeEnv?: string }) {
    const env = options?.nodeEnv ?? process.env['NODE_ENV'] ?? 'test';
    if (env !== 'test') {
      throw new AppError(
        503,
        'OFFLINE_CA_MISCONFIGURED',
        'EphemeralTestCertificateSigner is permitted only when NODE_ENV=test.',
      );
    }
    this.keyId = options?.keyId ?? 'ws-ca-test-ephemeral-v1';
    const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    this.privateKey = pair.privateKey;
    this.publicKeyPem = pair.publicKey.export({ format: 'pem', type: 'spki' }).toString();
    this.publicKeyRaw = extractP256UncompressedPoint(this.publicKeyPem);
  }

  public async getPublicKeyPem(): Promise<string> {
    return this.publicKeyPem;
  }

  public async getPublicKeyRaw(): Promise<Buffer> {
    return Buffer.from(this.publicKeyRaw);
  }

  public async signPayload(payload: Buffer): Promise<Buffer> {
    return crypto.sign('sha256', payload, {
      key: this.privateKey,
      dsaEncoding: 'ieee-p1363',
    });
  }

  public async verifyPayload(payload: Buffer, signature: Buffer): Promise<boolean> {
    return verifyP256SignatureSync(this.publicKeyPem, payload, signature);
  }
}

export function createOfflineCertificateSigner(
  env: EnvConfig,
  overrides?: {
    kmsClient?: KmsSigningClient;
  },
): OfflineCertificateSigner | null {
  if (env.nodeEnv === 'production') {
    if (!env.offlineCa.configured || env.offlineCa.mode !== 'kms' || !env.offlineCa.kmsKeyVersion) {
      return null;
    }
    return new CloudKmsCertificateSigner({
      keyId: env.offlineCa.keyId,
      kmsKeyVersion: env.offlineCa.kmsKeyVersion,
      publicKeyPem: env.offlineCa.publicKeyPem,
      kmsClient: overrides?.kmsClient,
    });
  }

  if (!env.offlineCa.configured) {
    return null;
  }

  if (env.offlineCa.mode === 'kms' && env.offlineCa.kmsKeyVersion) {
    return new CloudKmsCertificateSigner({
      keyId: env.offlineCa.keyId,
      kmsKeyVersion: env.offlineCa.kmsKeyVersion,
      publicKeyPem: env.offlineCa.publicKeyPem,
      kmsClient: overrides?.kmsClient,
    });
  }

  if (env.offlineCa.mode === 'env' && env.offlineCa.privateKeyPem) {
    return new EnvSecretCertificateSigner({
      keyId: env.offlineCa.keyId,
      privateKeyPem: env.offlineCa.privateKeyPem,
      nodeEnv: env.nodeEnv,
    });
  }

  return null;
}

export function encodeOpCertBody(claims: OpCertClaims): Buffer {
  const caKeyIdBytes = Buffer.from(claims.caKeyId, 'utf8');
  if (caKeyIdBytes.length === 0 || caKeyIdBytes.length > 64) {
    throw new AppError(500, 'INVALID_CA_KEY_ID', 'CA keyId must be between 1 and 64 UTF-8 bytes.');
  }

  const identityRaw = Buffer.from(claims.identityPublicKey, 'base64url');
  const encryptionRaw = Buffer.from(claims.encryptionPublicKey, 'base64url');
  if (identityRaw.length !== 32 || encryptionRaw.length !== 32) {
    throw new AppError(400, 'INVALID_DEVICE_PUBLIC_KEY', 'OPCert device public keys must be 32 bytes.');
  }

  const flags = (claims.relayAuthorized ? 0x01 : 0) | (claims.intakeAuthorized ? 0x02 : 0);
  const roleCode = ROLE_TO_CODE[claims.role];
  const hasOrg = claims.organisationId ? 1 : 0;
  const orgBytes = claims.organisationId ? uuidToBytes(claims.organisationId) : Buffer.alloc(16, 0);

  const issuedAtSec = BigInt(Math.floor(claims.issuedAt.getTime() / 1000));
  const expiresAtSec = BigInt(Math.floor(claims.expiresAt.getTime() / 1000));

  const timeBuf = Buffer.alloc(16);
  timeBuf.writeBigUInt64BE(issuedAtSec, 0);
  timeBuf.writeBigUInt64BE(expiresAtSec, 8);

  return Buffer.concat([
    OPCERT_MAGIC,
    Buffer.from([OPCERT_VERSION, flags]),
    uuidToBytes(claims.certSerial),
    uuidToBytes(claims.deviceId),
    uuidToBytes(claims.userId),
    Buffer.from([roleCode, hasOrg]),
    orgBytes,
    identityRaw,
    encryptionRaw,
    timeBuf,
    Buffer.from([caKeyIdBytes.length]),
    caKeyIdBytes,
  ]);
}

export async function issueSignedOpCertToken(
  signer: OfflineCertificateSigner,
  claims: Omit<OpCertClaims, 'version' | 'caKeyId'>,
): Promise<string> {
  const fullClaims: OpCertClaims = {
    ...claims,
    version: 1,
    caKeyId: signer.keyId,
  };
  const body = encodeOpCertBody(fullClaims);
  const toSign = Buffer.concat([OPCERT_DOMAIN_SEPARATOR, body]);
  const sig = await signer.signPayload(toSign);
  if (sig.length !== OPCERT_SIG_BYTES) {
    throw new AppError(500, 'INVALID_OPCERT_SIGNATURE', 'Expected 64-byte IEEE-P1363 signature.');
  }
  return Buffer.concat([body, sig]).toString('base64url');
}

export function parseOpCertBody(body: Buffer): OpCertClaims {
  const minLength = 4 + 2 + 16 + 16 + 16 + 2 + 16 + 32 + 32 + 16 + 1 + 1;
  if (body.length < minLength) {
    throw new AppError(400, 'INVALID_OPCERT', 'OPCert body is truncated.');
  }
  if (!body.subarray(0, 4).equals(OPCERT_MAGIC)) {
    throw new AppError(400, 'INVALID_OPCERT', 'Invalid OPCert magic header.');
  }
  const version = body[4];
  if (version !== OPCERT_VERSION) {
    throw new AppError(400, 'INVALID_OPCERT_VERSION', `Unsupported OPCert version: ${String(version)}`);
  }
  const flags = body[5]!;
  const relayAuthorized = (flags & 0x01) !== 0;
  const intakeAuthorized = (flags & 0x02) !== 0;

  let offset = 6;
  const certSerial = bytesToUuid(body.subarray(offset, offset + 16));
  offset += 16;
  const deviceId = bytesToUuid(body.subarray(offset, offset + 16));
  offset += 16;
  const userId = bytesToUuid(body.subarray(offset, offset + 16));
  offset += 16;

  const roleCode = body[offset]!;
  const role = CODE_TO_ROLE[roleCode];
  if (!role) {
    throw new AppError(400, 'INVALID_OPCERT_ROLE', 'Unrecognized OPCert role code.');
  }
  const hasOrg = body[offset + 1]!;
  offset += 2;

  const orgRaw = body.subarray(offset, offset + 16);
  const organisationId = hasOrg === 1 ? bytesToUuid(orgRaw) : null;
  offset += 16;

  const identityPublicKey = body.subarray(offset, offset + 32).toString('base64url');
  offset += 32;
  const encryptionPublicKey = body.subarray(offset, offset + 32).toString('base64url');
  offset += 32;

  const issuedAtSec = Number(body.readBigUInt64BE(offset));
  const expiresAtSec = Number(body.readBigUInt64BE(offset + 8));
  offset += 16;

  const caKeyIdLen = body[offset]!;
  offset += 1;
  if (caKeyIdLen === 0 || offset + caKeyIdLen !== body.length) {
    throw new AppError(400, 'INVALID_OPCERT', 'Invalid caKeyId length in OPCert.');
  }
  const caKeyId = body.subarray(offset, offset + caKeyIdLen).toString('utf8');

  return {
    version: 1,
    certSerial,
    deviceId,
    userId,
    role,
    organisationId,
    relayAuthorized,
    intakeAuthorized,
    identityPublicKey,
    encryptionPublicKey,
    issuedAt: new Date(issuedAtSec * 1000),
    expiresAt: new Date(expiresAtSec * 1000),
    caKeyId,
  };
}

export function verifyOpCertToken(
  token: string,
  caPublicKeyPem: string,
  options?: {
    now?: Date;
    revokedDeviceIds?: ReadonlySet<string>;
    revokedCertSerials?: ReadonlySet<string>;
  },
): OpCertClaims {
  const raw = Buffer.from(token, 'base64url');
  if (raw.length <= OPCERT_SIG_BYTES) {
    throw new AppError(400, 'INVALID_OPCERT', 'Malformed OPCert token.');
  }
  const body = raw.subarray(0, raw.length - OPCERT_SIG_BYTES);
  const sig = raw.subarray(raw.length - OPCERT_SIG_BYTES);

  const toVerify = Buffer.concat([OPCERT_DOMAIN_SEPARATOR, body]);
  if (!verifyP256SignatureSync(caPublicKeyPem, toVerify, sig)) {
    throw new AppError(403, 'OPCERT_INVALID_SIGNATURE', 'OPCert signature failed CA verification.');
  }

  const claims = parseOpCertBody(body);
  const now = options?.now ?? new Date();
  const maxTtlMs = OPCERT_TTL_HOURS * 3600 * 1000;
  if (claims.expiresAt.getTime() - claims.issuedAt.getTime() > maxTtlMs) {
    throw new AppError(403, 'OPCERT_TTL_EXCEEDED', 'OPCert exceeds 72-hour maximum validity.');
  }
  if (now.getTime() >= claims.expiresAt.getTime()) {
    throw new AppError(403, 'OPCERT_EXPIRED', 'Offline device certificate has expired.');
  }
  if (now.getTime() < claims.issuedAt.getTime() - 5 * 60 * 1000) {
    throw new AppError(403, 'OPCERT_NOT_YET_VALID', 'Offline device certificate is not yet valid.');
  }
  if (options?.revokedDeviceIds?.has(claims.deviceId)) {
    throw new AppError(403, 'OPCERT_REVOKED', 'Offline device has been revoked in the CRL.');
  }
  if (options?.revokedCertSerials?.has(claims.certSerial)) {
    throw new AppError(403, 'OPCERT_REVOKED', 'Offline certificate serial has been revoked.');
  }

  return claims;
}

function canonicalCrlSigningBytes(input: Omit<SignedCrlBundle, 'signature'>): Buffer {
  const canonicalPayload = JSON.stringify({
    version: input.version,
    caKeyId: input.caKeyId,
    crlEpoch: input.crlEpoch,
    maxFreshnessHours: input.maxFreshnessHours,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
    revokedDevices: [...input.revokedDevices].sort((a, b) =>
      a.deviceId === b.deviceId
        ? a.certSerial.localeCompare(b.certSerial)
        : a.deviceId.localeCompare(b.deviceId),
    ),
  });
  return Buffer.concat([CRL_DOMAIN_SEPARATOR, Buffer.from(canonicalPayload, 'utf8')]);
}

export async function buildSignedCrlBundle(
  signer: OfflineCertificateSigner,
  input: {
    crlEpoch: number;
    issuedAt: Date;
    revokedDevices: SignedCrlEntry[];
  },
): Promise<SignedCrlBundle> {
  const issuedAtSec = Math.floor(input.issuedAt.getTime() / 1000) * 1000;
  const issuedAtDate = new Date(issuedAtSec);
  const expiresAtDate = new Date(issuedAtSec + CRL_MAX_FRESHNESS_HOURS * 3600 * 1000);
  const unsigned: Omit<SignedCrlBundle, 'signature'> = {
    version: 1,
    caKeyId: signer.keyId,
    crlEpoch: input.crlEpoch,
    maxFreshnessHours: CRL_MAX_FRESHNESS_HOURS,
    issuedAt: issuedAtDate.toISOString(),
    expiresAt: expiresAtDate.toISOString(),
    revokedDevices: [...input.revokedDevices].sort((a, b) =>
      a.deviceId === b.deviceId
        ? a.certSerial.localeCompare(b.certSerial)
        : a.deviceId.localeCompare(b.deviceId),
    ),
  };
  const signature = await signer.signPayload(canonicalCrlSigningBytes(unsigned));
  return {
    ...unsigned,
    signature: signature.toString('base64url'),
  };
}

export function verifySignedCrlBundle(
  bundle: SignedCrlBundle,
  caPublicKeyPem: string,
  options?: {
    now?: Date;
    minEpoch?: number;
  },
): void {
  const { signature, ...unsigned } = bundle;
  const sigBuf = Buffer.from(signature, 'base64url');
  if (!verifyP256SignatureSync(caPublicKeyPem, canonicalCrlSigningBytes(unsigned), sigBuf)) {
    throw new AppError(403, 'CRL_INVALID_SIGNATURE', 'Signed CRL failed CA signature verification.');
  }
  const now = options?.now ?? new Date();
  const issuedAt = new Date(bundle.issuedAt);
  const expiresAt = new Date(bundle.expiresAt);
  if (Number.isNaN(issuedAt.getTime()) || Number.isNaN(expiresAt.getTime())) {
    throw new AppError(400, 'CRL_INVALID_TIMESTAMP', 'Signed CRL contains invalid timestamps.');
  }
  const maxFreshnessMs = CRL_MAX_FRESHNESS_HOURS * 3600 * 1000;
  if (expiresAt.getTime() - issuedAt.getTime() > maxFreshnessMs) {
    throw new AppError(403, 'CRL_WINDOW_EXCEEDED', 'CRL exceeds 72-hour maximum freshness window.');
  }
  if (now.getTime() >= expiresAt.getTime() || now.getTime() - issuedAt.getTime() > maxFreshnessMs) {
    throw new AppError(403, 'CRL_STALE', 'CRL has exceeded 72-hour freshness window; failing closed.');
  }
  if (options?.minEpoch !== undefined && bundle.crlEpoch < options.minEpoch) {
    throw new AppError(
      403,
      'CRL_EPOCH_ROLLBACK',
      'CRL epoch is older than the previously verified monotonic epoch.',
    );
  }
}

export async function signKeyBundlePayload(
  signer: OfflineCertificateSigner,
  payloadWithoutSignature: Record<string, unknown>,
): Promise<string> {
  const canonical = Buffer.concat([
    BUNDLE_DOMAIN_SEPARATOR,
    Buffer.from(JSON.stringify(payloadWithoutSignature), 'utf8'),
  ]);
  const sig = await signer.signPayload(canonical);
  return sig.toString('base64url');
}

export function verifyKeyBundlePayload(
  payloadWithoutSignature: Record<string, unknown>,
  signatureBase64Url: string,
  caPublicKeyPem: string,
): boolean {
  const canonical = Buffer.concat([
    BUNDLE_DOMAIN_SEPARATOR,
    Buffer.from(JSON.stringify(payloadWithoutSignature), 'utf8'),
  ]);
  const sig = Buffer.from(signatureBase64Url, 'base64url');
  return verifyP256SignatureSync(caPublicKeyPem, canonical, sig);
}
