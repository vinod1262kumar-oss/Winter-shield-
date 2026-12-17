import {
  type AccountStatus,
  type AdminOrganisationSummary,
  type AssistanceStatus,
  type AssignHelpRequestInput,
  type AssignmentStatus,
  type CreateHelpRequestInput,
  type HelpRequestView,
  type ListHelpRequestsQuery,
  type OrganisationApprovalStatus,
  type ProfileRole,
  type RequestStatusHistoryView,
  type UpdateAssistanceProgressInput,
  type UpdateHelpRequestStatusInput,
  type UpdateOrganisationApprovalInput,
  type UpdateProfileRoleInput,
  type VerificationStatus,
  type VerifyHelpRequestInput,
} from '../../shared/schemas.ts';
import type { AuthenticatedActor } from '../middleware/authenticate.ts';
import { AppError } from '../middleware/errorHandler.ts';
import type { DatabaseService } from './database.ts';
import {
  assertApprovedOrganisationMembership,
  assertCanReadHelpRequest,
  assertCanUpdateAssistance,
  assertCanVerifyHelpRequest,
  canReadVerificationDetails,
  isCompatibleAssignmentAndAssistanceState,
  isValidAssistanceTransition,
  isValidAssignmentTransition,
  isValidVerificationTransition,
  projectHelpRequestForActor,
  projectHistoryForActor,
  selectMatchingActiveAssignment,
  type StoredHelpRequestRecord,
} from './helpRequestPolicy.ts';
import { logger } from './logger.ts';

function requireDbClient(database: DatabaseService) {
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

export interface HelpRequestService {
  createHelpRequest(
    actor: AuthenticatedActor,
    input: CreateHelpRequestInput,
  ): Promise<HelpRequestView>;
  listHelpRequests(
    actor: AuthenticatedActor,
    query: ListHelpRequestsQuery,
  ): Promise<HelpRequestView[]>;
  getHelpRequestById(actor: AuthenticatedActor, requestId: string): Promise<HelpRequestView>;
  getHelpRequestHistory(
    actor: AuthenticatedActor,
    requestId: string,
  ): Promise<RequestStatusHistoryView[]>;
  recordVerification(
    actor: AuthenticatedActor,
    requestId: string,
    input: VerifyHelpRequestInput,
  ): Promise<HelpRequestView>;
  assignHelpRequest(
    actor: AuthenticatedActor,
    requestId: string,
    input: AssignHelpRequestInput,
  ): Promise<HelpRequestView>;
  updateHelpRequestStatus(
    actor: AuthenticatedActor,
    requestId: string,
    input: UpdateHelpRequestStatusInput,
  ): Promise<HelpRequestView>;
  updateAssistanceProgress(
    actor: AuthenticatedActor,
    requestId: string,
    input: UpdateAssistanceProgressInput,
  ): Promise<HelpRequestView>;
  listOrganisations(actor: AuthenticatedActor): Promise<AdminOrganisationSummary[]>;
  updateOrganisationApproval(
    actor: AuthenticatedActor,
    organisationId: string,
    input: UpdateOrganisationApprovalInput,
  ): Promise<{ id: string; name: string; approvalStatus: OrganisationApprovalStatus }>;
  updateProfileRole(
    actor: AuthenticatedActor,
    profileId: string,
    input: UpdateProfileRoleInput,
  ): Promise<{
    id: string;
    displayName: string;
    role: ProfileRole;
    accountStatus: AccountStatus;
    organisationId: string | null;
  }>;
}

export function createHelpRequestService(database: DatabaseService): HelpRequestService {
  async function loadRequestForActor(
    tx: ReturnType<typeof requireDbClient>,
    actor: AuthenticatedActor,
    requestId: string,
  ): Promise<StoredHelpRequestRecord> {
    const includeVerification = canReadVerificationDetails(actor);
    const record = await tx.emergencyHelpRequest.findUnique({
      where: { id: requestId },
      include: {
        assignments: {
          orderBy: { assignedAt: 'asc' },
        },
        ...(includeVerification
          ? {
              verificationRecords: {
                orderBy: { createdAt: 'asc' },
              },
            }
          : {}),
      },
    });

    if (!record) {
      throw new AppError(404, 'NOT_FOUND', 'Emergency help request was not found.');
    }

    return record as StoredHelpRequestRecord;
  }

  return {
    async createHelpRequest(actor, input) {
      if (actor.role !== 'RESIDENT') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only resident accounts may submit new emergency help requests.',
        );
      }

      const client = requireDbClient(database);
      const created = await client.$transaction(async (tx) => {
        const helpRequest = await tx.emergencyHelpRequest.create({
          data: {
            residentId: actor.id,
            category: input.category,
            description: input.description,
            approximateLocation: input.approximateLocation,
            contactInfo: input.contactInfo ?? null,
            priority: input.priority,
            verificationStatus: 'SUBMITTED',
            assistanceStatus: 'NOT_ASSIGNED',
          },
          include: {
            assignments: true,
          },
        });

        await tx.requestStatusHistory.create({
          data: {
            requestId: helpRequest.id,
            track: 'VERIFICATION',
            previousStatus: 'NONE',
            newStatus: 'SUBMITTED',
            changedById: actor.id,
            reason: 'Emergency help request submitted by resident.',
            isInternal: false,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'HELP_REQUEST_CREATED',
            resourceType: 'emergency_help_request',
            resourceId: helpRequest.id,
            reason: 'Emergency help request created by resident.',
            metadata: {
              category: input.category,
              priority: input.priority,
            },
          },
        });

        return helpRequest as StoredHelpRequestRecord;
      });

      logger.info('Emergency help request created', {
        requestId: created.id,
        actorId: actor.id,
        category: created.category,
        priority: created.priority,
      });

      return projectHelpRequestForActor(actor, created);
    },

    async listHelpRequests(actor, query) {
      const client = requireDbClient(database);
      const baseFilters = {
        ...(query.verificationStatus ? { verificationStatus: query.verificationStatus } : {}),
        ...(query.assistanceStatus ? { assistanceStatus: query.assistanceStatus } : {}),
        ...(query.priority ? { priority: query.priority } : {}),
      };

      let whereClause: Record<string, unknown>;
      if (actor.role === 'PLATFORM_ADMIN') {
        whereClause = baseFilters;
      } else if (actor.role === 'RESIDENT') {
        whereClause = {
          ...baseFilters,
          residentId: actor.id,
        };
      } else if (actor.role === 'ORG_ADMIN') {
        const orgId = assertApprovedOrganisationMembership(actor);
        whereClause = {
          ...baseFilters,
          assignments: {
            some: {
              organisationId: orgId,
              assignmentStatus: { notIn: ['DECLINED', 'CANCELLED'] },
            },
          },
        };
      } else if (actor.role === 'RESPONDER') {
        if (actor.organisationId && actor.organisationApprovalStatus !== 'APPROVED') {
          throw new AppError(
            403,
            'ORGANISATION_NOT_APPROVED',
            'Responders from unapproved organisations cannot access incident requests.',
          );
        }
        const approvedOrgId =
          actor.organisationId && actor.organisationApprovalStatus === 'APPROVED'
            ? actor.organisationId
            : null;
        whereClause = {
          ...baseFilters,
          assignments: {
            some: {
              assignmentStatus: { notIn: ['DECLINED', 'CANCELLED'] },
              OR: [
                { responderId: actor.id },
                ...(approvedOrgId ? [{ organisationId: approvedOrgId }] : []),
              ],
            },
          },
        };
      } else {
        throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions.');
      }

      const includeVerification = canReadVerificationDetails(actor);
      const records = await client.emergencyHelpRequest.findMany({
        where: whereClause,
        orderBy: { createdAt: 'desc' },
        take: query.limit,
        skip: query.offset,
        include: {
          assignments: {
            orderBy: { assignedAt: 'asc' },
          },
          ...(includeVerification
            ? {
                verificationRecords: {
                  orderBy: { createdAt: 'asc' },
                },
              }
            : {}),
        },
      });

      return (records as StoredHelpRequestRecord[]).map((record) =>
        projectHelpRequestForActor(actor, record),
      );
    },

    async getHelpRequestById(actor, requestId) {
      const client = requireDbClient(database);
      const record = await loadRequestForActor(client, actor, requestId);
      assertCanReadHelpRequest(actor, record);
      return projectHelpRequestForActor(actor, record);
    },

    async getHelpRequestHistory(actor, requestId) {
      const client = requireDbClient(database);
      const record = await loadRequestForActor(client, actor, requestId);
      assertCanReadHelpRequest(actor, record);

      const history = await client.requestStatusHistory.findMany({
        where: { requestId },
        orderBy: { createdAt: 'asc' },
      });

      return projectHistoryForActor(actor, history);
    },

    async recordVerification(actor, requestId, input) {
      const client = requireDbClient(database);

      const updated = await client.$transaction(async (tx) => {
        const txClient = tx as unknown as ReturnType<typeof requireDbClient>;
        const existing = await loadRequestForActor(txClient, actor, requestId);
        assertCanVerifyHelpRequest(actor, existing);

        if (!isValidVerificationTransition(existing.verificationStatus, input.outcome)) {
          throw new AppError(
            409,
            'INVALID_STATUS_TRANSITION',
            `Cannot transition verification status from ${existing.verificationStatus} to ${input.outcome}.`,
          );
        }

        await txClient.emergencyHelpRequest.update({
          where: { id: requestId },
          data: {
            verificationStatus: input.outcome,
          },
        });

        await txClient.verificationRecord.create({
          data: {
            requestId,
            organisationId: actor.organisationId,
            verifierId: actor.id,
            outcome: input.outcome,
            notes: input.notes,
          },
        });

        const publicReason = `Verification status updated to ${input.outcome}.`;
        await txClient.requestStatusHistory.create({
          data: {
            requestId,
            track: 'VERIFICATION',
            previousStatus: existing.verificationStatus,
            newStatus: input.outcome,
            changedById: actor.id,
            reason: publicReason,
            isInternal: false,
          },
        });

        if (input.reason && input.reason.trim() !== publicReason) {
          await txClient.requestStatusHistory.create({
            data: {
              requestId,
              track: 'VERIFICATION',
              previousStatus: existing.verificationStatus,
              newStatus: input.outcome,
              changedById: actor.id,
              reason: input.reason,
              isInternal: true,
            },
          });
        }

        await txClient.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'HELP_REQUEST_VERIFIED',
            resourceType: 'emergency_help_request',
            resourceId: requestId,
            reason: input.reason ?? publicReason,
            metadata: {
              previousVerificationStatus: existing.verificationStatus,
              newVerificationStatus: input.outcome,
              verificationRecordCreated: true,
            },
          },
        });

        return loadRequestForActor(txClient, actor, requestId);
      });

      logger.info('Emergency help request verification recorded', {
        requestId,
        actorId: actor.id,
        outcome: input.outcome,
      });

      return projectHelpRequestForActor(actor, updated);
    },

    async assignHelpRequest(actor, requestId, input) {
      if (actor.role !== 'PLATFORM_ADMIN' && actor.role !== 'ORG_ADMIN') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only approved organisation administrators or platform administrators may assign requests.',
        );
      }

      const client = requireDbClient(database);

      const updated = await client.$transaction(async (tx) => {
        const txClient = tx as unknown as ReturnType<typeof requireDbClient>;
        const existing = await loadRequestForActor(txClient, actor, requestId);

        if (existing.assistanceStatus === 'RESOLVED') {
          throw new AppError(
            409,
            'INVALID_STATUS_TRANSITION',
            'Resolved emergency requests cannot be assigned or reopened.',
          );
        }

        let targetOrganisationId: string | null = input.organisationId ?? null;
        const targetResponderId: string | null = input.responderId ?? null;

        if (actor.role === 'ORG_ADMIN') {
          const actorOrgId = assertApprovedOrganisationMembership(actor);
          const orgAssigned = existing.assignments.some(
            (a) =>
              a.organisationId === actorOrgId &&
              a.assignmentStatus !== 'DECLINED' &&
              a.assignmentStatus !== 'CANCELLED',
          );

          if (!orgAssigned) {
            throw new AppError(
              403,
              'FORBIDDEN',
              'Organisation administrators may only manage assignments for requests assigned to their organisation.',
            );
          }

          if (targetOrganisationId && targetOrganisationId !== actorOrgId) {
            throw new AppError(
              403,
              'FORBIDDEN',
              'Organisation administrators cannot assign requests to another organisation.',
            );
          }

          if (targetOrganisationId === null && targetResponderId === null) {
            targetOrganisationId = actorOrgId;
          }
        }

        if (targetOrganisationId) {
          const org = await txClient.organisation.findUnique({
            where: { id: targetOrganisationId },
          });
          if (!org) {
            throw new AppError(404, 'ORGANISATION_NOT_FOUND', 'Target organisation was not found.');
          }
          if (org.approvalStatus !== 'APPROVED') {
            throw new AppError(
              409,
              'ORGANISATION_NOT_APPROVED',
              'Cannot assign emergency requests to an unapproved organisation.',
            );
          }
        }

        if (targetResponderId) {
          const responder = await txClient.profile.findUnique({
            where: { id: targetResponderId },
            include: { organisation: { select: { approvalStatus: true } } },
          });
          if (!responder) {
            throw new AppError(404, 'RESPONDER_NOT_FOUND', 'Target responder profile was not found.');
          }
          if (responder.accountStatus !== 'ACTIVE' || responder.role !== 'RESPONDER') {
            throw new AppError(
              409,
              'INVALID_RESPONDER',
              'Target user must be an active responder account.',
            );
          }
          if (
            actor.role === 'ORG_ADMIN' &&
            responder.organisationId !== actor.organisationId
          ) {
            throw new AppError(
              403,
              'FORBIDDEN',
              'Organisation administrators may only assign responders within their own organisation.',
            );
          }
          if (
            responder.organisationId &&
            responder.organisation?.approvalStatus !== 'APPROVED'
          ) {
            throw new AppError(
              409,
              'ORGANISATION_NOT_APPROVED',
              'Cannot assign a responder belonging to an unapproved organisation.',
            );
          }
        }

        if (targetOrganisationId) {
          const existingOrgAssignment = existing.assignments.find(
            (a) => a.organisationId === targetOrganisationId,
          );
          if (existingOrgAssignment) {
            const nextOrgAssignmentStatus: AssignmentStatus =
              existingOrgAssignment.assignmentStatus === 'CANCELLED' ||
              existingOrgAssignment.assignmentStatus === 'DECLINED'
                ? 'PENDING'
                : existingOrgAssignment.assignmentStatus;
            await txClient.requestAssignment.update({
              where: { id: existingOrgAssignment.id },
              data: {
                assignmentStatus: nextOrgAssignmentStatus,
                assignedById: actor.id,
                ...(input.notes !== undefined ? { notes: input.notes } : {}),
              },
            });
          } else {
            await txClient.requestAssignment.create({
              data: {
                requestId,
                organisationId: targetOrganisationId,
                responderId: null,
                assignmentStatus: 'PENDING',
                assignedById: actor.id,
                notes: input.notes ?? null,
              },
            });
          }
        }

        if (targetResponderId) {
          const existingResponderAssignment = existing.assignments.find(
            (a) => a.responderId === targetResponderId,
          );
          if (existingResponderAssignment) {
            const nextResponderAssignmentStatus: AssignmentStatus =
              existingResponderAssignment.assignmentStatus === 'CANCELLED' ||
              existingResponderAssignment.assignmentStatus === 'DECLINED'
                ? 'PENDING'
                : existingResponderAssignment.assignmentStatus;
            await txClient.requestAssignment.update({
              where: { id: existingResponderAssignment.id },
              data: {
                assignmentStatus: nextResponderAssignmentStatus,
                assignedById: actor.id,
                ...(input.notes !== undefined ? { notes: input.notes } : {}),
              },
            });
          } else {
            await txClient.requestAssignment.create({
              data: {
                requestId,
                organisationId: null,
                responderId: targetResponderId,
                assignmentStatus: 'PENDING',
                assignedById: actor.id,
                notes: input.notes ?? null,
              },
            });
          }
        }

        let nextAssistanceStatus: AssistanceStatus = existing.assistanceStatus;
        if (
          existing.assistanceStatus === 'NOT_ASSIGNED' ||
          existing.assistanceStatus === 'UNABLE_TO_PROVIDE'
        ) {
          if (!isValidAssistanceTransition(existing.assistanceStatus, 'ASSIGNED')) {
            throw new AppError(
              409,
              'INVALID_STATUS_TRANSITION',
              `Cannot transition assistance status from ${existing.assistanceStatus} to ASSIGNED.`,
            );
          }
          nextAssistanceStatus = 'ASSIGNED';
          await txClient.emergencyHelpRequest.update({
            where: { id: requestId },
            data: { assistanceStatus: 'ASSIGNED' },
          });

          await txClient.requestStatusHistory.create({
            data: {
              requestId,
              track: 'ASSISTANCE',
              previousStatus: existing.assistanceStatus,
              newStatus: 'ASSIGNED',
              changedById: actor.id,
              reason:
                existing.assistanceStatus === 'UNABLE_TO_PROVIDE'
                  ? 'Request reassigned for coordinated response.'
                  : 'Request assigned for coordinated response.',
              isInternal: false,
            },
          });
        }

        await txClient.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'HELP_REQUEST_ASSIGNED',
            resourceType: 'emergency_help_request',
            resourceId: requestId,
            reason: input.notes ?? 'Emergency help request assigned.',
            metadata: {
              targetOrganisationId,
              targetResponderId,
              previousAssistanceStatus: existing.assistanceStatus,
              newAssistanceStatus: nextAssistanceStatus,
            },
          },
        });

        return loadRequestForActor(txClient, actor, requestId);
      });

      logger.info('Emergency help request assigned', {
        requestId,
        actorId: actor.id,
      });

      return projectHelpRequestForActor(actor, updated);
    },

    async updateHelpRequestStatus(actor, requestId, input) {
      if (input.track === 'VERIFICATION') {
        const nextStatus = input.status as VerificationStatus;
        const client = requireDbClient(database);

        const updated = await client.$transaction(async (tx) => {
          const txClient = tx as unknown as ReturnType<typeof requireDbClient>;
          const existing = await loadRequestForActor(txClient, actor, requestId);
          assertCanVerifyHelpRequest(actor, existing);

          if (!isValidVerificationTransition(existing.verificationStatus, nextStatus)) {
            throw new AppError(
              409,
              'INVALID_STATUS_TRANSITION',
              `Cannot transition verification status from ${existing.verificationStatus} to ${nextStatus}.`,
            );
          }

          await txClient.emergencyHelpRequest.update({
            where: { id: requestId },
            data: { verificationStatus: nextStatus },
          });

          if (input.notes && nextStatus !== 'SUBMITTED') {
            await txClient.verificationRecord.create({
              data: {
                requestId,
                organisationId: actor.organisationId,
                verifierId: actor.id,
                outcome: nextStatus,
                notes: input.notes,
              },
            });
          }

          const publicReason = `Verification status updated to ${nextStatus}.`;
          await txClient.requestStatusHistory.create({
            data: {
              requestId,
              track: 'VERIFICATION',
              previousStatus: existing.verificationStatus,
              newStatus: nextStatus,
              changedById: actor.id,
              reason: publicReason,
              isInternal: false,
            },
          });

          if (input.reason.trim() !== publicReason) {
            await txClient.requestStatusHistory.create({
              data: {
                requestId,
                track: 'VERIFICATION',
                previousStatus: existing.verificationStatus,
                newStatus: nextStatus,
                changedById: actor.id,
                reason: input.reason,
                isInternal: true,
              },
            });
          }

          await txClient.auditLog.create({
            data: {
              actorId: actor.id,
              action: 'HELP_REQUEST_VERIFICATION_STATUS_UPDATED',
              resourceType: 'emergency_help_request',
              resourceId: requestId,
              reason: input.reason,
              metadata: {
                track: 'VERIFICATION',
                previousStatus: existing.verificationStatus,
                newStatus: nextStatus,
              },
            },
          });

          return loadRequestForActor(txClient, actor, requestId);
        });

        return projectHelpRequestForActor(actor, updated);
      }

      return this.updateAssistanceProgress(actor, requestId, {
        assistanceStatus: input.status as AssistanceStatus,
        reason: input.reason,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      });
    },

    async updateAssistanceProgress(actor, requestId, input) {
      const client = requireDbClient(database);

      const updated = await client.$transaction(async (tx) => {
        const txClient = tx as unknown as ReturnType<typeof requireDbClient>;
        const existing = await loadRequestForActor(txClient, actor, requestId);
        assertCanUpdateAssistance(actor, existing);

        const statusChanging = input.assistanceStatus !== existing.assistanceStatus;
        if (existing.assistanceStatus === 'RESOLVED') {
          throw new AppError(
            409,
            'INVALID_STATUS_TRANSITION',
            'Resolved assistance requests cannot be transitioned.',
          );
        }

        if (statusChanging && !isValidAssistanceTransition(existing.assistanceStatus, input.assistanceStatus)) {
          throw new AppError(
            409,
            'INVALID_STATUS_TRANSITION',
            `Cannot transition assistance status from ${existing.assistanceStatus} to ${input.assistanceStatus}.`,
          );
        }

        if (!statusChanging && input.assignmentStatus === undefined && input.notes === undefined) {
          throw new AppError(
            409,
            'INVALID_STATUS_TRANSITION',
            `Assistance status is already ${existing.assistanceStatus}.`,
          );
        }

        if (input.assignmentStatus !== undefined || input.notes !== undefined) {
          const matchingAssignment = selectMatchingActiveAssignment(actor, existing.assignments);

          if (!matchingAssignment) {
            throw new AppError(
              404,
              'ASSIGNMENT_NOT_FOUND',
              'No active assignment was found for this actor on the request.',
            );
          }

          let inferredAssignmentStatus: AssignmentStatus = matchingAssignment.assignmentStatus;
          if (input.assignmentStatus === undefined) {
            if (input.assistanceStatus === 'IN_PROGRESS' && inferredAssignmentStatus === 'PENDING') {
              inferredAssignmentStatus = 'IN_PROGRESS';
            } else if (input.assistanceStatus === 'RESOLVED') {
              inferredAssignmentStatus = 'COMPLETED';
            } else if (
              input.assistanceStatus === 'UNABLE_TO_PROVIDE' ||
              input.assistanceStatus === 'NOT_ASSIGNED'
            ) {
              inferredAssignmentStatus =
                actor.role === 'PLATFORM_ADMIN' ? 'CANCELLED' : 'DECLINED';
            }
          }

          const nextAssignmentStatus: AssignmentStatus =
            input.assignmentStatus ?? inferredAssignmentStatus;

          if (!isValidAssignmentTransition(matchingAssignment.assignmentStatus, nextAssignmentStatus)) {
            throw new AppError(
              409,
              'INVALID_STATUS_TRANSITION',
              `Cannot transition assignment status from ${matchingAssignment.assignmentStatus} to ${nextAssignmentStatus}.`,
            );
          }

          if (!isCompatibleAssignmentAndAssistanceState(input.assistanceStatus, nextAssignmentStatus)) {
            throw new AppError(
              409,
              'INVALID_STATUS_TRANSITION',
              `Assignment status ${nextAssignmentStatus} is incompatible with assistance status ${input.assistanceStatus}.`,
            );
          }

          await txClient.requestAssignment.update({
            where: { id: matchingAssignment.id },
            data: {
              assignmentStatus: nextAssignmentStatus,
              ...(input.notes !== undefined ? { notes: input.notes } : {}),
            },
          });
        } else if (statusChanging) {
          if (input.assistanceStatus === 'IN_PROGRESS') {
            const matchingAssignment = selectMatchingActiveAssignment(actor, existing.assignments);
            if (matchingAssignment && matchingAssignment.assignmentStatus === 'PENDING') {
              await txClient.requestAssignment.update({
                where: { id: matchingAssignment.id },
                data: { assignmentStatus: 'IN_PROGRESS' },
              });
            }
          } else if (input.assistanceStatus === 'UNABLE_TO_PROVIDE') {
            if (actor.role === 'ORG_ADMIN' || actor.role === 'RESPONDER') {
              const matchingAssignment = selectMatchingActiveAssignment(actor, existing.assignments);
              if (matchingAssignment) {
                await txClient.requestAssignment.update({
                  where: { id: matchingAssignment.id },
                  data: { assignmentStatus: 'DECLINED' },
                });
              }
            } else {
              await txClient.requestAssignment.updateMany({
                where: {
                  requestId,
                  assignmentStatus: { notIn: ['CANCELLED', 'DECLINED', 'COMPLETED'] },
                },
                data: { assignmentStatus: 'CANCELLED' },
              });
            }
          } else if (input.assistanceStatus === 'RESOLVED') {
            await txClient.requestAssignment.updateMany({
              where: {
                requestId,
                assignmentStatus: { in: ['ACCEPTED', 'IN_PROGRESS'] },
              },
              data: { assignmentStatus: 'COMPLETED' },
            });
            await txClient.requestAssignment.updateMany({
              where: {
                requestId,
                assignmentStatus: { in: ['PENDING'] },
              },
              data: { assignmentStatus: 'CANCELLED' },
            });
          }
        }

        if (statusChanging) {
          await txClient.emergencyHelpRequest.update({
            where: { id: requestId },
            data: { assistanceStatus: input.assistanceStatus },
          });

          await txClient.requestStatusHistory.create({
            data: {
              requestId,
              track: 'ASSISTANCE',
              previousStatus: existing.assistanceStatus,
              newStatus: input.assistanceStatus,
              changedById: actor.id,
              reason: input.reason,
              isInternal: false,
            },
          });
        }

        if (input.assistanceStatus === 'NOT_ASSIGNED') {
          await txClient.requestAssignment.updateMany({
            where: {
              requestId,
              assignmentStatus: { notIn: ['CANCELLED', 'DECLINED'] },
            },
            data: {
              assignmentStatus: 'CANCELLED',
            },
          });
        }

        await txClient.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'HELP_REQUEST_ASSISTANCE_UPDATED',
            resourceType: 'emergency_help_request',
            resourceId: requestId,
            reason: input.reason,
            metadata: {
              track: 'ASSISTANCE',
              previousStatus: existing.assistanceStatus,
              newStatus: input.assistanceStatus,
              ...(input.assignmentStatus ? { assignmentStatus: input.assignmentStatus } : {}),
            },
          },
        });

        return loadRequestForActor(txClient, actor, requestId);
      });

      logger.info('Emergency help request assistance updated', {
        requestId,
        actorId: actor.id,
        assistanceStatus: updated.assistanceStatus,
      });

      return projectHelpRequestForActor(actor, updated);
    },

    async listOrganisations(actor) {
      if (actor.role !== 'PLATFORM_ADMIN') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only platform administrators may view partner organisations.',
        );
      }

      const client = requireDbClient(database);
      const organisations = await client.organisation.findMany({
        select: {
          id: true,
          name: true,
          approvalStatus: true,
        },
        orderBy: { name: 'asc' },
      });

      return organisations.map((org) => ({
        id: org.id,
        name: org.name,
        approvalStatus: org.approvalStatus,
      }));
    },

    async updateOrganisationApproval(actor, organisationId, input) {
      if (actor.role !== 'PLATFORM_ADMIN') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only platform administrators may change organisation approval status.',
        );
      }

      const client = requireDbClient(database);
      const updated = await client.$transaction(async (tx) => {
        const txClient = tx as unknown as ReturnType<typeof requireDbClient>;
        const existing = await txClient.organisation.findUnique({
          where: { id: organisationId },
        });
        if (!existing) {
          throw new AppError(404, 'NOT_FOUND', 'Organisation was not found.');
        }

        const saved = await txClient.organisation.update({
          where: { id: organisationId },
          data: { approvalStatus: input.approvalStatus },
        });

        await txClient.auditLog.create({
          data: {
            actorId: actor.id,
            action: `ORGANISATION_APPROVAL_${input.approvalStatus}`,
            resourceType: 'organisation',
            resourceId: organisationId,
            reason: input.reason,
            metadata: {
              previousApprovalStatus: existing.approvalStatus,
              newApprovalStatus: saved.approvalStatus,
            },
          },
        });

        return saved;
      });

      logger.info('Organisation approval status updated by platform admin', {
        organisationId,
        actorId: actor.id,
        approvalStatus: updated.approvalStatus,
      });

      return {
        id: updated.id,
        name: updated.name,
        approvalStatus: updated.approvalStatus,
      };
    },

    async updateProfileRole(actor, profileId, input) {
      if (actor.role !== 'PLATFORM_ADMIN') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Only platform administrators may manage user roles and permissions.',
        );
      }

      const client = requireDbClient(database);
      const updated = await client.$transaction(
        async (tx) => {
          const txClient = tx as unknown as ReturnType<typeof requireDbClient>;
          const existing = await txClient.profile.findUnique({
            where: { id: profileId },
          });
          if (!existing) {
            throw new AppError(404, 'NOT_FOUND', 'Profile was not found.');
          }

          const nextAccountStatus: AccountStatus =
            input.accountStatus ?? existing.accountStatus;
          const demotingOrDeactivatingAdmin =
            existing.role === 'PLATFORM_ADMIN' &&
            existing.accountStatus === 'ACTIVE' &&
            (input.role !== 'PLATFORM_ADMIN' || nextAccountStatus !== 'ACTIVE');

          if (demotingOrDeactivatingAdmin) {
            if (actor.id === profileId) {
              throw new AppError(
                409,
                'ADMIN_SELF_LOCKOUT_PREVENTED',
                'Platform administrators cannot demote or deactivate their own active administrator account.',
              );
            }

            const otherActiveAdmins = await txClient.profile.count({
              where: {
                role: 'PLATFORM_ADMIN',
                accountStatus: 'ACTIVE',
                id: { not: profileId },
              },
            });
            if (otherActiveAdmins === 0) {
              throw new AppError(
                409,
                'LAST_ADMIN_LOCKOUT_PREVENTED',
                'Cannot demote or deactivate the last active platform administrator.',
              );
            }
          }

          if (input.organisationId) {
            const org = await txClient.organisation.findUnique({
              where: { id: input.organisationId },
            });
            if (!org) {
              throw new AppError(404, 'NOT_FOUND', 'Target organisation was not found.');
            }
          }

          const saved = await txClient.profile.update({
            where: { id: profileId },
            data: {
              role: input.role,
              ...(input.organisationId !== undefined ? { organisationId: input.organisationId } : {}),
              ...(input.accountStatus !== undefined ? { accountStatus: input.accountStatus } : {}),
            },
          });

          await txClient.auditLog.create({
            data: {
              actorId: actor.id,
              action: `PROFILE_ROLE_SET_${input.role}`,
              resourceType: 'profile',
              resourceId: profileId,
              reason: input.reason,
              metadata: {
                previousRole: existing.role,
                newRole: saved.role,
                previousAccountStatus: existing.accountStatus,
                newAccountStatus: saved.accountStatus,
                previousOrganisationId: existing.organisationId,
                newOrganisationId: saved.organisationId,
              },
            },
          });

          return saved;
        },
        { isolationLevel: 'Serializable' },
      );

      logger.info('Profile role updated by platform admin', {
        profileId,
        actorId: actor.id,
        role: updated.role,
      });

      return {
        id: updated.id,
        displayName: updated.displayName,
        role: updated.role,
        accountStatus: updated.accountStatus,
        organisationId: updated.organisationId ?? null,
      };
    },
  };
}
