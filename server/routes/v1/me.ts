import { Router } from 'express';
import { createAuthMiddleware, type TokenVerifier } from '../../middleware/authenticate.ts';
import type { DatabaseService } from '../../services/database.ts';

export function createMeRouter(
  database: DatabaseService,
  tokenVerifier?: TokenVerifier,
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(database, tokenVerifier);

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

  return router;
}
