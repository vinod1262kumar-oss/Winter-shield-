import type { ActorProfileView, HelpRequestView } from '../../shared/schemas.ts';
import type { ApiFailureResult, ApiResult } from './helpRequestsApi.ts';

export type ServerAccessStatus =
  | 'idle'
  | 'checking'
  | 'auth_provider_unconfigured'
  | 'database_unavailable'
  | 'session_expired'
  | 'identity_not_found'
  | 'account_inactive'
  | 'organisation_not_approved'
  | 'active_verified'
  | 'error';

export type VerifiedProjectionCapability =
  | 'unverified_empty'
  | 'resident_projection'
  | 'responder_projection'
  | 'admin_or_org_admin_projection';

export interface ServerAccessEvaluation {
  status: ServerAccessStatus;
  capability: VerifiedProjectionCapability;
  actor: ActorProfileView | null;
  canAccessOperationalDashboards: boolean;
  canSubmitHelpRequest: boolean;
  canAccessOrganisationDashboard: boolean;
  canAccessVolunteerDashboard: boolean;
  errorCode: string | null;
  message: string;
}

export function inferProjectionCapability(
  requests: ReadonlyArray<HelpRequestView>,
): VerifiedProjectionCapability {
  if (requests.length === 0) {
    return 'unverified_empty';
  }

  const hasVerificationRecords = requests.some((req) => req.verificationRecords !== undefined);
  if (hasVerificationRecords) {
    return 'admin_or_org_admin_projection';
  }

  const hasStaffAssignmentDetails = requests.some((req) =>
    (req.assignments ?? []).some(
      (assignment) =>
        assignment.responderId !== undefined ||
        assignment.assignedById !== undefined ||
        assignment.notes !== undefined,
    ),
  );
  if (hasStaffAssignmentDetails) {
    return 'responder_projection';
  }

  return 'resident_projection';
}

function evaluateFailureResult(
  failure: ApiFailureResult,
  actor: ActorProfileView | null = null,
): ServerAccessEvaluation {
  switch (failure.code) {
    case 'AUTH_PROVIDER_UNCONFIGURED':
      return {
        status: 'auth_provider_unconfigured',
        capability: 'unverified_empty',
        actor,
        canAccessOperationalDashboards: false,
        canSubmitHelpRequest: false,
        canAccessOrganisationDashboard: false,
        canAccessVolunteerDashboard: false,
        errorCode: failure.code,
        message:
          'The WinterShield API server does not yet have Supabase JWT verification configured.',
      };
    case 'DATABASE_ERROR':
    case 'DATABASE_UNAVAILABLE':
      return {
        status: 'database_unavailable',
        capability: 'unverified_empty',
        actor,
        canAccessOperationalDashboards: false,
        canSubmitHelpRequest: false,
        canAccessOrganisationDashboard: false,
        canAccessVolunteerDashboard: false,
        errorCode: failure.code,
        message: failure.message,
      };
    case 'UNAUTHENTICATED':
    case 'INVALID_TOKEN':
      return {
        status: 'session_expired',
        capability: 'unverified_empty',
        actor,
        canAccessOperationalDashboards: false,
        canSubmitHelpRequest: false,
        canAccessOrganisationDashboard: false,
        canAccessVolunteerDashboard: false,
        errorCode: failure.code,
        message: 'Your authentication session is invalid or expired. Please sign in with Google again.',
      };
    case 'IDENTITY_NOT_FOUND':
      return {
        status: 'identity_not_found',
        capability: 'unverified_empty',
        actor,
        canAccessOperationalDashboards: false,
        canSubmitHelpRequest: false,
        canAccessOrganisationDashboard: false,
        canAccessVolunteerDashboard: false,
        errorCode: failure.code,
        message:
          'Your Google sign-in succeeded, but no provisioned WinterShield profile exists for this account yet. Elevated dashboards remain locked until authorised provisioning is completed.',
      };
    case 'ACCOUNT_INACTIVE':
      return {
        status: 'account_inactive',
        capability: 'unverified_empty',
        actor,
        canAccessOperationalDashboards: false,
        canSubmitHelpRequest: false,
        canAccessOrganisationDashboard: false,
        canAccessVolunteerDashboard: false,
        errorCode: failure.code,
        message:
          'Your WinterShield profile is currently pending approval or inactive. Operational dashboards remain locked until an administrator activates your account.',
      };
    case 'ORGANISATION_NOT_APPROVED':
    case 'ORGANISATION_MEMBERSHIP_REQUIRED':
      return {
        status: 'organisation_not_approved',
        capability: 'unverified_empty',
        actor,
        canAccessOperationalDashboards: false,
        canSubmitHelpRequest: false,
        canAccessOrganisationDashboard: false,
        canAccessVolunteerDashboard: false,
        errorCode: failure.code,
        message:
          'Your organisation is awaiting authorised approval or is not currently approved. Organisation and responder dashboards remain locked.',
      };
    default:
      return {
        status: 'error',
        capability: 'unverified_empty',
        actor,
        canAccessOperationalDashboards: false,
        canSubmitHelpRequest: false,
        canAccessOrganisationDashboard: false,
        canAccessVolunteerDashboard: false,
        errorCode: failure.code,
        message: failure.message,
      };
  }
}

export function evaluateServerAccessFromMeAndList(
  meResult: ApiResult<ActorProfileView>,
  listResult?: ApiResult<HelpRequestView[]>,
): ServerAccessEvaluation {
  if (!meResult.ok) {
    return evaluateFailureResult(meResult, null);
  }

  const actor = meResult.data;

  if (actor.accountStatus !== 'ACTIVE') {
    return {
      status: 'account_inactive',
      capability: 'unverified_empty',
      actor,
      canAccessOperationalDashboards: false,
      canSubmitHelpRequest: false,
      canAccessOrganisationDashboard: false,
      canAccessVolunteerDashboard: false,
      errorCode: 'ACCOUNT_INACTIVE',
      message:
        'Your WinterShield profile is currently pending approval or inactive. Operational dashboards remain locked until an administrator activates your account.',
    };
  }

  if (
    actor.role === 'ORG_ADMIN' &&
    (!actor.organisationId || actor.organisationApprovalStatus !== 'APPROVED')
  ) {
    return {
      status: 'organisation_not_approved',
      capability: 'unverified_empty',
      actor,
      canAccessOperationalDashboards: false,
      canSubmitHelpRequest: false,
      canAccessOrganisationDashboard: false,
      canAccessVolunteerDashboard: false,
      errorCode: actor.organisationId ? 'ORGANISATION_NOT_APPROVED' : 'ORGANISATION_MEMBERSHIP_REQUIRED',
      message:
        'Your organisation is awaiting authorised approval or is not currently approved. Organisation and responder dashboards remain locked.',
    };
  }

  if (
    actor.role === 'RESPONDER' &&
    actor.organisationId &&
    actor.organisationApprovalStatus !== 'APPROVED'
  ) {
    return {
      status: 'organisation_not_approved',
      capability: 'unverified_empty',
      actor,
      canAccessOperationalDashboards: false,
      canSubmitHelpRequest: false,
      canAccessOrganisationDashboard: false,
      canAccessVolunteerDashboard: false,
      errorCode: 'ORGANISATION_NOT_APPROVED',
      message:
        'Your organisation is awaiting authorised approval or is not currently approved. Organisation and responder dashboards remain locked.',
    };
  }

  if (listResult && !listResult.ok) {
    return evaluateFailureResult(listResult, actor);
  }

  switch (actor.role) {
    case 'PLATFORM_ADMIN':
      return {
        status: 'active_verified',
        capability: 'admin_or_org_admin_projection',
        actor,
        canAccessOperationalDashboards: true,
        canSubmitHelpRequest: false,
        canAccessOrganisationDashboard: true,
        canAccessVolunteerDashboard: true,
        errorCode: null,
        message: 'Verified active platform administrator session.',
      };
    case 'ORG_ADMIN':
      return {
        status: 'active_verified',
        capability: 'admin_or_org_admin_projection',
        actor,
        canAccessOperationalDashboards: true,
        canSubmitHelpRequest: false,
        canAccessOrganisationDashboard: true,
        canAccessVolunteerDashboard: true,
        errorCode: null,
        message: 'Verified active organisation coordination session.',
      };
    case 'RESPONDER':
      return {
        status: 'active_verified',
        capability: 'responder_projection',
        actor,
        canAccessOperationalDashboards: true,
        canSubmitHelpRequest: false,
        canAccessOrganisationDashboard: false,
        canAccessVolunteerDashboard: true,
        errorCode: null,
        message: 'Verified active volunteer / responder session.',
      };
    case 'RESIDENT':
      return {
        status: 'active_verified',
        capability: 'resident_projection',
        actor,
        canAccessOperationalDashboards: true,
        canSubmitHelpRequest: true,
        canAccessOrganisationDashboard: false,
        canAccessVolunteerDashboard: false,
        errorCode: null,
        message: 'Verified active resident session.',
      };
  }
}

export function evaluateServerAccessFromListResult(
  result: ApiResult<HelpRequestView[]>,
): ServerAccessEvaluation {
  if (!result.ok) {
    return evaluateFailureResult(result, null);
  }

  const capability = inferProjectionCapability(result.data);

  return {
    status: 'active_verified',
    capability,
    actor: null,
    canAccessOperationalDashboards: true,
    canSubmitHelpRequest:
      capability === 'resident_projection' || capability === 'unverified_empty',
    canAccessOrganisationDashboard: capability === 'admin_or_org_admin_projection',
    canAccessVolunteerDashboard:
      capability === 'responder_projection' || capability === 'admin_or_org_admin_projection',
    errorCode: null,
    message:
      capability === 'admin_or_org_admin_projection'
        ? 'Verified active organisation or platform coordination session.'
        : capability === 'responder_projection'
          ? 'Verified active volunteer / responder session.'
          : capability === 'resident_projection'
            ? 'Verified active resident session.'
            : 'Active session verified by the backend with zero returned requests.',
  };
}

export function selectResidentVisibleRequests(
  requests: ReadonlyArray<HelpRequestView>,
  access: ServerAccessEvaluation,
): HelpRequestView[] {
  if (!access.canAccessOperationalDashboards) {
    return [];
  }
  if (access.capability === 'resident_projection' || access.capability === 'unverified_empty') {
    return [...requests];
  }
  return [];
}

export function selectOrganisationVisibleRequests(
  requests: ReadonlyArray<HelpRequestView>,
  access: ServerAccessEvaluation,
): HelpRequestView[] {
  if (!access.canAccessOrganisationDashboard) {
    return [];
  }
  return requests.filter((req) => req.verificationRecords !== undefined);
}

export function selectVolunteerVisibleRequests(
  requests: ReadonlyArray<HelpRequestView>,
  access: ServerAccessEvaluation,
): HelpRequestView[] {
  if (!access.canAccessVolunteerDashboard) {
    return [];
  }
  return requests.filter(
    (req) =>
      req.verificationRecords !== undefined ||
      (req.assignments ?? []).some(
        (assignment) =>
          assignment.responderId !== undefined ||
          assignment.assignedById !== undefined ||
          assignment.notes !== undefined,
      ),
  );
}
