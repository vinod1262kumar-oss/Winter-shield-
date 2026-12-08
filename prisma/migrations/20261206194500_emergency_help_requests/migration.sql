-- Additive Migration: Emergency Help Request Workflow (Milestone 03)
-- Preserves all existing foundation tables (profiles, organisations, audit_logs).

-- CreateEnum
CREATE TYPE "HelpRequestCategory" AS ENUM (
    'HEATING_SHELTER',
    'MEDICAL_ASSISTANCE',
    'FOOD_WATER',
    'POWER_OUTAGE',
    'MOBILITY_TRANSPORT',
    'WELLBEING_CHECK',
    'OTHER'
);

-- CreateEnum
CREATE TYPE "HelpRequestPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM (
    'SUBMITTED',
    'UNDER_REVIEW',
    'CONFIRMED',
    'UNABLE_TO_VERIFY'
);

-- CreateEnum
CREATE TYPE "AssistanceStatus" AS ENUM (
    'NOT_ASSIGNED',
    'ASSIGNED',
    'IN_PROGRESS',
    'RESOLVED',
    'UNABLE_TO_PROVIDE'
);

-- CreateEnum
CREATE TYPE "AssignmentStatus" AS ENUM (
    'PENDING',
    'ACCEPTED',
    'DECLINED',
    'IN_PROGRESS',
    'COMPLETED',
    'CANCELLED'
);

-- CreateEnum
CREATE TYPE "VerificationOutcome" AS ENUM (
    'UNDER_REVIEW',
    'CONFIRMED',
    'UNABLE_TO_VERIFY'
);

-- CreateEnum
CREATE TYPE "StatusHistoryTrack" AS ENUM ('VERIFICATION', 'ASSISTANCE');

-- AlterTable
ALTER TABLE "profiles"
    ADD COLUMN "auth_subject" VARCHAR(255),
    ADD COLUMN "organisation_id" UUID;

-- AlterTable
ALTER TABLE "audit_logs"
    ADD COLUMN "reason" VARCHAR(500),
    ADD COLUMN "metadata" JSONB;

-- CreateTable
CREATE TABLE "emergency_help_requests" (
    "id" UUID NOT NULL,
    "resident_id" UUID NOT NULL,
    "category" "HelpRequestCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "approximate_location" VARCHAR(200) NOT NULL,
    "contact_info" VARCHAR(160),
    "priority" "HelpRequestPriority" NOT NULL DEFAULT 'MEDIUM',
    "verification_status" "VerificationStatus" NOT NULL DEFAULT 'SUBMITTED',
    "assistance_status" "AssistanceStatus" NOT NULL DEFAULT 'NOT_ASSIGNED',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "emergency_help_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_status_history" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "track" "StatusHistoryTrack" NOT NULL,
    "previous_status" VARCHAR(40) NOT NULL,
    "new_status" VARCHAR(40) NOT NULL,
    "changed_by_id" UUID,
    "reason" VARCHAR(500) NOT NULL,
    "is_internal" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_assignments" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "organisation_id" UUID,
    "responder_id" UUID,
    "assignment_status" "AssignmentStatus" NOT NULL DEFAULT 'PENDING',
    "assigned_by_id" UUID,
    "notes" VARCHAR(500),
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "request_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "request_assignments_target_check" CHECK ("organisation_id" IS NOT NULL OR "responder_id" IS NOT NULL)
);

-- CreateTable
CREATE TABLE "verification_records" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "organisation_id" UUID,
    "verifier_id" UUID,
    "outcome" "VerificationOutcome" NOT NULL,
    "notes" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "profiles_auth_subject_key" ON "profiles"("auth_subject");

-- CreateIndex
CREATE INDEX "profiles_organisation_id_idx" ON "profiles"("organisation_id");

-- CreateIndex
CREATE INDEX "emergency_help_requests_resident_id_idx" ON "emergency_help_requests"("resident_id");

-- CreateIndex
CREATE INDEX "emergency_help_requests_verification_status_idx" ON "emergency_help_requests"("verification_status");

-- CreateIndex
CREATE INDEX "emergency_help_requests_assistance_status_idx" ON "emergency_help_requests"("assistance_status");

-- CreateIndex
CREATE INDEX "emergency_help_requests_priority_idx" ON "emergency_help_requests"("priority");

-- CreateIndex
CREATE INDEX "emergency_help_requests_created_at_idx" ON "emergency_help_requests"("created_at");

-- CreateIndex
CREATE INDEX "request_status_history_request_id_created_at_idx" ON "request_status_history"("request_id", "created_at");

-- CreateIndex
CREATE INDEX "request_status_history_changed_by_id_idx" ON "request_status_history"("changed_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "request_assignments_request_id_organisation_id_key" ON "request_assignments"("request_id", "organisation_id");

-- CreateIndex
CREATE UNIQUE INDEX "request_assignments_request_id_responder_id_key" ON "request_assignments"("request_id", "responder_id");

-- CreateIndex
CREATE INDEX "request_assignments_request_id_idx" ON "request_assignments"("request_id");

-- CreateIndex
CREATE INDEX "request_assignments_organisation_id_assignment_status_idx" ON "request_assignments"("organisation_id", "assignment_status");

-- CreateIndex
CREATE INDEX "request_assignments_responder_id_assignment_status_idx" ON "request_assignments"("responder_id", "assignment_status");

-- CreateIndex
CREATE INDEX "verification_records_request_id_created_at_idx" ON "verification_records"("request_id", "created_at");

-- CreateIndex
CREATE INDEX "verification_records_organisation_id_idx" ON "verification_records"("organisation_id");

-- CreateIndex
CREATE INDEX "verification_records_verifier_id_idx" ON "verification_records"("verifier_id");

-- AddForeignKey
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_help_requests" ADD CONSTRAINT "emergency_help_requests_resident_id_fkey" FOREIGN KEY ("resident_id") REFERENCES "profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_status_history" ADD CONSTRAINT "request_status_history_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "emergency_help_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_status_history" ADD CONSTRAINT "request_status_history_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_assignments" ADD CONSTRAINT "request_assignments_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "emergency_help_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_assignments" ADD CONSTRAINT "request_assignments_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_assignments" ADD CONSTRAINT "request_assignments_responder_id_fkey" FOREIGN KEY ("responder_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_assignments" ADD CONSTRAINT "request_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_records" ADD CONSTRAINT "verification_records_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "emergency_help_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_records" ADD CONSTRAINT "verification_records_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "organisations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_records" ADD CONSTRAINT "verification_records_verifier_id_fkey" FOREIGN KEY ("verifier_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
