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
import { stripSurroundingQuotes } from './server/config/postgresUrl.ts';
import { createSupabaseTokenVerifier } from './server/services/authVerifier.ts';
import {
  createSanitizedPreflightFailure,
  runPlatformAdminPreflightFromEnv,
  sanitizePreflightReport,
  type SanitizedPreflightSnapshot,
} from './server/services/adminBootstrapPreflight.ts';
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
      const recoverableFields = new Set([
        'DATABASE_URL',
        'DIRECT_URL',
        'CORS_ORIGIN',
        'SUPABASE_URL',
        'SUPABASE_AUTH_ISSUER',
        'SUPABASE_JWKS_URL',
        'SUPABASE_AUTH_MODE',
        'SUPABASE_JWT_SECRET',
        'SUPABASE_JWT_AUDIENCE',
      ]);
      const allRecoverable =
        err.issues.length > 0 && err.issues.every((issue) => recoverableFields.has(issue.field));

      if (allRecoverable) {
        const hasDbIssue = err.issues.some((issue) => issue.field === 'DATABASE_URL');
        const hasDirectUrlIssue = err.issues.some((issue) => issue.field === 'DIRECT_URL');
        const hasCorsIssue = err.issues.some((issue) => issue.field === 'CORS_ORIGIN');
        const hasAuthIssue = err.issues.some((issue) => issue.field.startsWith('SUPABASE_'));

        logger.warn('Environment configuration issues detected; starting with safe fallback', {
          issues: err.issues,
        });

        const fallbackEnv = parseEnv({
          ...process.env,
          ...(flags.nodeEnv ? { NODE_ENV: flags.nodeEnv } : {}),
          ...(flags.port !== undefined ? { PORT: String(flags.port) } : {}),
          ...(hasDbIssue ? { DATABASE_URL: undefined } : {}),
          ...(hasDirectUrlIssue ? { DIRECT_URL: undefined } : {}),
          ...(hasCorsIssue ? { CORS_ORIGIN: undefined } : {}),
          ...(hasAuthIssue
            ? {
                SUPABASE_URL: undefined,
                SUPABASE_AUTH_ISSUER: undefined,
                SUPABASE_JWKS_URL: undefined,
                SUPABASE_AUTH_MODE: undefined,
                SUPABASE_JWT_SECRET: undefined,
                SUPABASE_JWT_AUDIENCE: undefined,
              }
            : {}),
        });

        return {
          env: fallbackEnv,
          ...(hasDbIssue
            ? {
                databaseConfigError:
                  'PostgreSQL DATABASE_URL is invalid in the server environment. Verify the connection URI format and URL-encode any special password characters.',
              }
            : {}),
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

  let database: ReturnType<typeof createDatabaseService> | null = null;
  let viteServer: ViteDevServer | null = null;

  const preflightEnabled = process.env['WINTERSHIELD_RUN_ADMIN_PREFLIGHT'] === 'true';
  let preflightSnapshot: SanitizedPreflightSnapshot | null = null;

  try {
    if (preflightEnabled) {
      logger.info('Temporary read-only administrator bootstrap preflight hook enabled', {
        directUrlConfigured: env.directUrlConfigured,
        uidConfigured: Boolean(process.env['WINTERSHIELD_ADMIN_PREFLIGHT_UID']?.trim()),
      });
      try {
        const preflightReport = await runPlatformAdminPreflightFromEnv(
          process.env['WINTERSHIELD_ADMIN_PREFLIGHT_UID'],
        );
        preflightSnapshot = sanitizePreflightReport(preflightReport);
        logger.info('Temporary read-only administrator bootstrap preflight completed', {
          readOnly: preflightSnapshot.readOnly,
          outcome: preflightSnapshot.outcome,
          canBootstrap: preflightSnapshot.canBootstrap,
          checks: preflightSnapshot.checks,
          reason: preflightSnapshot.reason,
        });
      } catch (preflightErr) {
        preflightSnapshot = createSanitizedPreflightFailure(
          preflightErr,
          env.directUrlConfigured,
        );
        logger.error('Temporary read-only administrator bootstrap preflight failed closed', {
          canBootstrap: false,
          outcome: preflightSnapshot.outcome,
          reason: preflightSnapshot.reason,
          error: preflightErr,
        });
      }
    }

    database = createDatabaseService(env, databaseConfigError);
    const tokenVerifier = createSupabaseTokenVerifier(env);
    const app = createApp({
      env,
      database,
      tokenVerifier,
      preflightDiagnostic: {
        enabled: preflightEnabled,
        readToken: stripSurroundingQuotes(process.env['WINTERSHIELD_PREFLIGHT_READ_TOKEN']),
        getSnapshot: () => preflightSnapshot,
      },
    });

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

        if (database) {
          await database.disconnect();
        }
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
        directUrlConfigured: env.directUrlConfigured,
      });
    });
  } catch (err) {
    if (viteServer) {
      await viteServer.close().catch(() => undefined);
    }
    if (database) {
      await database.disconnect().catch(() => undefined);
    }
    throw err;
  }
}

bootstrap().catch((err) => {
  logger.error('WinterShield server bootstrap failed', { error: err });
  process.exitCode = 1;
});
