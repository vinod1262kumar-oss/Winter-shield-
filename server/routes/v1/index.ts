import { Router } from 'express';
import type { TokenVerifier } from '../../middleware/authenticate.ts';
import type { DatabaseService } from '../../services/database.ts';
import { createAdminRouter } from './admin.ts';
import { createHealthRouter } from './health.ts';
import { createHelpRequestsRouter } from './helpRequests.ts';
import {
  createInternalRouter,
  type PreflightDiagnosticOptions,
} from './internal.ts';
import { createMeRouter } from './me.ts';

export interface V1RouterOptions {
  tokenVerifier?: TokenVerifier;
  preflightDiagnostic?: PreflightDiagnosticOptions;
}

export function createV1Router(database: DatabaseService, options?: V1RouterOptions): Router {
  const router = Router();
  router.use('/', createHealthRouter(database));
  router.use('/me', createMeRouter(database, options?.tokenVerifier));
  router.use('/help-requests', createHelpRequestsRouter(database, options?.tokenVerifier));
  router.use('/admin', createAdminRouter(database, options?.tokenVerifier));
  router.use('/internal', createInternalRouter(options?.preflightDiagnostic));
  return router;
}
