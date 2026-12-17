import type { HelpRequestView } from '../../shared/schemas.ts';
import type { ApiResult } from './helpRequestsApi.ts';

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

export function evaluateServerAccessFromListResult(
  result: ApiResult<HelpRequestView[]>,
): ServerAccessEvaluation {
  if (!result.ok) {
    switch (result.code) {
      case 'AUTH_PROVIDER_UNCONFIGURED':
        return {
          status: 'auth_provider_unconfigured',
          capability: 'unverified_empty',
          canAccessOperationalDashboards: false,
          canSubmitHelpRequest: false,
          canAccessOrganisationDashboard: false,
          canAccessVolunteerDashboard: false,
          errorCode: result.code,
          message:
            'The WinterShield API server does not yet have Supabase JWT verification configured.',
        };
      case 'DATABASE_ERROR':
      case 'DATABASE_UNAVAILABLE':
        return {
          status: 'database_unavailable',
          capability: 'unverified_empty',
          canAccessOperationalDashboards: false,
          canSubmitHelpRequest: false,
          canAccessOrganisationDashboard: false,
          canAccessVolunteerDashboard: false,
          errorCode: result.code,
          message: result.message,
        };
      case 'UNAUTHENTICATED':
      case 'INVALID_TOKEN':
        return {
          status: 'session_expired',
          capability: 'unverified_empty',
          canAccessOperationalDashboards: false,
          canSubmitHelpRequest: false,
          canAccessOrganisationDashboard: false,
          canAccessVolunteerDashboard: false,
          errorCode: result.code,
          message: 'Your authentication session is invalid or expired. Please sign in with Google again.',
        };
      case 'IDENTITY_NOT_FOUND':
        return {
          status: 'identity_not_found',
          capability: 'unverified_empty',
          canAccessOperationalDashboards: false,
          canSubmitHelpRequest: false,
          canAccessOrganisationDashboard: false,
          canAccessVolunteerDashboard: false,
          errorCode: result.code,
          message:
            'Your Google sign-in succeeded, but no provisioned WinterShield profile exists for this account yet. Elevated dashboards remain locked until authorised provisioning is completed.',
        };
      case 'ACCOUNT_INACTIVE':
        return {
          status: 'account_inactive',
          capability: 'unverified_empty',
          canAccessOperationalDashboards: false,
          canSubmitHelpRequest: false,
          canAccessOrganisationDashboard: false,
          canAccessVolunteerDashboard: false,
          errorCode: result.code,
          message:
            'Your WinterShield profile is currently pending approval or inactive. Operational dashboards remain locked until an administrator activates your account.',
        };
      case 'ORGANISATION_NOT_APPROVED':
        return {
          status: 'organisation_not_approved',
          capability: 'unverified_empty',
          canAccessOperationalDashboards: false,
          canSubmitHelpRequest: false,
          canAccessOrganisationDashboard: false,
          canAccessVolunteerDashboard: false,
          errorCode: result.code,
          message:
            'Your organisation is awaiting authorised approval or is not currently approved. Organisation and responder dashboards remain locked.',
        };
      default:
        return {
          status: 'error',
          capability: 'unverified_empty',
          canAccessOperationalDashboards: false,
          canSubmitHelpRequest: false,
          canAccessOrganisationDashboard: false,
          canAccessVolunteerDashboard: false,
          errorCode: result.code,
          message: result.message,
        };
    }
  }

  const capability = inferProjectionCapability(result.data);

  return {
    status: 'active_verified',
    capability,
    canAccessOperationalDashboards: true,
    // Backend POST /api/v1/help-requests enforces RESIDENT-only creation server-side.
    // When projection confirms staff-only view, keep resident submission locked on UI too.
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
            : 'Active session verified by the backend; zero requests are currently returned, and GET /api/v1/me is not exposed on the backend to inspect exact profile role metadata.',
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
