import { Router } from 'express';
import type { EnvConfig } from '../../config/env.ts';
import type { TokenVerifier } from '../../middleware/authenticate.ts';
import type { DatabaseService } from '../../services/database.ts';
import {
  createOfflineMessagingService,
  type OfflineMessagingOptions,
} from '../../services/offlineMessaging.ts';
import { createAdminRouter } from './admin.ts';
import { createDevicesRouter } from './devices.ts';
import { createHealthRouter } from './health.ts';
import { createHelpRequestsRouter } from './helpRequests.ts';
import {
  createInternalRouter,
  type PreflightDiagnosticOptions,
} from './internal.ts';
import { createMeRouter } from './me.ts';
import { createOrganisationsRouter } from './organisations.ts';
import { createSyncRouter } from './sync.ts';

export interface V1RouterOptions {
  env?: EnvConfig;
  tokenVerifier?: TokenVerifier;
  preflightDiagnostic?: PreflightDiagnosticOptions;
  offlineMessaging?: OfflineMessagingOptions;
}

export function createV1Router(database: DatabaseService, options?: V1RouterOptions): Router {
  const router = Router();
  const offlineService = createOfflineMessagingService(database, {
    env: options?.env,
    ...options?.offlineMessaging,
  });

  router.use('/', createHealthRouter(database));
  router.use('/me', createMeRouter(database, options?.tokenVerifier, offlineService));
  router.use('/devices', createDevicesRouter(database, offlineService, options?.tokenVerifier));
  router.use(
    '/organisations',
    createOrganisationsRouter(database, offlineService, options?.tokenVerifier),
  );
  router.use('/sync', createSyncRouter(database, offlineService, options?.tokenVerifier));
  router.use('/help-requests', createHelpRequestsRouter(database, options?.tokenVerifier));
  router.use('/admin', createAdminRouter(database, options?.tokenVerifier));
  router.use('/internal', createInternalRouter(options?.preflightDiagnostic));
  return router;
}
