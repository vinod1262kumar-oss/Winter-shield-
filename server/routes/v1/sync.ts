import { Router } from 'express';
import {
  GetOfflinePacketsQuerySchema,
  OfflineDeliveryAckBatchSchema,
  SyncOfflinePacketsSchema,
} from '../../../shared/schemas.ts';
import { createAuthMiddleware, type TokenVerifier } from '../../middleware/authenticate.ts';
import { createRateLimiter } from '../../middleware/rateLimit.ts';
import { validateRequest } from '../../middleware/validate.ts';
import type { DatabaseService } from '../../services/database.ts';
import type { OfflineMessagingService } from '../../services/offlineMessaging.ts';

export function createSyncRouter(
  database: DatabaseService,
  offlineService: OfflineMessagingService,
  tokenVerifier?: TokenVerifier,
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(database, tokenVerifier);

  const syncWriteLimiter = createRateLimiter({
    keyPrefix: 'offline-sync-write',
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
  });

  const syncReadLimiter = createRateLimiter({
    keyPrefix: 'offline-sync-read',
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
  });

  router.use(requireAuth);

  router.post(
    '/offline-packets',
    syncWriteLimiter,
    validateRequest({ body: SyncOfflinePacketsSchema }),
    async (req, res, next) => {
      try {
        const result = await offlineService.syncOfflinePackets(req.actor!, req.body);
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

  router.get(
    '/offline-packets',
    syncReadLimiter,
    validateRequest({ query: GetOfflinePacketsQuerySchema }),
    async (req, res, next) => {
      try {
        const result = await offlineService.getOfflinePackets(
          req.actor!,
          req.query as unknown as { deviceKeyId?: string; limit: number },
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

  router.post(
    '/offline-acks',
    syncWriteLimiter,
    validateRequest({ body: OfflineDeliveryAckBatchSchema }),
    async (req, res, next) => {
      try {
        const result = await offlineService.ackOfflinePackets(req.actor!, req.body);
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
