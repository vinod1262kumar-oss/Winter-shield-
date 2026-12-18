import { Router } from 'express';
import {
  EnrolIntakeDeviceSchema,
  OrgIntakeDeviceParamsSchema,
  OrgIntakeParamsSchema,
} from '../../../shared/schemas.ts';
import { createAuthMiddleware, type TokenVerifier } from '../../middleware/authenticate.ts';
import { createRateLimiter } from '../../middleware/rateLimit.ts';
import { validateRequest } from '../../middleware/validate.ts';
import type { DatabaseService } from '../../services/database.ts';
import type { OfflineMessagingService } from '../../services/offlineMessaging.ts';

export function createOrganisationsRouter(
  database: DatabaseService,
  offlineService: OfflineMessagingService,
  tokenVerifier?: TokenVerifier,
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(database, tokenVerifier);

  const orgLimiter = createRateLimiter({
    keyPrefix: 'org-intake-management',
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
  });

  router.use(requireAuth);
  router.use(orgLimiter);

  router.post(
    '/:orgId/intake-devices',
    validateRequest({ params: OrgIntakeParamsSchema, body: EnrolIntakeDeviceSchema }),
    async (req, res, next) => {
      try {
        const result = await offlineService.enrolIntakeDevice(
          req.actor!,
          req.params.orgId,
          req.body,
        );
        res.setHeader('Cache-Control', 'no-store');
        res.status(201).json({
          success: true,
          data: result,
          requestId: req.requestId,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/:orgId/intake-devices/:deviceKeyId',
    validateRequest({ params: OrgIntakeDeviceParamsSchema }),
    async (req, res, next) => {
      try {
        const result = await offlineService.removeIntakeDevice(
          req.actor!,
          req.params.orgId,
          req.params.deviceKeyId,
        );
        res.setHeader('Cache-Control', 'no-store');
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
