import { Router } from 'express';
import {
  API_VERSION,
  APP_NAME,
  APP_VERSION,
  HealthResponseSchema,
  ReadinessResponseSchema,
} from '../../../shared/index.ts';
import type { DatabaseService } from '../../services/database.ts';

export function createHealthRouter(database: DatabaseService): Router {
  const router = Router();

  router.get('/health', (req, res) => {
    const payload = HealthResponseSchema.parse({
      success: true,
      data: {
        applicationName: APP_NAME,
        apiVersion: API_VERSION,
        appVersion: APP_VERSION,
        status: 'ok',
        timestamp: new Date().toISOString(),
      },
      requestId: req.requestId,
    });

    res.status(200).json(payload);
  });

  router.get('/ready', async (req, res, next) => {
    try {
      const dbStatus = await database.checkReadiness();
      const isReady = dbStatus.reachable;

      const payload = ReadinessResponseSchema.parse({
        success: true,
        data: {
          applicationName: APP_NAME,
          apiVersion: API_VERSION,
          appVersion: APP_VERSION,
          status: isReady ? 'ready' : 'unavailable',
          database: dbStatus,
          timestamp: new Date().toISOString(),
        },
        requestId: req.requestId,
      });

      res.status(isReady ? 200 : 503).json(payload);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
