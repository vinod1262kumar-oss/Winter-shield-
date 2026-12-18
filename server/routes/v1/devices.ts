import { Router } from 'express';
import {
  DeviceIdParamSchema,
  IntakeKeysQuerySchema,
  RefreshDeviceCertSchema,
  RegisterDeviceSchema,
} from '../../../shared/schemas.ts';
import { createAuthMiddleware, type TokenVerifier } from '../../middleware/authenticate.ts';
import { createRateLimiter } from '../../middleware/rateLimit.ts';
import { validateRequest } from '../../middleware/validate.ts';
import type { DatabaseService } from '../../services/database.ts';
import type { OfflineMessagingService } from '../../services/offlineMessaging.ts';

export function createDevicesRouter(
  database: DatabaseService,
  offlineService: OfflineMessagingService,
  tokenVerifier?: TokenVerifier,
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(database, tokenVerifier);

  const devicesLimiter = createRateLimiter({
    keyPrefix: 'offline-devices',
    windowMs: 5 * 60 * 1000,
    maxRequests: 90,
  });

  router.use(requireAuth);
  router.use(devicesLimiter);

  router.get('/ca-keys', async (req, res, next) => {
    try {
      const result = await offlineService.getCaKeys();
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

  router.get('/revocations', async (req, res, next) => {
    try {
      const result = await offlineService.getSignedRevocations();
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

  router.get(
    '/organisations/intake-keys',
    validateRequest({ query: IntakeKeysQuerySchema }),
    async (req, res, next) => {
      try {
        const result = await offlineService.listOrganisationIntakeKeys(
          req.actor!,
          req.query as { organisationId?: string },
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

  router.get('/recipients/assigned', async (req, res, next) => {
    try {
      const result = await offlineService.discoverAssignedRecipients(req.actor!);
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

  router.post(
    '/register',
    validateRequest({ body: RegisterDeviceSchema }),
    async (req, res, next) => {
      try {
        const result = await offlineService.registerDevice(req.actor!, req.body);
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

  router.post(
    '/cert/refresh',
    validateRequest({ body: RefreshDeviceCertSchema }),
    async (req, res, next) => {
      try {
        const result = await offlineService.refreshDeviceCert(req.actor!, req.body);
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

  router.delete(
    '/:deviceId',
    validateRequest({ params: DeviceIdParamSchema }),
    async (req, res, next) => {
      try {
        const result = await offlineService.revokeDevice(req.actor!, req.params.deviceId);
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
