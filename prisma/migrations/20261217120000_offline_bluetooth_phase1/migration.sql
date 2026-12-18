-- Additive Migration: Phase 1 Offline Bluetooth & Cryptographic Trust Foundation
-- Preserves all existing foundation and Milestone 03 tables without destructive changes.

-- CreateEnum
CREATE TYPE "DeviceKeyStatus" AS ENUM ('ACTIVE', 'REVOKED');

-- CreateEnum
CREATE TYPE "IntakeDeviceStatus" AS ENUM ('ACTIVE', 'REVOKED');

-- CreateEnum
CREATE TYPE "OfflineTargetType" AS ENUM ('RESPONDER_USER', 'ORGANISATION_INTAKE');

-- CreateEnum
CREATE TYPE "PacketSyncStatus" AS ENUM (
    'QUEUED',
    'RELAYED',
    'SYNCED',
    'RECIPIENT_ACKED',
    'EXPIRED'
);

-- CreateTable
CREATE TABLE "communication_consents" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "consent_version" VARCHAR(40) NOT NULL,
    "privacy_notice_accepted" BOOLEAN NOT NULL DEFAULT false,
    "bluetooth_enabled" BOOLEAN NOT NULL DEFAULT false,
    "relay_enabled" BOOLEAN NOT NULL DEFAULT false,
    "accepted_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "communication_consents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "communication_consents_relay_requires_bt_check" CHECK (
        NOT "relay_enabled" OR ("privacy_notice_accepted" AND "bluetooth_enabled")
    )
);

-- CreateTable
CREATE TABLE "device_keys" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "device_label" VARCHAR(80) NOT NULL,
    "platform" VARCHAR(32) NOT NULL DEFAULT 'ANDROID',
    "identity_public_key" VARCHAR(128) NOT NULL,
    "encryption_public_key" VARCHAR(128) NOT NULL,
    "key_fingerprint" VARCHAR(128) NOT NULL,
    "key_version" INTEGER NOT NULL DEFAULT 1,
    "status" "DeviceKeyStatus" NOT NULL DEFAULT 'ACTIVE',
    "cert_serial" UUID NOT NULL,
    "cert_issued_at" TIMESTAMPTZ(6) NOT NULL,
    "cert_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "last_refreshed_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "revocation_reason" VARCHAR(160),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "device_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organisation_intake_devices" (
    "id" UUID NOT NULL,
    "organisation_id" UUID NOT NULL,
    "device_key_id" UUID NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "status" "IntakeDeviceStatus" NOT NULL DEFAULT 'ACTIVE',
    "enrolled_by_id" UUID,
    "revoked_by_id" UUID,
    "enrolled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "organisation_intake_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offline_revocations" (
    "id" UUID NOT NULL,
    "device_key_id" UUID NOT NULL,
    "cert_serial" UUID NOT NULL,
    "crl_epoch" INTEGER NOT NULL,
    "reason" VARCHAR(160) NOT NULL,
    "revoked_by_actor_id" UUID,
    "revoked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offline_revocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offline_message_packets" (
    "id" UUID NOT NULL,
    "packet_id" UUID NOT NULL,
    "protocol_version" INTEGER NOT NULL DEFAULT 1,
    "status" "PacketSyncStatus" NOT NULL DEFAULT 'SYNCED',
    "target_type" "OfflineTargetType" NOT NULL,
    "target_user_id" UUID,
    "target_organisation_id" UUID,
    "synced_by_profile_id" UUID,
    "routing_hint_epoch" INTEGER NOT NULL,
    "recipient_key_match_tag" VARCHAR(64) NOT NULL,
    "sealed_envelope" TEXT NOT NULL,
    "payload_sha256" VARCHAR(64) NOT NULL,
    "payload_bytes" INTEGER NOT NULL,
    "hop_count" INTEGER NOT NULL DEFAULT 0,
    "client_created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "synced_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "offline_message_packets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "offline_message_packets_target_check" CHECK (
        ("target_type" = 'RESPONDER_USER' AND "target_user_id" IS NOT NULL AND "target_organisation_id" IS NULL)
        OR
        ("target_type" = 'ORGANISATION_INTAKE' AND "target_organisation_id" IS NOT NULL AND "target_user_id" IS NULL)
    )
);

-- CreateTable
CREATE TABLE "offline_delivery_acks" (
    "id" UUID NOT NULL,
    "packet_id" UUID NOT NULL,
    "acked_by_profile_id" UUID,
    "recipient_device_key_id" UUID NOT NULL,
    "acked_at_client" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offline_delivery_acks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "communication_consents_profile_id_key" ON "communication_consents"("profile_id");
CREATE INDEX "communication_consents_bluetooth_enabled_relay_enabled_idx" ON "communication_consents"("bluetooth_enabled", "relay_enabled");

CREATE UNIQUE INDEX "device_keys_identity_public_key_key" ON "device_keys"("identity_public_key");
CREATE UNIQUE INDEX "device_keys_encryption_public_key_key" ON "device_keys"("encryption_public_key");
CREATE UNIQUE INDEX "device_keys_cert_serial_key" ON "device_keys"("cert_serial");
CREATE INDEX "device_keys_profile_id_status_idx" ON "device_keys"("profile_id", "status");
CREATE INDEX "device_keys_cert_expires_at_idx" ON "device_keys"("cert_expires_at");

CREATE UNIQUE INDEX "organisation_intake_devices_device_key_id_key" ON "organisation_intake_devices"("device_key_id");
CREATE INDEX "organisation_intake_devices_organisation_id_status_idx" ON "organisation_intake_devices"("organisation_id", "status");

CREATE UNIQUE INDEX "offline_revocations_crl_epoch_key" ON "offline_revocations"("crl_epoch");
CREATE INDEX "offline_revocations_device_key_id_idx" ON "offline_revocations"("device_key_id");
CREATE INDEX "offline_revocations_revoked_at_idx" ON "offline_revocations"("revoked_at");

CREATE UNIQUE INDEX "offline_message_packets_packet_id_key" ON "offline_message_packets"("packet_id");
CREATE INDEX "offline_message_packets_target_user_id_status_expires_at_idx" ON "offline_message_packets"("target_user_id", "status", "expires_at");
CREATE INDEX "offline_message_packets_target_organisation_id_status_expires_at_idx" ON "offline_message_packets"("target_organisation_id", "status", "expires_at");
CREATE INDEX "offline_message_packets_expires_at_status_idx" ON "offline_message_packets"("expires_at", "status");
CREATE INDEX "offline_message_packets_synced_by_profile_id_synced_at_idx" ON "offline_message_packets"("synced_by_profile_id", "synced_at");

CREATE UNIQUE INDEX "offline_delivery_acks_packet_id_recipient_device_key_id_key" ON "offline_delivery_acks"("packet_id", "recipient_device_key_id");
CREATE INDEX "offline_delivery_acks_packet_id_idx" ON "offline_delivery_acks"("packet_id");

-- AddForeignKey
ALTER TABLE "communication_consents" ADD CONSTRAINT "communication_consents_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "device_keys" ADD CONSTRAINT "device_keys_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "organisation_intake_devices" ADD CONSTRAINT "organisation_intake_devices_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "organisation_intake_devices" ADD CONSTRAINT "organisation_intake_devices_device_key_id_fkey" FOREIGN KEY ("device_key_id") REFERENCES "device_keys"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "organisation_intake_devices" ADD CONSTRAINT "organisation_intake_devices_enrolled_by_id_fkey" FOREIGN KEY ("enrolled_by_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "organisation_intake_devices" ADD CONSTRAINT "organisation_intake_devices_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "offline_revocations" ADD CONSTRAINT "offline_revocations_device_key_id_fkey" FOREIGN KEY ("device_key_id") REFERENCES "device_keys"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offline_revocations" ADD CONSTRAINT "offline_revocations_revoked_by_actor_id_fkey" FOREIGN KEY ("revoked_by_actor_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "offline_message_packets" ADD CONSTRAINT "offline_message_packets_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "offline_message_packets" ADD CONSTRAINT "offline_message_packets_target_organisation_id_fkey" FOREIGN KEY ("target_organisation_id") REFERENCES "organisations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "offline_message_packets" ADD CONSTRAINT "offline_message_packets_synced_by_profile_id_fkey" FOREIGN KEY ("synced_by_profile_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "offline_delivery_acks" ADD CONSTRAINT "offline_delivery_acks_packet_id_fkey" FOREIGN KEY ("packet_id") REFERENCES "offline_message_packets"("packet_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offline_delivery_acks" ADD CONSTRAINT "offline_delivery_acks_acked_by_profile_id_fkey" FOREIGN KEY ("acked_by_profile_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "offline_delivery_acks" ADD CONSTRAINT "offline_delivery_acks_recipient_device_key_id_fkey" FOREIGN KEY ("recipient_device_key_id") REFERENCES "device_keys"("id") ON DELETE CASCADE ON UPDATE CASCADE;
