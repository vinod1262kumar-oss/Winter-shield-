import { Router } from 'express';
import {
  UpdateOrganisationApprovalSchema,
  UpdateProfileRoleSchema,
  UuidParamSchema,
} from '../../../shared/schemas.ts';
import { createAuthMiddleware, type TokenVerifier } from '../../middleware/authenticate.ts';
import { createRateLimiter } from '../../middleware/rateLimit.ts';
import { validateRequest } from '../../middleware/validate.ts';
import type { DatabaseService } from '../../services/database.ts';
import { createHelpRequestService } from '../../services/helpRequests.ts';

export function createAdminRouter(
  database: DatabaseService,
  tokenVerifier?: TokenVerifier,
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(database, tokenVerifier);
  const service = createHelpRequestService(database);

  const adminLimiter = createRateLimiter({
    keyPrefix: 'admin-actions',
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
  });

  router.use(requireAuth);
  router.use(adminLimiter);

  router.get('/organisations', async (req, res, next) => {
    try {
      const result = await service.listOrganisations(req.actor!);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        success: true,
        data: result,
        requestId: req.requestId,
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/organisations/:id/approval',
    validateRequest({ params: UuidParamSchema, body: UpdateOrganisationApprovalSchema }),
    async (req, res, next) => {
      try {
        const result = await service.updateOrganisationApproval(
          req.actor!,
          req.params.id,
          req.body,
        );
        res.status(200).json({
          success: true,
          data: result,
          requestId: req.requestId,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/profiles/:id/role',
    validateRequest({ params: UuidParamSchema, body: UpdateProfileRoleSchema }),
    async (req, res, next) => {
      try {
        const result = await service.updateProfileRole(req.actor!, req.params.id, req.body);
        res.status(200).json({
          success: true,
          data: result,
          requestId: req.requestId,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
