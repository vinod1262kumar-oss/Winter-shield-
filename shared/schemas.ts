import { z } from 'zod';
import { API_VERSION, APP_NAME, APP_VERSION } from './constants.ts';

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
