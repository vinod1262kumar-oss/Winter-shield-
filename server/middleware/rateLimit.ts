import type { NextFunction, Request, Response } from 'express';
import { AppError } from './errorHandler.ts';

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  maxTrackedKeys?: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();
  const maxTrackedKeys = options.maxTrackedKeys ?? 5000;

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const actorKey = req.actor?.id ? `user:${req.actor.id}` : `ip:${req.ip || 'unknown'}`;
    const key = `${options.keyPrefix}:${actorKey}`;

    if (buckets.size >= maxTrackedKeys && !buckets.has(key)) {
      for (const [existingKey, bucket] of buckets.entries()) {
        if (bucket.resetAt <= now) {
          buckets.delete(existingKey);
        }
      }
      if (buckets.size >= maxTrackedKeys) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
    }

    const current = buckets.get(key);
    if (!current || current.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - 1)));
      next();
      return;
    }

    if (current.count >= options.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      next(
        new AppError(
          429,
          'RATE_LIMIT_EXCEEDED',
          'Too many requests in a short window. Please wait before retrying.',
        ),
      );
      return;
    }

    current.count += 1;
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader(
      'X-RateLimit-Remaining',
      String(Math.max(0, options.maxRequests - current.count)),
    );
    next();
  };
}
