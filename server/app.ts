import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { EnvConfig } from './config/env.ts';
import type { TokenVerifier } from './middleware/authenticate.ts';
import { AppError, errorHandler, notFoundHandler } from './middleware/errorHandler.ts';
import { requestLogger } from './middleware/requestLogger.ts';
import { createV1Router } from './routes/v1/index.ts';
import type { PreflightDiagnosticOptions } from './routes/v1/internal.ts';
import type { OfflineMessagingOptions } from './services/offlineMessaging.ts';
import type { DatabaseService } from './services/database.ts';

export interface CreateAppOptions {
  env: EnvConfig;
  database: DatabaseService;
  tokenVerifier?: TokenVerifier;
  preflightDiagnostic?: PreflightDiagnosticOptions;
  offlineMessaging?: OfflineMessagingOptions;
}

export function createApp({
  env,
  database,
  tokenVerifier,
  preflightDiagnostic,
  offlineMessaging,
}: CreateAppOptions): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      // Disabled so the AI Studio preview iframe and Vite dev module loading remain functional.
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      xFrameOptions: false,
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );

  const allowedOrigins = new Set(env.corsOrigins);
  if (env.nodeEnv === 'development' || env.nodeEnv === 'test') {
    allowedOrigins.add(`http://localhost:${env.port}`);
    allowedOrigins.add(`http://127.0.0.1:${env.port}`);
  }

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError(403, 'CORS_ORIGIN_DENIED', 'Origin is not permitted by CORS policy.'));
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
      credentials: false,
      maxAge: 600,
    }),
  );

  app.use(express.json({ limit: '64kb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(requestLogger);

  app.use(
    '/api/v1',
    createV1Router(database, {
      env,
      tokenVerifier,
      preflightDiagnostic,
      offlineMessaging,
    }),
  );
  app.use('/api', notFoundHandler);

  return app;
}

export function attachApiErrorHandler(app: Express): void {
  app.use(errorHandler);
}
