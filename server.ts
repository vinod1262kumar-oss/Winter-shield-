import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import type { ViteDevServer } from 'vite';
import { attachApiErrorHandler, createApp } from './server/app.ts';
import {
  EnvValidationError,
  loadEnv,
  parseEnv,
  type EnvConfig,
  type NodeEnv,
} from './server/config/env.ts';
import { createDatabaseService } from './server/services/database.ts';
import { logger } from './server/services/logger.ts';

interface CliFlags {
  nodeEnv?: NodeEnv;
  port?: number;
}

function parseCliFlags(argv: string[]): CliFlags {
  const flags: CliFlags = {};
  for (const arg of argv) {
    if (arg === '--dev') {
      flags.nodeEnv = 'development';
    } else if (arg === '--prod') {
      flags.nodeEnv = 'production';
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
        flags.port = parsed;
      }
    }
  }
  return flags;
}

function resolveStartupEnv(flags: CliFlags): {
  env: EnvConfig;
  databaseConfigError?: string;
} {
  try {
    return { env: loadEnv(flags) };
  } catch (err) {
    if (err instanceof EnvValidationError) {
      const onlyDatabaseIssue =
        err.issues.length > 0 && err.issues.every((issue) => issue.field === 'DATABASE_URL');

      if (onlyDatabaseIssue) {
        logger.warn(
          'DATABASE_URL failed validation; starting HTTP server with database readiness unavailable',
          { issues: err.issues },
        );
        const fallbackEnv = parseEnv({
          ...process.env,
          ...(flags.nodeEnv ? { NODE_ENV: flags.nodeEnv } : {}),
          ...(flags.port !== undefined ? { PORT: String(flags.port) } : {}),
          DATABASE_URL: undefined,
        });
        return {
          env: fallbackEnv,
          databaseConfigError:
            'PostgreSQL DATABASE_URL is invalid in the server environment (ensure special password characters are URL-encoded).',
        };
      }

      logger.error('Startup aborted due to invalid environment configuration', {
        issues: err.issues,
      });
    } else {
      logger.error('Startup aborted due to unexpected configuration error', { error: err });
    }
    process.exit(1);
  }
}

async function bootstrap(): Promise<void> {
  const flags = parseCliFlags(process.argv.slice(2));
  const { env, databaseConfigError } = resolveStartupEnv(flags);

  const database = createDatabaseService(env, databaseConfigError);
  const app = createApp({ env, database });
  let viteServer: ViteDevServer | null = null;

  if (env.nodeEnv === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get(/^(?!\/api\/).*/, (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    viteServer = await createViteServer({
      server: {
        middlewareMode: true,
      },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  }

  attachApiErrorHandler(app);

  const server = http.createServer(app);
  let shuttingDown = false;

  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Graceful shutdown initiated', { signal });

    const forceExitTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, 10000);
    forceExitTimer.unref();

    try {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });

      if (viteServer) {
        await viteServer.close();
      }

      await database.disconnect();
      clearTimeout(forceExitTimer);
      logger.info('WinterShield server stopped cleanly');
      process.exit(0);
    } catch (err) {
      clearTimeout(forceExitTimer);
      logger.error('Error during graceful shutdown', { error: err });
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  server.listen(env.port, '0.0.0.0', () => {
    logger.info('WinterShield server listening', {
      port: env.port,
      nodeEnv: env.nodeEnv,
      databaseConfigured: env.databaseConfigured,
    });
  });
}

void bootstrap();
