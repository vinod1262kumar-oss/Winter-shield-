import {
  EMERGENCY_NON_DISPATCH_NOTICE,
  type AssistanceStatus,
  type AssignmentStatus,
  type HelpRequestAssignmentView,
  type HelpRequestCategory,
  type HelpRequestPriority,
  type HelpRequestView,
  type RequestStatusHistoryView,
  type StatusHistoryTrack,
  type VerificationOutcome,
  type VerificationRecordView,
  type VerificationStatus,
} from '../../shared/schemas.ts';
import type { AuthenticatedActor } from '../middleware/authenticate.ts';
import { AppError } from '../middleware/errorHandler.ts';

export interface StoredAssignmentRecord {
  id: string;
  requestId: string;
  organisationId: string | null;
  responderId: string | null;
  assignmentStatus: AssignmentStatus;
  assignedById: string | null;
  notes: string | null;
  assignedAt: Date;
  updatedAt: Date;
}

export interface StoredVerificationRecord {
  id: string;
  requestId: string;
  organisationId: string | null;
  verifierId: string | null;
  outcome: VerificationOutcome;
  notes: string;
  createdAt: Date;
}

export interface StoredStatusHistoryRecord {
  id: string;
  requestId: string;
  track: StatusHistoryTrack;
  previousStatus: string;
  newStatus: string;
  changedById: string | null;
  reason: string;
  isInternal: boolean;
  createdAt: Date;
}

export interface StoredHelpRequestRecord {
  id: string;
  residentId: string;
  category: HelpRequestCategory;
  description: string;
  approximateLocation: string;
  contactInfo: string | null;
  priority: HelpRequestPriority;
  verificationStatus: VerificationStatus;
  assistanceStatus: AssistanceStatus;
  createdAt: Date;
  updatedAt: Date;
  assignments: StoredAssignmentRecord[];
  verificationRecords?: StoredVerificationRecord[];
}

const VERIFICATION_TRANSITIONS: Record<VerificationStatus, ReadonlyArray<VerificationStatus>> = {
  SUBMITTED: ['UNDER_REVIEW', 'CONFIRMED', 'UNABLE_TO_VERIFY'],
  UNDER_REVIEW: ['CONFIRMED', 'UNABLE_TO_VERIFY'],
  CONFIRMED: ['UNDER_REVIEW', 'UNABLE_TO_VERIFY'],
  UNABLE_TO_VERIFY: ['UNDER_REVIEW', 'CONFIRMED'],
};

const ASSISTANCE_TRANSITIONS: Record<AssistanceStatus, ReadonlyArray<AssistanceStatus>> = {
  NOT_ASSIGNED: ['ASSIGNED', 'UNABLE_TO_PROVIDE'],
  ASSIGNED: ['IN_PROGRESS', 'UNABLE_TO_PROVIDE', 'NOT_ASSIGNED'],
  IN_PROGRESS: ['RESOLVED', 'UNABLE_TO_PROVIDE', 'ASSIGNED'],
  RESOLVED: [],
  UNABLE_TO_PROVIDE: ['ASSIGNED'],
};

const ASSIGNMENT_TRANSITIONS: Record<AssignmentStatus, ReadonlyArray<AssignmentStatus>> = {
  PENDING: ['ACCEPTED', 'DECLINED', 'IN_PROGRESS', 'CANCELLED'],
  ACCEPTED: ['IN_PROGRESS', 'COMPLETED', 'DECLINED', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'DECLINED', 'CANCELLED'],
  DECLINED: [],
  COMPLETED: [],
  CANCELLED: [],
};

const COMPATIBLE_ASSIGNMENT_STATES: Record<
  AssistanceStatus,
  ReadonlyArray<AssignmentStatus>
> = {
  NOT_ASSIGNED: ['DECLINED', 'CANCELLED'],
  ASSIGNED: ['PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED'],
  IN_PROGRESS: ['ACCEPTED', 'IN_PROGRESS'],
  RESOLVED: ['COMPLETED'],
  UNABLE_TO_PROVIDE: ['DECLINED', 'CANCELLED'],
};

export function isValidVerificationTransition(
  current: VerificationStatus,
  next: VerificationStatus,
): boolean {
  return VERIFICATION_TRANSITIONS[current].includes(next);
}

export function isValidAssistanceTransition(
  current: AssistanceStatus,
  next: AssistanceStatus,
): boolean {
  return ASSISTANCE_TRANSITIONS[current].includes(next);
}

export function isValidAssignmentTransition(
  current: AssignmentStatus,
  next: AssignmentStatus,
): boolean {
  if (current === next) {
    return true;
  }
  return ASSIGNMENT_TRANSITIONS[current].includes(next);
}

export function isCompatibleAssignmentAndAssistanceState(
  assistanceStatus: AssistanceStatus,
  assignmentStatus: AssignmentStatus,
): boolean {
  return COMPATIBLE_ASSIGNMENT_STATES[assistanceStatus].includes(assignmentStatus);
}

export function canReadVerificationDetails(actor: AuthenticatedActor): boolean {
  return actor.role === 'ORG_ADMIN' || actor.role === 'PLATFORM_ADMIN';
}

export function assertApprovedOrganisationMembership(actor: AuthenticatedActor): string {
  if (!actor.organisationId) {
    throw new AppError(
      403,
      'ORGANISATION_MEMBERSHIP_REQUIRED',
      'An active organisation membership is required for this operation.',
    );
  }
  if (actor.organisationApprovalStatus !== 'APPROVED') {
    throw new AppError(
      403,
      'ORGANISATION_NOT_APPROVED',
      'Unapproved organisations cannot review, assign, or respond to emergency requests.',
    );
  }
  return actor.organisationId;
}

export function hasOrganisationAssignment(
  assignments: ReadonlyArray<StoredAssignmentRecord>,
  organisationId: string,
): boolean {
  return assignments.some(
    (a) =>
      a.organisationId === organisationId &&
      a.assignmentStatus !== 'DECLINED' &&
      a.assignmentStatus !== 'CANCELLED',
  );
}

export function hasResponderAssignment(
  actor: AuthenticatedActor,
  assignments: ReadonlyArray<StoredAssignmentRecord>,
): boolean {
  return assignments.some(
    (a) =>
      a.assignmentStatus !== 'DECLINED' &&
      a.assignmentStatus !== 'CANCELLED' &&
      (a.responderId === actor.id ||
        (actor.organisationId !== null &&
          actor.organisationApprovalStatus === 'APPROVED' &&
          a.organisationId === actor.organisationId)),
  );
}

export function selectMatchingActiveAssignment(
  actor: AuthenticatedActor,
  assignments: ReadonlyArray<StoredAssignmentRecord>,
): StoredAssignmentRecord | undefined {
  const active = assignments.filter(
    (a) => a.assignmentStatus !== 'CANCELLED' && a.assignmentStatus !== 'DECLINED',
  );

  if (actor.role === 'RESPONDER') {
    const directMatch = active.find((a) => a.responderId === actor.id);
    if (directMatch) {
      return directMatch;
    }
    if (actor.organisationId && actor.organisationApprovalStatus === 'APPROVED') {
      return (
        active.find(
          (a) => a.organisationId === actor.organisationId && a.responderId === null,
        ) ?? active.find((a) => a.organisationId === actor.organisationId)
      );
    }
    return undefined;
  }

  if (actor.role === 'ORG_ADMIN') {
    if (!actor.organisationId || actor.organisationApprovalStatus !== 'APPROVED') {
      return undefined;
    }
    return active.find((a) => a.organisationId === actor.organisationId);
  }

  if (actor.role === 'PLATFORM_ADMIN') {
    return active.find((a) => a.organisationId !== null) ?? active[0];
  }

  return undefined;
}

export function assertCanReadHelpRequest(
  actor: AuthenticatedActor,
  request: StoredHelpRequestRecord,
): void {
  if (actor.role === 'PLATFORM_ADMIN') {
    return;
  }

  if (actor.role === 'RESIDENT') {
    if (request.residentId !== actor.id) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Residents may only access their own emergency help requests.',
      );
    }
    return;
  }

  if (actor.role === 'ORG_ADMIN') {
    const orgId = assertApprovedOrganisationMembership(actor);
    if (!hasOrganisationAssignment(request.assignments, orgId)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Organisation administrators may only access requests assigned to their organisation.',
      );
    }
    return;
  }

  if (actor.role === 'RESPONDER') {
    if (actor.organisationId && actor.organisationApprovalStatus !== 'APPROVED') {
      throw new AppError(
        403,
        'ORGANISATION_NOT_APPROVED',
        'Responders from unapproved organisations cannot access incident requests.',
      );
    }
    if (!hasResponderAssignment(actor, request.assignments)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Responders may only access assigned or explicitly shared incidents.',
      );
    }
    return;
  }

  throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions.');
}

export function assertCanVerifyHelpRequest(
  actor: AuthenticatedActor,
  request: StoredHelpRequestRecord,
): void {
  if (actor.role === 'PLATFORM_ADMIN') {
    return;
  }

  if (actor.role === 'ORG_ADMIN') {
    const orgId = assertApprovedOrganisationMembership(actor);
    if (!hasOrganisationAssignment(request.assignments, orgId)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Organisations may only verify requests assigned or shared with their organisation.',
      );
    }
    return;
  }

  throw new AppError(
    403,
    'FORBIDDEN',
    'Only approved organisations or platform administrators may record verification outcomes.',
  );
}

export function assertCanUpdateAssistance(
  actor: AuthenticatedActor,
  request: StoredHelpRequestRecord,
): void {
  if (actor.role === 'PLATFORM_ADMIN') {
    return;
  }

  if (actor.role === 'ORG_ADMIN') {
    const orgId = assertApprovedOrganisationMembership(actor);
    if (!hasOrganisationAssignment(request.assignments, orgId)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Organisations may only update assistance for assigned requests.',
      );
    }
    return;
  }

  if (actor.role === 'RESPONDER') {
    if (actor.organisationId && actor.organisationApprovalStatus !== 'APPROVED') {
      throw new AppError(
        403,
        'ORGANISATION_NOT_APPROVED',
        'Responders from unapproved organisations cannot update assistance progress.',
      );
    }
    if (!hasResponderAssignment(actor, request.assignments)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Responders may only update assistance progress for assigned incidents.',
      );
    }
    return;
  }

  throw new AppError(
    403,
    'FORBIDDEN',
    'Residents cannot modify assistance or verification state directly.',
  );
}

export function projectHelpRequestForActor(
  actor: AuthenticatedActor,
  request: StoredHelpRequestRecord,
): HelpRequestView {
  const isResident = actor.role === 'RESIDENT';

  const assignments: HelpRequestAssignmentView[] = request.assignments.map((assignment) => ({
    id: assignment.id,
    requestId: assignment.requestId,
    organisationId: assignment.organisationId,
    ...(isResident
      ? {}
      : {
          responderId: assignment.responderId,
          assignedById: assignment.assignedById,
          notes: assignment.notes,
        }),
    assignmentStatus: assignment.assignmentStatus,
    assignedAt: assignment.assignedAt.toISOString(),
    updatedAt: assignment.updatedAt.toISOString(),
  }));

  const base: HelpRequestView = {
    id: request.id,
    residentId: request.residentId,
    category: request.category,
    description: request.description,
    approximateLocation: request.approximateLocation,
    contactInfo: request.contactInfo,
    priority: request.priority,
    verificationStatus: request.verificationStatus,
    assistanceStatus: request.assistanceStatus,
    createdAt: request.createdAt.toISOString(),
    updatedAt: request.updatedAt.toISOString(),
    dispatchNotice: EMERGENCY_NON_DISPATCH_NOTICE,
    assignments,
  };

  if (canReadVerificationDetails(actor) && request.verificationRecords) {
    const verificationRecords: VerificationRecordView[] = request.verificationRecords.map(
      (record) => ({
        id: record.id,
        requestId: record.requestId,
        organisationId: record.organisationId,
        verifierId: record.verifierId,
        outcome: record.outcome,
        notes: record.notes,
        createdAt: record.createdAt.toISOString(),
      }),
    );
    base.verificationRecords = verificationRecords;
  }

  return base;
}

export function projectHistoryForActor(
  actor: AuthenticatedActor,
  entries: ReadonlyArray<StoredStatusHistoryRecord>,
): RequestStatusHistoryView[] {
  const isResident = actor.role === 'RESIDENT';
  const hideInternal = isResident || actor.role === 'RESPONDER';

  return entries
    .filter((entry) => !hideInternal || !entry.isInternal)
    .map((entry) => ({
      id: entry.id,
      requestId: entry.requestId,
      track: entry.track,
      previousStatus: entry.previousStatus,
      newStatus: entry.newStatus,
      ...(isResident ? {} : { changedById: entry.changedById }),
      reason: entry.reason,
      createdAt: entry.createdAt.toISOString(),
    }));
}
