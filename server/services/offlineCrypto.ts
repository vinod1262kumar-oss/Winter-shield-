import crypto from 'node:crypto';
import {
  MAX_PACKET_ENVELOPE_BYTES,
  OFFLINE_PACKET_MAX_TTL_HOURS,
  type OfflineTargetType,
} from '../../shared/schemas.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  bytesToUuid,
  type SignedCrlBundle,
  uuidToBytes,
  verifyOpCertToken,
  verifySignedCrlBundle,
} from './offlineCerts.ts';

// ASN.1 DER prefixes for canonical 32-byte raw Ed25519 and X25519 keys (Android Tink _RAW interop)
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

const ENVELOPE_MAGIC = Buffer.from('WSOF', 'ascii');
const ENVELOPE_VERSION = 1;
const NONCE_BYTES = 12;
const GCM_TAG_BYTES = 16;
const MATCH_TAG_BYTES = 16;
const WRAPPED_CEK_BYTES = 32 + GCM_TAG_BYTES;
const HEADER_METADATA_BYTES = 41; // ver(1) + packetId(16) + createdAt(8) + expiresAt(8) + epoch(4) + targetType(1) + reserved(3)

const INNER_SIG_DOMAIN = Buffer.from('WinterShield-OfflineMsg-v1\0', 'utf8');
const CONTENT_AAD_DOMAIN = Buffer.from('WinterShield-Content-v1\0', 'utf8');
const WRAP_KDF_DOMAIN = Buffer.from('WinterShield-CEK-Wrap-v1\0', 'utf8');
const MATCH_TAG_DOMAIN = Buffer.from('WinterShield-Match-v1\0', 'utf8');
const WRAP_AAD_DOMAIN = Buffer.from('WinterShield-WrapAAD-v1\0', 'utf8');
const ROUTING_BOX_KDF_DOMAIN = Buffer.from('WinterShield-RoutingBox-v1\0', 'utf8');
const ROUTING_BOX_AAD_DOMAIN = Buffer.from('WinterShield-RoutingBoxAAD-v1\0', 'utf8');
const ROUTING_BOX_MAGIC = Buffer.from('WSRB', 'ascii');

export function rawEd25519PublicToKeyObject(raw32: Buffer): crypto.KeyObject {
  if (raw32.length !== 32 || !raw32.some((b) => b !== 0)) {
    throw new AppError(400, 'INVALID_ED25519_KEY', 'Ed25519 public key must be 32 non-zero bytes.');
  }
  return crypto.createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw32]),
    format: 'der',
    type: 'spki',
  });
}

export function rawEd25519PrivateToKeyObject(seed32: Buffer): crypto.KeyObject {
  if (seed32.length !== 32) {
    throw new AppError(400, 'INVALID_ED25519_KEY', 'Ed25519 private seed must be 32 bytes.');
  }
  return crypto.createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed32]),
    format: 'der',
    type: 'pkcs8',
  });
}

export function rawX25519PublicToKeyObject(raw32: Buffer): crypto.KeyObject {
  if (raw32.length !== 32 || !raw32.some((b) => b !== 0)) {
    throw new AppError(400, 'INVALID_X25519_KEY', 'X25519 public key must be 32 non-zero bytes.');
  }
  return crypto.createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, raw32]),
    format: 'der',
    type: 'spki',
  });
}

export function rawX25519PrivateToKeyObject(raw32: Buffer): crypto.KeyObject {
  if (raw32.length !== 32) {
    throw new AppError(400, 'INVALID_X25519_KEY', 'X25519 private key must be 32 bytes.');
  }
  return crypto.createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, raw32]),
    format: 'der',
    type: 'pkcs8',
  });
}

export function spkiDerToRaw32(spkiDer: Buffer): Buffer {
  if (spkiDer.length !== 44) {
    throw new AppError(400, 'INVALID_SPKI_KEY', 'Expected 44-byte DER SPKI for 32-byte key.');
  }
  return Buffer.from(spkiDer.subarray(12, 44));
}

export function pkcs8DerToRaw32(pkcs8Der: Buffer): Buffer {
  if (pkcs8Der.length !== 48) {
    throw new AppError(400, 'INVALID_PKCS8_KEY', 'Expected 48-byte DER PKCS8 for 32-byte key.');
  }
  return Buffer.from(pkcs8Der.subarray(16, 48));
}

export function assertValidDeviceKeyPairBase64Url(
  identityPublicKey: string,
  encryptionPublicKey: string,
): { identityRaw: Buffer; encryptionRaw: Buffer } {
  const identityRaw = Buffer.from(identityPublicKey, 'base64url');
  const encryptionRaw = Buffer.from(encryptionPublicKey, 'base64url');
  try {
    rawEd25519PublicToKeyObject(identityRaw);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, 'INVALID_ED25519_KEY', 'Invalid Ed25519 public key.');
  }
  try {
    const encKey = rawX25519PublicToKeyObject(encryptionRaw);
    const eph = crypto.generateKeyPairSync('x25519');
    const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: encKey });
    if (!shared.some((b) => b !== 0)) {
      throw new AppError(400, 'WEAK_X25519_KEY', 'Low-order X25519 public key is rejected.');
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, 'INVALID_X25519_KEY', 'Invalid X25519 public key.');
  }
  return { identityRaw, encryptionRaw };
}

export function computeKeyFingerprint(
  identityPublicKey: string,
  encryptionPublicKey: string,
): string {
  const idRaw = Buffer.from(identityPublicKey, 'base64url');
  const encRaw = Buffer.from(encryptionPublicKey, 'base64url');
  return crypto
    .createHash('sha256')
    .update(Buffer.from('WinterShield-KeyFP-v1\0', 'utf8'))
    .update(idRaw)
    .update(encRaw)
    .digest('hex');
}

export function computeRoutingEpoch(date: Date = new Date()): number {
  return Math.floor(date.getTime() / (24 * 3600 * 1000));
}

export function generateTestDeviceKeyMaterial(): {
  identityPublicKey: string;
  identityPrivateSeed: string;
  encryptionPublicKey: string;
  encryptionPrivateRaw: string;
} {
  const ed = crypto.generateKeyPairSync('ed25519');
  const x = crypto.generateKeyPairSync('x25519');
  return {
    identityPublicKey: spkiDerToRaw32(ed.publicKey.export({ format: 'der', type: 'spki' })).toString(
      'base64url',
    ),
    identityPrivateSeed: pkcs8DerToRaw32(
      ed.privateKey.export({ format: 'der', type: 'pkcs8' }),
    ).toString('base64url'),
    encryptionPublicKey: spkiDerToRaw32(x.publicKey.export({ format: 'der', type: 'spki' })).toString(
      'base64url',
    ),
    encryptionPrivateRaw: pkcs8DerToRaw32(
      x.privateKey.export({ format: 'der', type: 'pkcs8' }),
    ).toString('base64url'),
  };
}

export function generateX25519KeyPair(): { publicKeyBase64Url: string; privateKeyBase64Url: string } {
  const x = crypto.generateKeyPairSync('x25519');
  return {
    publicKeyBase64Url: spkiDerToRaw32(x.publicKey.export({ format: 'der', type: 'spki' })).toString(
      'base64url',
    ),
    privateKeyBase64Url: pkcs8DerToRaw32(
      x.privateKey.export({ format: 'der', type: 'pkcs8' }),
    ).toString('base64url'),
  };
}

export function deriveX25519PublicBase64Url(privateKeyBase64Url: string): string {
  const priv = rawX25519PrivateToKeyObject(Buffer.from(privateKeyBase64Url, 'base64url'));
  const pub = crypto.createPublicKey(priv);
  return spkiDerToRaw32(pub.export({ format: 'der', type: 'spki' })).toString('base64url');
}

interface PacketHeaderMetadata {
  protocolVersion: 1;
  packetId: string;
  createdAtSec: number;
  expiresAtSec: number;
  routingHintEpoch: number;
  targetType: OfflineTargetType;
}

function encodeHeaderMetadata(meta: PacketHeaderMetadata): Buffer {
  const out = Buffer.alloc(HEADER_METADATA_BYTES, 0);
  out[0] = meta.protocolVersion;
  uuidToBytes(meta.packetId).copy(out, 1);
  out.writeBigUInt64BE(BigInt(meta.createdAtSec), 17);
  out.writeBigUInt64BE(BigInt(meta.expiresAtSec), 25);
  out.writeUInt32BE(meta.routingHintEpoch, 33);
  out[37] = meta.targetType === 'RESPONDER_USER' ? 1 : 2;
  // bytes 38..40 reserved 0
  return out;
}

function decodeHeaderMetadata(buf: Buffer): PacketHeaderMetadata {
  if (buf.length !== HEADER_METADATA_BYTES) {
    throw new AppError(400, 'INVALID_ENVELOPE_HEADER', 'Envelope header metadata must be 41 bytes.');
  }
  const protocolVersion = buf[0];
  if (protocolVersion !== 1) {
    throw new AppError(400, 'UNSUPPORTED_PROTOCOL_VERSION', 'Unsupported offline packet version.');
  }
  const packetId = bytesToUuid(buf.subarray(1, 17));
  const createdAtSec = Number(buf.readBigUInt64BE(17));
  const expiresAtSec = Number(buf.readBigUInt64BE(25));
  const routingHintEpoch = buf.readUInt32BE(33);
  const targetCode = buf[37];
  if (targetCode !== 1 && targetCode !== 2) {
    throw new AppError(400, 'INVALID_TARGET_TYPE', 'Unknown offline packet target type.');
  }
  return {
    protocolVersion: 1,
    packetId,
    createdAtSec,
    expiresAtSec,
    routingHintEpoch,
    targetType: targetCode === 1 ? 'RESPONDER_USER' : 'ORGANISATION_INTAKE',
  };
}

export interface RecipientTargetKey {
  deviceKeyId: string;
  encryptionPublicKey: string;
}

export interface InnerEmergencyMessage {
  version: 1;
  packetId: string;
  messageType: 'EMERGENCY_HELP_REQUEST' | 'RESIDENT_UPDATE' | 'STATUS_NOTE';
  category?: string;
  urgency?: string;
  approximateLocation?: string;
  body: string;
  createdAt: string;
}

export interface ServerRoutingBoxPayload {
  version: 1;
  packetId: string;
  routingHintEpoch: number;
  targetType: OfflineTargetType;
  targetUserId: string | null;
  targetOrganisationId: string | null;
  clientCreatedAt: string;
  expiresAt: string;
}

export interface SealedOfflinePacketBundle {
  packetId: string;
  protocolVersion: 1;
  routingHintEpoch: number;
  recipientKeyMatchTag: string;
  sealedEnvelope: string;
  serverRoutingBox: string;
  envelopeSha256: string;
  clientCreatedAt: string;
  expiresAt: string;
}

function deriveWrapKeyAndMatchTag(params: {
  x25519PrivateKey: crypto.KeyObject;
  peerPublicKeyRaw: Buffer;
  ephPubRaw: Buffer;
  recipientPubRaw: Buffer;
  headerBytes: Buffer;
  packetIdBytes: Buffer;
  epoch: number;
}): { wrapKey: Buffer; keyMatchTag: Buffer } {
  const peerPubObj = rawX25519PublicToKeyObject(params.peerPublicKeyRaw);
  const shared = crypto.diffieHellman({
    privateKey: params.x25519PrivateKey,
    publicKey: peerPubObj,
  });
  if (!shared.some((b) => b !== 0)) {
    throw new AppError(400, 'ECDH_FAILED', 'Invalid X25519 shared secret.');
  }
  const salt = crypto
    .createHash('sha256')
    .update(params.ephPubRaw)
    .update(params.recipientPubRaw)
    .digest();
  const info = Buffer.concat([WRAP_KDF_DOMAIN, params.headerBytes]);
  const wrapKey = Buffer.from(crypto.hkdfSync('sha256', shared, salt, info, 32));
  const epochBuf = Buffer.alloc(4);
  epochBuf.writeUInt32BE(params.epoch, 0);
  const tagFull = crypto
    .createHmac('sha256', wrapKey)
    .update(MATCH_TAG_DOMAIN)
    .update(params.packetIdBytes)
    .update(epochBuf)
    .digest();
  return {
    wrapKey,
    keyMatchTag: tagFull.subarray(0, MATCH_TAG_BYTES),
  };
}

export function sealAndSignOfflinePacket(input: {
  packetId: string;
  senderDeviceId: string;
  senderOpCertToken: string;
  senderEd25519PrivateSeed: string;
  targetType: OfflineTargetType;
  targetUserId: string | null;
  targetOrganisationId: string | null;
  recipients: RecipientTargetKey[];
  serverRoutingPublicKey: string;
  message: InnerEmergencyMessage;
  createdAt?: Date;
  ttlHours?: number;
}): SealedOfflinePacketBundle {
  if (input.recipients.length === 0 || input.recipients.length > 20) {
    throw new AppError(400, 'INVALID_RECIPIENT_LIST', 'Between 1 and 20 recipient device keys are required.');
  }
  const createdAt = input.createdAt ?? new Date();
  const ttlHours = input.ttlHours ?? OFFLINE_PACKET_MAX_TTL_HOURS;
  if (ttlHours <= 0 || ttlHours > OFFLINE_PACKET_MAX_TTL_HOURS) {
    throw new AppError(400, 'INVALID_PACKET_TTL', 'Packet TTL must be between 1 and 48 hours.');
  }
  const createdAtSec = Math.floor(createdAt.getTime() / 1000);
  const expiresAtSec = createdAtSec + Math.floor(ttlHours * 3600);
  const routingHintEpoch = computeRoutingEpoch(new Date(createdAtSec * 1000));

  const headerBytes = encodeHeaderMetadata({
    protocolVersion: 1,
    packetId: input.packetId,
    createdAtSec,
    expiresAtSec,
    routingHintEpoch,
    targetType: input.targetType,
  });

  // 1. Canonical inner sign-then-encrypt signing BEFORE CEK encryption (zero circularity)
  const senderCertBytes = Buffer.from(input.senderOpCertToken, 'base64url');
  const innerPayloadBytes = Buffer.from(JSON.stringify(input.message), 'utf8');
  const senderDeviceBytes = uuidToBytes(input.senderDeviceId);

  const innerSignedMaterial = Buffer.concat([
    INNER_SIG_DOMAIN,
    headerBytes,
    senderDeviceBytes,
    innerPayloadBytes,
  ]);
  const edPriv = rawEd25519PrivateToKeyObject(
    Buffer.from(input.senderEd25519PrivateSeed, 'base64url'),
  );
  const innerSignature = crypto.sign(null, innerSignedMaterial, edPriv); // 64 bytes

  const certLenBuf = Buffer.alloc(2);
  certLenBuf.writeUInt16BE(senderCertBytes.length, 0);
  const payloadLenBuf = Buffer.alloc(4);
  payloadLenBuf.writeUInt32BE(innerPayloadBytes.length, 0);

  const innerEnvelope = Buffer.concat([
    senderDeviceBytes,
    certLenBuf,
    senderCertBytes,
    payloadLenBuf,
    innerPayloadBytes,
    innerSignature,
  ]);

  // 2. Content encryption with fresh random CEK
  const cek = crypto.randomBytes(32);
  const contentNonce = crypto.randomBytes(NONCE_BYTES);
  const contentAad = Buffer.concat([CONTENT_AAD_DOMAIN, headerBytes]);
  const contentCipher = crypto.createCipheriv('aes-256-gcm', cek, contentNonce);
  contentCipher.setAAD(contentAad);
  const contentCiphertext = Buffer.concat([
    contentCipher.update(innerEnvelope),
    contentCipher.final(),
  ]);
  const contentTag = contentCipher.getAuthTag();

  // 3. Content digest binds recipient CEK wrapping to exact ciphertext + header
  const contentDigest = crypto
    .createHash('sha256')
    .update(headerBytes)
    .update(contentNonce)
    .update(contentCiphertext)
    .update(contentTag)
    .digest();

  // 4. Ephemeral X25519 keypair + per-recipient wrapped CEKs + unlinkable keyed match tags
  const eph = crypto.generateKeyPairSync('x25519');
  const ephPubRaw = spkiDerToRaw32(eph.publicKey.export({ format: 'der', type: 'spki' }));
  const packetIdBytes = uuidToBytes(input.packetId);

  const recipientSlots: Buffer[] = [];
  let primaryKeyMatchTagHex = '';

  for (let i = 0; i < input.recipients.length; i += 1) {
    const rec = input.recipients[i]!;
    const recipientPubRaw = Buffer.from(rec.encryptionPublicKey, 'base64url');
    const { wrapKey, keyMatchTag } = deriveWrapKeyAndMatchTag({
      x25519PrivateKey: eph.privateKey,
      peerPublicKeyRaw: recipientPubRaw,
      ephPubRaw,
      recipientPubRaw,
      headerBytes,
      packetIdBytes,
      epoch: routingHintEpoch,
    });
    if (i === 0) {
      primaryKeyMatchTagHex = keyMatchTag.toString('hex');
    }

    const wrapNonce = crypto.randomBytes(NONCE_BYTES);
    const wrapAad = Buffer.concat([WRAP_AAD_DOMAIN, headerBytes, contentDigest]);
    const wrapCipher = crypto.createCipheriv('aes-256-gcm', wrapKey, wrapNonce);
    wrapCipher.setAAD(wrapAad);
    const wrappedCekCipher = Buffer.concat([wrapCipher.update(cek), wrapCipher.final()]);
    const wrappedCekTag = wrapCipher.getAuthTag();

    recipientSlots.push(Buffer.concat([keyMatchTag, wrapNonce, wrappedCekCipher, wrappedCekTag]));
  }

  const ciphertextLenBuf = Buffer.alloc(4);
  ciphertextLenBuf.writeUInt32BE(contentCiphertext.length, 0);

  const envelopeBytes = Buffer.concat([
    ENVELOPE_MAGIC,
    Buffer.from([ENVELOPE_VERSION]),
    headerBytes,
    ephPubRaw,
    Buffer.from([recipientSlots.length]),
    ...recipientSlots,
    contentNonce,
    ciphertextLenBuf,
    contentCiphertext,
    contentTag,
  ]);

  if (envelopeBytes.length > MAX_PACKET_ENVELOPE_BYTES) {
    throw new AppError(413, 'PACKET_TOO_LARGE', 'Sealed offline packet exceeds maximum BLE/sync size.');
  }

  const envelopeSha256 = crypto.createHash('sha256').update(envelopeBytes).digest('hex');

  // 5. Sealed serverRoutingBox encrypted to backend X25519 routing public key
  const serverRoutingBox = sealServerRoutingBox(
    {
      version: 1,
      packetId: input.packetId,
      routingHintEpoch,
      targetType: input.targetType,
      targetUserId: input.targetUserId,
      targetOrganisationId: input.targetOrganisationId,
      clientCreatedAt: new Date(createdAtSec * 1000).toISOString(),
      expiresAt: new Date(expiresAtSec * 1000).toISOString(),
    },
    input.serverRoutingPublicKey,
    envelopeSha256,
  );

  return {
    packetId: input.packetId,
    protocolVersion: 1,
    routingHintEpoch,
    recipientKeyMatchTag: primaryKeyMatchTagHex,
    sealedEnvelope: envelopeBytes.toString('base64url'),
    serverRoutingBox,
    envelopeSha256,
    clientCreatedAt: new Date(createdAtSec * 1000).toISOString(),
    expiresAt: new Date(expiresAtSec * 1000).toISOString(),
  };
}

export function sealServerRoutingBox(
  payload: ServerRoutingBoxPayload,
  serverRoutingPublicKeyBase64Url: string,
  envelopeSha256Hex: string,
): string {
  const serverPubRaw = Buffer.from(serverRoutingPublicKeyBase64Url, 'base64url');
  const serverPubObj = rawX25519PublicToKeyObject(serverPubRaw);
  const eph = crypto.generateKeyPairSync('x25519');
  const ephPubRaw = spkiDerToRaw32(eph.publicKey.export({ format: 'der', type: 'spki' }));
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: serverPubObj });
  if (!shared.some((b) => b !== 0)) {
    throw new AppError(400, 'INVALID_SERVER_ROUTING_KEY', 'Server routing X25519 exchange failed.');
  }

  const salt = crypto.createHash('sha256').update(ephPubRaw).update(serverPubRaw).digest();
  const routingKey = Buffer.from(
    crypto.hkdfSync('sha256', shared, salt, ROUTING_BOX_KDF_DOMAIN, 32),
  );
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const aad = Buffer.concat([ROUTING_BOX_AAD_DOMAIN, Buffer.from(envelopeSha256Hex, 'hex')]);
  const cipher = crypto.createCipheriv('aes-256-gcm', routingKey, nonce);
  cipher.setAAD(aad);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return Buffer.concat([ROUTING_BOX_MAGIC, Buffer.from([1]), ephPubRaw, nonce, ciphertext, tag]).toString(
    'base64url',
  );
}

export function openServerRoutingBox(
  serverRoutingBoxBase64Url: string,
  serverRoutingPrivateKeyBase64Url: string,
  envelopeSha256Hex: string,
): ServerRoutingBoxPayload {
  const raw = Buffer.from(serverRoutingBoxBase64Url, 'base64url');
  const minLen = 4 + 1 + 32 + NONCE_BYTES + GCM_TAG_BYTES + 2;
  if (raw.length < minLen || !raw.subarray(0, 4).equals(ROUTING_BOX_MAGIC) || raw[4] !== 1) {
    throw new AppError(400, 'INVALID_SERVER_ROUTING_BOX', 'Malformed serverRoutingBox header.');
  }
  const ephPubRaw = raw.subarray(5, 37);
  const nonce = raw.subarray(37, 37 + NONCE_BYTES);
  const ciphertextAndTag = raw.subarray(37 + NONCE_BYTES);
  const ciphertext = ciphertextAndTag.subarray(0, ciphertextAndTag.length - GCM_TAG_BYTES);
  const tag = ciphertextAndTag.subarray(ciphertextAndTag.length - GCM_TAG_BYTES);

  const serverPrivRaw = Buffer.from(serverRoutingPrivateKeyBase64Url, 'base64url');
  const serverPrivObj = rawX25519PrivateToKeyObject(serverPrivRaw);
  const serverPubRaw = spkiDerToRaw32(
    crypto.createPublicKey(serverPrivObj).export({ format: 'der', type: 'spki' }),
  );
  const ephPubObj = rawX25519PublicToKeyObject(ephPubRaw);
  const shared = crypto.diffieHellman({ privateKey: serverPrivObj, publicKey: ephPubObj });
  if (!shared.some((b) => b !== 0)) {
    throw new AppError(400, 'INVALID_SERVER_ROUTING_BOX', 'Routing box ECDH rejected.');
  }

  const salt = crypto.createHash('sha256').update(ephPubRaw).update(serverPubRaw).digest();
  const routingKey = Buffer.from(
    crypto.hkdfSync('sha256', shared, salt, ROUTING_BOX_KDF_DOMAIN, 32),
  );
  const aad = Buffer.concat([ROUTING_BOX_AAD_DOMAIN, Buffer.from(envelopeSha256Hex, 'hex')]);

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', routingKey, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext) as ServerRoutingBoxPayload;
    if (
      parsed.version !== 1 ||
      (parsed.targetType !== 'RESPONDER_USER' && parsed.targetType !== 'ORGANISATION_INTAKE')
    ) {
      throw new Error('Invalid target fields');
    }
    return parsed;
  } catch {
    throw new AppError(
      400,
      'INVALID_SERVER_ROUTING_BOX',
      'serverRoutingBox decryption or integrity verification failed.',
    );
  }
}

export function decryptAndVerifyOfflinePacket(input: {
  sealedEnvelopeBase64Url: string;
  recipientEncryptionPublicKey: string;
  recipientEncryptionPrivateKey: string;
  caPublicKeyPem: string;
  signedCrlBundle: SignedCrlBundle;
  seenPacketIds?: Set<string>;
  minCrlEpoch?: number;
  now?: Date;
}): {
  header: PacketHeaderMetadata;
  senderDeviceId: string;
  senderUserId: string;
  senderOrganisationId: string | null;
  message: InnerEmergencyMessage;
} {
  const now = input.now ?? new Date();
  // Fail-closed CRL signature, freshness (<=72h), and monotonic epoch verification first
  verifySignedCrlBundle(input.signedCrlBundle, input.caPublicKeyPem, {
    now,
    minEpoch: input.minCrlEpoch,
  });
  const revokedDeviceIds = new Set(input.signedCrlBundle.revokedDevices.map((d) => d.deviceId));
  const revokedCertSerials = new Set(input.signedCrlBundle.revokedDevices.map((d) => d.certSerial));

  const raw = Buffer.from(input.sealedEnvelopeBase64Url, 'base64url');
  if (raw.length < 4 + 1 + HEADER_METADATA_BYTES + 32 + 1 + NONCE_BYTES + 4 + GCM_TAG_BYTES) {
    throw new AppError(400, 'INVALID_ENVELOPE', 'Sealed offline envelope is truncated.');
  }
  if (!raw.subarray(0, 4).equals(ENVELOPE_MAGIC) || raw[4] !== ENVELOPE_VERSION) {
    throw new AppError(400, 'INVALID_ENVELOPE', 'Invalid sealed envelope magic or version.');
  }

  let offset = 5;
  const headerBytes = raw.subarray(offset, offset + HEADER_METADATA_BYTES);
  const header = decodeHeaderMetadata(headerBytes);
  offset += HEADER_METADATA_BYTES;

  // Replay & expiration checks
  if (now.getTime() >= header.expiresAtSec * 1000) {
    throw new AppError(410, 'PACKET_EXPIRED', 'Offline packet has expired.');
  }
  if (input.seenPacketIds?.has(header.packetId)) {
    throw new AppError(409, 'PACKET_REPLAY_DETECTED', 'Duplicate packetId detected.');
  }

  const ephPubRaw = raw.subarray(offset, offset + 32);
  offset += 32;
  const recipientCount = raw[offset]!;
  offset += 1;
  if (recipientCount < 1 || recipientCount > 20) {
    throw new AppError(400, 'INVALID_RECIPIENT_COUNT', 'Invalid recipient slot count in envelope.');
  }

  const slotSize = MATCH_TAG_BYTES + NONCE_BYTES + WRAPPED_CEK_BYTES;
  if (offset + recipientCount * slotSize + NONCE_BYTES + 4 + GCM_TAG_BYTES > raw.length) {
    throw new AppError(400, 'INVALID_ENVELOPE', 'Truncated recipient slots in sealed envelope.');
  }

  const slotsStart = offset;
  offset += recipientCount * slotSize;

  const contentNonce = raw.subarray(offset, offset + NONCE_BYTES);
  offset += NONCE_BYTES;
  const contentLen = raw.readUInt32BE(offset);
  offset += 4;
  if (offset + contentLen + GCM_TAG_BYTES !== raw.length) {
    throw new AppError(400, 'INVALID_ENVELOPE', 'Envelope ciphertext length mismatch.');
  }
  const contentCiphertext = raw.subarray(offset, offset + contentLen);
  const contentTag = raw.subarray(offset + contentLen, offset + contentLen + GCM_TAG_BYTES);

  // Derive recipient wrap key and locate matching slot via constant-time comparison
  const recPrivObj = rawX25519PrivateToKeyObject(
    Buffer.from(input.recipientEncryptionPrivateKey, 'base64url'),
  );
  const recPubRaw = Buffer.from(input.recipientEncryptionPublicKey, 'base64url');
  const { wrapKey, keyMatchTag } = deriveWrapKeyAndMatchTag({
    x25519PrivateKey: recPrivObj,
    peerPublicKeyRaw: ephPubRaw,
    ephPubRaw,
    recipientPubRaw: recPubRaw,
    headerBytes,
    packetIdBytes: uuidToBytes(header.packetId),
    epoch: header.routingHintEpoch,
  });

  let matchedSlot: { wrapNonce: Buffer; wrappedCek: Buffer } | null = null;
  for (let i = 0; i < recipientCount; i += 1) {
    const slotBase = slotsStart + i * slotSize;
    const slotTag = raw.subarray(slotBase, slotBase + MATCH_TAG_BYTES);
    if (crypto.timingSafeEqual(slotTag, keyMatchTag)) {
      matchedSlot = {
        wrapNonce: raw.subarray(slotBase + MATCH_TAG_BYTES, slotBase + MATCH_TAG_BYTES + NONCE_BYTES),
        wrappedCek: raw.subarray(slotBase + MATCH_TAG_BYTES + NONCE_BYTES, slotBase + slotSize),
      };
      break;
    }
  }

  if (!matchedSlot) {
    throw new AppError(
      403,
      'NOT_AUTHORIZED_RECIPIENT',
      'Current device key is not an authorised recipient for this encrypted packet.',
    );
  }

  const contentDigest = crypto
    .createHash('sha256')
    .update(headerBytes)
    .update(contentNonce)
    .update(contentCiphertext)
    .update(contentTag)
    .digest();

  // Unwrap CEK with contentDigest AAD binding
  let cek: Buffer;
  try {
    const wrapAad = Buffer.concat([WRAP_AAD_DOMAIN, headerBytes, contentDigest]);
    const wrapDecipher = crypto.createDecipheriv('aes-256-gcm', wrapKey, matchedSlot.wrapNonce);
    wrapDecipher.setAAD(wrapAad);
    wrapDecipher.setAuthTag(matchedSlot.wrappedCek.subarray(32));
    cek = Buffer.concat([
      wrapDecipher.update(matchedSlot.wrappedCek.subarray(0, 32)),
      wrapDecipher.final(),
    ]);
  } catch {
    throw new AppError(403, 'CEK_UNWRAP_FAILED', 'Envelope CEK unwrap or integrity check failed.');
  }

  // Decrypt inner envelope
  let innerEnvelope: Buffer;
  try {
    const contentAad = Buffer.concat([CONTENT_AAD_DOMAIN, headerBytes]);
    const contentDecipher = crypto.createDecipheriv('aes-256-gcm', cek, contentNonce);
    contentDecipher.setAAD(contentAad);
    contentDecipher.setAuthTag(contentTag);
    innerEnvelope = Buffer.concat([
      contentDecipher.update(contentCiphertext),
      contentDecipher.final(),
    ]);
  } catch {
    throw new AppError(403, 'PAYLOAD_DECRYPT_FAILED', 'Inner envelope decryption failed.');
  }

  if (innerEnvelope.length < 16 + 2 + 4 + 64) {
    throw new AppError(400, 'INVALID_INNER_ENVELOPE', 'Decrypted inner envelope is truncated.');
  }

  let innerPos = 0;
  const senderDeviceBytes = innerEnvelope.subarray(innerPos, innerPos + 16);
  const senderDeviceId = bytesToUuid(senderDeviceBytes);
  innerPos += 16;

  const certLen = innerEnvelope.readUInt16BE(innerPos);
  innerPos += 2;
  if (innerPos + certLen + 4 + 64 > innerEnvelope.length) {
    throw new AppError(400, 'INVALID_INNER_ENVELOPE', 'Truncated sender OPCert in inner envelope.');
  }
  const senderCertToken = innerEnvelope.subarray(innerPos, innerPos + certLen).toString('base64url');
  innerPos += certLen;

  const payloadLen = innerEnvelope.readUInt32BE(innerPos);
  innerPos += 4;
  if (innerPos + payloadLen + 64 !== innerEnvelope.length) {
    throw new AppError(400, 'INVALID_INNER_ENVELOPE', 'Inner payload length mismatch.');
  }
  const innerPayloadBytes = innerEnvelope.subarray(innerPos, innerPos + payloadLen);
  const innerSig = innerEnvelope.subarray(innerPos + payloadLen, innerPos + payloadLen + 64);

  // Verify sender OPCert against CA & fresh CRL BEFORE trusting sender identity key
  const senderClaims = verifyOpCertToken(senderCertToken, input.caPublicKeyPem, {
    now,
    revokedDeviceIds,
    revokedCertSerials,
  });
  if (senderClaims.deviceId !== senderDeviceId) {
    throw new AppError(403, 'SENDER_DEVICE_MISMATCH', 'Inner sender deviceId does not match OPCert.');
  }

  // Verify inner Ed25519 signature over canonical signed bytes
  const innerSignedMaterial = Buffer.concat([
    INNER_SIG_DOMAIN,
    headerBytes,
    senderDeviceBytes,
    innerPayloadBytes,
  ]);
  const senderEdPub = rawEd25519PublicToKeyObject(
    Buffer.from(senderClaims.identityPublicKey, 'base64url'),
  );
  if (!crypto.verify(null, innerSignedMaterial, senderEdPub, innerSig)) {
    throw new AppError(403, 'INNER_SIGNATURE_INVALID', 'Sender Ed25519 signature verification failed.');
  }

  const message = JSON.parse(innerPayloadBytes.toString('utf8')) as InnerEmergencyMessage;
  if (message.packetId !== header.packetId) {
    throw new AppError(400, 'PACKET_ID_MISMATCH', 'Inner message packetId does not match outer header.');
  }

  input.seenPacketIds?.add(header.packetId);

  return {
    header,
    senderDeviceId: senderClaims.deviceId,
    senderUserId: senderClaims.userId,
    senderOrganisationId: senderClaims.organisationId,
    message,
  };
}
