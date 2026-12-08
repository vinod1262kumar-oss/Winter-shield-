import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { AppError } from '../../middleware/errorHandler.ts';
import { createRateLimiter } from '../../middleware/rateLimit.ts';
import type { SanitizedPreflightSnapshot } from '../../services/adminBootstrapPreflight.ts';

export interface PreflightDiagnosticOptions {
  enabled: boolean;
  readToken?: string;
  getSnapshot: () => SanitizedPreflightSnapshot | null;
}

const QUERY_TOKEN_PARAM_NAMES = new Set([
  'token',
  'access_token',
  'read_token',
  'preflight_token',
  'auth',
  'authorization',
  'secret',
]);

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

function constantTimeTokenEquals(expectedToken: string, providedToken: string): boolean {
  const expectedDigest = crypto.createHash('sha256').update(expectedToken, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(providedToken, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

export function createInternalRouter(diagnostic?: PreflightDiagnosticOptions): Router {
  const router = Router();

  const diagnosticLimiter = createRateLimiter({
    keyPrefix: 'internal-admin-preflight-diagnostic',
    windowMs: 5 * 60 * 1000,
    maxRequests: 20,
  });

  router.get(
    '/admin-preflight-diagnostic',
    (req: Request, _res: Response, next: NextFunction) => {
      if (!diagnostic?.enabled) {
        next(
          new AppError(
            404,
            'NOT_FOUND',
            `API endpoint ${req.method} ${req.path} was not found.`,
          ),
        );
        return;
      }
      next();
    },
    diagnosticLimiter,
    (req: Request, res: Response, next: NextFunction) => {
      try {
        const hasQueryTokenParam = Object.keys(req.query).some((key) =>
          QUERY_TOKEN_PARAM_NAMES.has(key.toLowerCase()),
        );
        if (hasQueryTokenParam) {
          throw new AppError(
            401,
            'QUERY_TOKEN_FORBIDDEN',
            'Diagnostic token must be supplied via Authorization: Bearer header, never query parameters.',
          );
        }

        const expectedToken = diagnostic?.readToken?.trim();
        if (!expectedToken) {
          throw new AppError(
            503,
            'DIAGNOSTIC_AUTH_UNCONFIGURED',
            'Diagnostic read token is not configured on the server; request rejected fail-closed.',
          );
        }

        const providedToken = extractBearerToken(req.headers.authorization);
        if (!providedToken) {
          throw new AppError(
            401,
            'UNAUTHENTICATED',
            'Authorization: Bearer token is required for diagnostic access.',
          );
        }

        if (!constantTimeTokenEquals(expectedToken, providedToken)) {
          throw new AppError(401, 'INVALID_TOKEN', 'Diagnostic bearer token is invalid.');
        }

        const snapshot = diagnostic?.getSnapshot();
        if (!snapshot) {
          throw new AppError(
            503,
            'PREFLIGHT_RESULT_UNAVAILABLE',
            'Startup preflight result is unavailable.',
          );
        }

        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Pragma', 'no-cache');

        res.status(200).json({
          success: true,
          data: {
            readOnly: snapshot.readOnly,
            outcome: snapshot.outcome,
            canBootstrap: snapshot.canBootstrap,
            checks: snapshot.checks,
            reason: snapshot.reason,
          },
          requestId: req.requestId,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
