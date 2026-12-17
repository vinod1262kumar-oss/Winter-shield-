import { z } from 'zod';
import { API_VERSION, APP_NAME, APP_VERSION } from './constants.ts';

export const EMERGENCY_NON_DISPATCH_NOTICE =
  'Saving a WinterShield help request does not automatically contact or dispatch emergency services (999/112). In an immediate life-threatening emergency, contact emergency services directly.' as const;

export const ProfileRoleSchema = z.enum([
  'RESIDENT',
  'RESPONDER',
  'ORG_ADMIN',
  'PLATFORM_ADMIN',
]);
export type ProfileRole = z.infer<typeof ProfileRoleSchema>;

export const AccountStatusSchema = z.enum([
  'PENDING',
  'ACTIVE',
  'SUSPENDED',
  'ARCHIVED',
]);
export type AccountStatus = z.infer<typeof AccountStatusSchema>;

export const OrganisationApprovalStatusSchema = z.enum([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'SUSPENDED',
]);
export type OrganisationApprovalStatus = z.infer<typeof OrganisationApprovalStatusSchema>;

export const HelpRequestCategorySchema = z.enum([
  'HEATING_SHELTER',
  'MEDICAL_ASSISTANCE',
  'FOOD_WATER',
  'POWER_OUTAGE',
  'MOBILITY_TRANSPORT',
  'WELLBEING_CHECK',
  'OTHER',
]);
export type HelpRequestCategory = z.infer<typeof HelpRequestCategorySchema>;

export const HelpRequestPrioritySchema = z.enum([
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
]);
export type HelpRequestPriority = z.infer<typeof HelpRequestPrioritySchema>;

export const VerificationStatusSchema = z.enum([
  'SUBMITTED',
  'UNDER_REVIEW',
  'CONFIRMED',
  'UNABLE_TO_VERIFY',
]);
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

export const AssistanceStatusSchema = z.enum([
  'NOT_ASSIGNED',
  'ASSIGNED',
  'IN_PROGRESS',
  'RESOLVED',
  'UNABLE_TO_PROVIDE',
]);
export type AssistanceStatus = z.infer<typeof AssistanceStatusSchema>;

export const AssignmentStatusSchema = z.enum([
  'PENDING',
  'ACCEPTED',
  'DECLINED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
]);
export type AssignmentStatus = z.infer<typeof AssignmentStatusSchema>;

export const VerificationOutcomeSchema = z.enum([
  'UNDER_REVIEW',
  'CONFIRMED',
  'UNABLE_TO_VERIFY',
]);
export type VerificationOutcome = z.infer<typeof VerificationOutcomeSchema>;

export const StatusHistoryTrackSchema = z.enum([
  'VERIFICATION',
  'ASSISTANCE',
]);
export type StatusHistoryTrack = z.infer<typeof StatusHistoryTrackSchema>;

export const UuidParamSchema = z.object({
  id: z.string().uuid('Resource id must be a valid UUID.'),
});

export const CreateHelpRequestSchema = z
  .object({
    category: HelpRequestCategorySchema,
    description: z.string().trim().min(10, 'Description must be at least 10 characters.').max(2000),
    approximateLocation: z
      .string()
      .trim()
      .min(2, 'Approximate location must be at least 2 characters.')
      .max(200),
    contactInfo: z
      .string()
      .trim()
      .min(3, 'Contact information must be at least 3 characters.')
      .max(160)
      .optional(),
    priority: HelpRequestPrioritySchema.default('MEDIUM'),
  })
  .strict();
export type CreateHelpRequestInput = z.infer<typeof CreateHelpRequestSchema>;

export const ListHelpRequestsQuerySchema = z.object({
  verificationStatus: VerificationStatusSchema.optional(),
  assistanceStatus: AssistanceStatusSchema.optional(),
  priority: HelpRequestPrioritySchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListHelpRequestsQuery = z.infer<typeof ListHelpRequestsQuerySchema>;

export const VerifyHelpRequestSchema = z
  .object({
    outcome: VerificationOutcomeSchema,
    notes: z.string().trim().min(3, 'Verification notes are required.').max(2000),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();
export type VerifyHelpRequestInput = z.infer<typeof VerifyHelpRequestSchema>;

export const AssignHelpRequestSchema = z
  .object({
    organisationId: z.string().uuid().optional(),
    responderId: z.string().uuid().optional(),
    notes: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine(
    (value) => Boolean(value.organisationId || value.responderId),
    'At least one of organisationId or responderId must be provided.',
  );
export type AssignHelpRequestInput = z.infer<typeof AssignHelpRequestSchema>;

export const UpdateHelpRequestStatusSchema = z
  .object({
    track: StatusHistoryTrackSchema,
    status: z.string().trim().min(1),
    reason: z.string().trim().min(3, 'Reason for status change is required.').max(500),
    notes: z.string().trim().min(3).max(2000).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.track === 'VERIFICATION') {
      const parsed = VerificationStatusSchema.safeParse(val.status);
      if (!parsed.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['status'],
          message: 'Invalid verification status value.',
        });
      }
    } else {
      const parsed = AssistanceStatusSchema.safeParse(val.status);
      if (!parsed.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['status'],
          message: 'Invalid assistance status value.',
        });
      }
    }
  });
export type UpdateHelpRequestStatusInput = z.infer<typeof UpdateHelpRequestStatusSchema>;

export const UpdateAssistanceProgressSchema = z
  .object({
    assistanceStatus: AssistanceStatusSchema,
    assignmentStatus: AssignmentStatusSchema.optional(),
    reason: z.string().trim().min(3, 'Progress update reason is required.').max(500),
    notes: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export type UpdateAssistanceProgressInput = z.infer<typeof UpdateAssistanceProgressSchema>;

export const UpdateOrganisationApprovalSchema = z
  .object({
    approvalStatus: OrganisationApprovalStatusSchema,
    reason: z.string().trim().min(3, 'Approval decision reason is required.').max(500),
  })
  .strict();
export type UpdateOrganisationApprovalInput = z.infer<typeof UpdateOrganisationApprovalSchema>;

export const UpdateProfileRoleSchema = z
  .object({
    role: ProfileRoleSchema,
    organisationId: z.string().uuid().nullable().optional(),
    accountStatus: AccountStatusSchema.optional(),
    reason: z.string().trim().min(3, 'Role change reason is required.').max(500),
  })
  .strict();
export type UpdateProfileRoleInput = z.infer<typeof UpdateProfileRoleSchema>;

export const ActorProfileSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string(),
  role: ProfileRoleSchema,
  accountStatus: AccountStatusSchema,
  organisationId: z.string().uuid().nullable(),
  organisationApprovalStatus: OrganisationApprovalStatusSchema.nullable(),
});
export type ActorProfileView = z.infer<typeof ActorProfileSchema>;

export const AdminOrganisationSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  approvalStatus: OrganisationApprovalStatusSchema,
});
export type AdminOrganisationSummary = z.infer<typeof AdminOrganisationSummarySchema>;

export const HelpRequestAssignmentViewSchema = z.object({
  id: z.string().uuid(),
  requestId: z.string().uuid(),
  organisationId: z.string().uuid().nullable(),
  responderId: z.string().uuid().nullable().optional(),
  assignmentStatus: AssignmentStatusSchema,
  assignedById: z.string().uuid().nullable().optional(),
  notes: z.string().nullable().optional(),
  assignedAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type HelpRequestAssignmentView = z.infer<typeof HelpRequestAssignmentViewSchema>;

export const VerificationRecordViewSchema = z.object({
  id: z.string().uuid(),
  requestId: z.string().uuid(),
  organisationId: z.string().uuid().nullable(),
  verifierId: z.string().uuid().nullable(),
  outcome: VerificationOutcomeSchema,
  notes: z.string(),
  createdAt: z.string().datetime(),
});
export type VerificationRecordView = z.infer<typeof VerificationRecordViewSchema>;

export const RequestStatusHistoryViewSchema = z.object({
  id: z.string().uuid(),
  requestId: z.string().uuid(),
  track: StatusHistoryTrackSchema,
  previousStatus: z.string(),
  newStatus: z.string(),
  changedById: z.string().uuid().nullable().optional(),
  reason: z.string(),
  createdAt: z.string().datetime(),
});
export type RequestStatusHistoryView = z.infer<typeof RequestStatusHistoryViewSchema>;

export const HelpRequestViewSchema = z.object({
  id: z.string().uuid(),
  residentId: z.string().uuid(),
  category: HelpRequestCategorySchema,
  description: z.string(),
  approximateLocation: z.string(),
  contactInfo: z.string().nullable(),
  priority: HelpRequestPrioritySchema,
  verificationStatus: VerificationStatusSchema,
  assistanceStatus: AssistanceStatusSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  dispatchNotice: z.string(),
  assignments: z.array(HelpRequestAssignmentViewSchema).optional(),
  verificationRecords: z.array(VerificationRecordViewSchema).optional(),
});
export type HelpRequestView = z.infer<typeof HelpRequestViewSchema>;

export const HealthDataSchema = z.object({
  applicationName: z.literal(APP_NAME),
  apiVersion: z.literal(API_VERSION),
  appVersion: z.string().min(1).default(APP_VERSION),
  status: z.literal('ok'),
  timestamp: z.string().datetime(),
});
export type HealthData = z.infer<typeof HealthDataSchema>;

export const ReadinessDatabaseStateSchema = z.enum([
  'connected',
  'unconfigured',
  'unreachable',
]);
export type ReadinessDatabaseState = z.infer<typeof ReadinessDatabaseStateSchema>;

export const ReadinessDatabaseSchema = z.object({
  configured: z.boolean(),
  reachable: z.boolean(),
  state: ReadinessDatabaseStateSchema,
  message: z.string().min(1),
});
export type ReadinessDatabase = z.infer<typeof ReadinessDatabaseSchema>;

export const ReadinessDataSchema = z.object({
  applicationName: z.literal(APP_NAME),
  apiVersion: z.literal(API_VERSION),
  appVersion: z.string().min(1).default(APP_VERSION),
  status: z.enum(['ready', 'unavailable']),
  database: ReadinessDatabaseSchema,
  timestamp: z.string().datetime(),
});
export type ReadinessData = z.infer<typeof ReadinessDataSchema>;

export const ApiErrorDetailSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  details: z.unknown().optional(),
});
export type ApiErrorDetail = z.infer<typeof ApiErrorDetailSchema>;

export const ApiErrorResponseSchema = z.object({
  success: z.literal(false),
  error: ApiErrorDetailSchema,
  requestId: z.string().optional(),
});
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

export function createApiSuccessSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    success: z.literal(true),
    data: dataSchema,
    requestId: z.string().optional(),
  });
}

export const HealthResponseSchema = createApiSuccessSchema(HealthDataSchema);
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ReadinessResponseSchema = createApiSuccessSchema(ReadinessDataSchema);
export type ReadinessResponse = z.infer<typeof ReadinessResponseSchema>;

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  requestId?: string;
}
