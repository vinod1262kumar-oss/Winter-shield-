import { Router } from 'express';
import {
  AssignHelpRequestSchema,
  CreateHelpRequestSchema,
  ListHelpRequestsQuerySchema,
  UpdateAssistanceProgressSchema,
  UpdateHelpRequestStatusSchema,
  UuidParamSchema,
  VerifyHelpRequestSchema,
  type ListHelpRequestsQuery,
} from '../../../shared/schemas.ts';
import { createAuthMiddleware, type TokenVerifier } from '../../middleware/authenticate.ts';
import { createRateLimiter } from '../../middleware/rateLimit.ts';
import { validateRequest } from '../../middleware/validate.ts';
import type { DatabaseService } from '../../services/database.ts';
import { createHelpRequestService } from '../../services/helpRequests.ts';

export function createHelpRequestsRouter(
  database: DatabaseService,
  tokenVerifier?: TokenVerifier,
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(database, tokenVerifier);
  const service = createHelpRequestService(database);

  const createLimiter = createRateLimiter({
    keyPrefix: 'help-requests-create',
    windowMs: 15 * 60 * 1000,
    maxRequests: 20,
  });

  const mutationLimiter = createRateLimiter({
    keyPrefix: 'help-requests-mutate',
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
  });

  router.use(requireAuth);

  router.post(
    '/',
    createLimiter,
    validateRequest({ body: CreateHelpRequestSchema }),
    async (req, res, next) => {
      try {
        const result = await service.createHelpRequest(req.actor!, req.body);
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

  router.get(
    '/',
    validateRequest({ query: ListHelpRequestsQuerySchema }),
    async (req, res, next) => {
      try {
        const result = await service.listHelpRequests(
          req.actor!,
          req.query as unknown as ListHelpRequestsQuery,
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

  router.get(
    '/:id',
    validateRequest({ params: UuidParamSchema }),
    async (req, res, next) => {
      try {
        const result = await service.getHelpRequestById(req.actor!, req.params.id);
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
    '/:id/history',
    validateRequest({ params: UuidParamSchema }),
    async (req, res, next) => {
      try {
        const result = await service.getHelpRequestHistory(req.actor!, req.params.id);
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
    '/:id/verification',
    mutationLimiter,
    validateRequest({ params: UuidParamSchema, body: VerifyHelpRequestSchema }),
    async (req, res, next) => {
      try {
        const result = await service.recordVerification(req.actor!, req.params.id, req.body);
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
    '/:id/assignments',
    mutationLimiter,
    validateRequest({ params: UuidParamSchema, body: AssignHelpRequestSchema }),
    async (req, res, next) => {
      try {
        const result = await service.assignHelpRequest(req.actor!, req.params.id, req.body);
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
    '/:id/status',
    mutationLimiter,
    validateRequest({ params: UuidParamSchema, body: UpdateHelpRequestStatusSchema }),
    async (req, res, next) => {
      try {
        const result = await service.updateHelpRequestStatus(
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
    '/:id/assistance',
    mutationLimiter,
    validateRequest({ params: UuidParamSchema, body: UpdateAssistanceProgressSchema }),
    async (req, res, next) => {
      try {
        const result = await service.updateAssistanceProgress(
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

  return router;
}
