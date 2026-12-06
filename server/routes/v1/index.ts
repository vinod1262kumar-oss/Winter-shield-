import { Router } from 'express';
import type { DatabaseService } from '../../services/database.ts';
import { createHealthRouter } from './health.ts';

export function createV1Router(database: DatabaseService): Router {
  const router = Router();
  router.use('/', createHealthRouter(database));
  return router;
}
