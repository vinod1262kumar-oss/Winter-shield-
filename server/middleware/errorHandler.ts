import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { ApiErrorResponseSchema } from '../../shared/schemas.ts';
import { logger } from '../services/logger.ts';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function notFoundHandler(req: Request, res: Response): void {
  const payload = ApiErrorResponseSchema.parse({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: `API endpoint ${req.method} ${req.path} was not found.`,
    },
    requestId: req.requestId,
  });
  res.status(404).json(payload);
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (res.headersSent) {
    return;
  }

  if (err instanceof ZodError) {
    const payload = ApiErrorResponseSchema.parse({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed.',
        details: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      requestId: req.requestId,
    });
    res.status(400).json(payload);
    return;
  }

  if (err instanceof AppError) {
    const payload = ApiErrorResponseSchema.parse({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
      requestId: req.requestId,
    });
    res.status(err.statusCode).json(payload);
    return;
  }

  if (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type?: unknown }).type === 'entity.too.large'
  ) {
    const payload = ApiErrorResponseSchema.parse({
      success: false,
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds the maximum allowed size.',
      },
      requestId: req.requestId,
    });
    res.status(413).json(payload);
    return;
  }

  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    const payload = ApiErrorResponseSchema.parse({
      success: false,
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
      },
      requestId: req.requestId,
    });
    res.status(400).json(payload);
    return;
  }

  if (typeof err === 'object' && err !== null && 'name' in err) {
    const errorName = String((err as { name?: unknown }).name);
    const errorCode =
      'code' in err && typeof (err as { code?: unknown }).code === 'string'
        ? (err as { code: string }).code
        : undefined;

    if (errorName === 'PrismaClientKnownRequestError') {
      if (errorCode === 'P2002') {
        const payload = ApiErrorResponseSchema.parse({
          success: false,
          error: {
            code: 'CONFLICT',
            message: 'A conflicting record already exists.',
          },
          requestId: req.requestId,
        });
        res.status(409).json(payload);
        return;
      }

      if (errorCode === 'P2025') {
        const payload = ApiErrorResponseSchema.parse({
          success: false,
          error: {
            code: 'NOT_FOUND',
            message: 'The requested record could not be found.',
          },
          requestId: req.requestId,
        });
        res.status(404).json(payload);
        return;
      }

      if (errorCode && errorCode.startsWith('P1')) {
        logger.error('Database connectivity or TLS error handled safely', {
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          prismaErrorCode: errorCode,
          errorName,
        });
        const payload = ApiErrorResponseSchema.parse({
          success: false,
          error: {
            code: 'DATABASE_UNAVAILABLE',
            message: 'Database service is temporarily unavailable.',
          },
          requestId: req.requestId,
        });
        res.status(503).json(payload);
        return;
      }

      logger.error('Database request error handled safely', {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        prismaErrorCode: errorCode ?? 'PRISMA_KNOWN_ERROR',
        errorName,
      });
      const payload = ApiErrorResponseSchema.parse({
        success: false,
        error: {
          code: 'DATABASE_ERROR',
          message: 'Unable to complete the database operation.',
        },
        requestId: req.requestId,
      });
      res.status(500).json(payload);
      return;
    }

    if (
      errorName === 'PrismaClientInitializationError' ||
      errorName === 'PrismaClientUnknownRequestError' ||
      errorName === 'PrismaClientValidationError'
    ) {
      logger.error('Database service failure handled safely', {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        errorName,
      });
      const payload = ApiErrorResponseSchema.parse({
        success: false,
        error: {
          code: 'DATABASE_UNAVAILABLE',
          message: 'Database service is temporarily unavailable.',
        },
        requestId: req.requestId,
      });
      res.status(503).json(payload);
      return;
    }
  }

  logger.error('Unhandled API error', {
    requestId: req.requestId,
    method: req.method,
    path: req.path,
    error: err,
  });

  const payload = ApiErrorResponseSchema.parse({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected server error occurred.',
    },
    requestId: req.requestId,
  });
  res.status(500).json(payload);
}
