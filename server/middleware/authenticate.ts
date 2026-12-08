import type { NextFunction, Request, Response } from 'express';
import type {
  AccountStatus,
  OrganisationApprovalStatus,
  ProfileRole,
} from '../../shared/schemas.ts';
import type { DatabaseService } from '../services/database.ts';
import { AppError } from './errorHandler.ts';

export interface VerifiedTokenIdentity {
  subject?: string;
  profileId?: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface TokenVerifier {
  verifyAccessToken(token: string): Promise<VerifiedTokenIdentity | null>;
}

export interface AuthenticatedActor {
  id: string;
  displayName: string;
  role: ProfileRole;
  accountStatus: AccountStatus;
  organisationId: string | null;
  organisationApprovalStatus: OrganisationApprovalStatus | null;
}

declare global {
  namespace Express {
    interface Request {
      actor?: AuthenticatedActor;
    }
  }
}

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer' || !parts[1]) {
    return null;
  }
  return parts[1];
}

export function createAuthMiddleware(
  database: DatabaseService,
  tokenVerifier?: TokenVerifier,
) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      if (!token) {
        throw new AppError(
          401,
          'UNAUTHENTICATED',
          'Authentication is required to access this resource.',
        );
      }

      if (!tokenVerifier) {
        throw new AppError(
          503,
          'AUTH_PROVIDER_UNCONFIGURED',
          'Server authentication provider is not yet configured; request rejected fail-closed.',
        );
      }

      let verified: VerifiedTokenIdentity | null = null;
      try {
        verified = await tokenVerifier.verifyAccessToken(token);
      } catch {
        verified = null;
      }

      const subject = (verified?.subject ?? verified?.profileId ?? '').trim();
      if (!subject) {
        throw new AppError(
          401,
          'INVALID_TOKEN',
          'Authentication token is invalid or expired.',
        );
      }

      const client = database.getClient();
      if (!client) {
        throw new AppError(
          503,
          'DATABASE_UNAVAILABLE',
          'Database service is currently unavailable.',
        );
      }

      let profile = await client.profile.findFirst({
        where: { authSubject: subject },
        include: {
          organisation: {
            select: {
              id: true,
              approvalStatus: true,
            },
          },
        },
      });

      if (!profile && UUID_PATTERN.test(subject)) {
        profile = await client.profile.findFirst({
          where: {
            id: subject,
            authSubject: null,
          },
          include: {
            organisation: {
              select: {
                id: true,
                approvalStatus: true,
              },
            },
          },
        });
      }

      if (!profile) {
        throw new AppError(
          401,
          'IDENTITY_NOT_FOUND',
          'Authenticated user profile was not found.',
        );
      }

      if (profile.accountStatus !== 'ACTIVE') {
        throw new AppError(
          403,
          'ACCOUNT_INACTIVE',
          'User account is not active for this operation.',
        );
      }

      req.actor = {
        id: profile.id,
        displayName: profile.displayName,
        role: profile.role,
        accountStatus: profile.accountStatus,
        organisationId: profile.organisation?.id ?? profile.organisationId ?? null,
        organisationApprovalStatus: profile.organisation?.approvalStatus ?? null,
      };

      next();
    } catch (err) {
      next(err);
    }
  };
}
