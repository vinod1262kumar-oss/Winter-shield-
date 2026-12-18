import { Router } from 'express';
import { UpdateCommunicationConsentSchema } from '../../../shared/schemas.ts';
import { createAuthMiddleware, type TokenVerifier } from '../../middleware/authenticate.ts';
import { createRateLimiter } from '../../middleware/rateLimit.ts';
import { validateRequest } from '../../middleware/validate.ts';
import type { DatabaseService } from '../../services/database.ts';
import type { OfflineMessagingService } from '../../services/offlineMessaging.ts';

export function createMeRouter(
  database: DatabaseService,
  tokenVerifier?: TokenVerifier,
  offlineService?: OfflineMessagingService,
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(database, tokenVerifier);

  const consentLimiter = createRateLimiter({
    keyPrefix: 'me-communication-consent',
    windowMs: 5 * 60 * 1000,
    maxRequests: 40,
  });

  router.use(requireAuth);

  router.get('/', (req, res) => {
    const actor = req.actor!;
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      success: true,
      data: {
        id: actor.id,
        displayName: actor.displayName,
        role: actor.role,
        accountStatus: actor.accountStatus,
        organisationId: actor.organisationId,
        organisationApprovalStatus: actor.organisationApprovalStatus,
      },
      requestId: req.requestId,
    });
  });

  if (offlineService) {
    router.get('/communication-consent', consentLimiter, async (req, res, next) => {
      try {
        const result = await offlineService.getCommunicationConsent(req.actor!);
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

    router.put(
      '/communication-consent',
      consentLimiter,
      validateRequest({ body: UpdateCommunicationConsentSchema }),
      async (req, res, next) => {
        try {
          const result = await offlineService.updateCommunicationConsent(req.actor!, req.body);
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
  }

  return router;
}
