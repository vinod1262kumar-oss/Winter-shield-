import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import pg from 'pg';
import type { ReadinessDatabase } from '../../shared/schemas.ts';
import type { EnvConfig } from '../config/env.ts';
import { logger } from './logger.ts';

export interface DatabaseService {
  isConfigured(): boolean;
  checkReadiness(): Promise<ReadinessDatabase>;
  getClient(): PrismaClient | null;
  disconnect(): Promise<void>;
}

export function createDatabaseService(
  env: EnvConfig,
  databaseConfigError?: string,
): DatabaseService {
  let pool: pg.Pool | null = null;
  let prisma: PrismaClient | null = null;

  function ensureClient(): PrismaClient | null {
    if (!env.databaseUrl) {
      return null;
    }

    if (!prisma) {
      pool = new pg.Pool({
        connectionString: env.databaseUrl,
        max: 5,
        connectionTimeoutMillis: 3000,
        idleTimeoutMillis: 30000,
        statement_timeout: 3000,
        query_timeout: 3000,
      });

      pool.on('error', (err) => {
        logger.error('PostgreSQL pool idle client error', { error: err });
      });

      const adapter = new PrismaPg(pool);
      prisma = new PrismaClient({
        adapter,
        log: ['error'],
      });
    }

    return prisma;
  }

  return {
    isConfigured(): boolean {
      return env.databaseConfigured;
    },

    getClient(): PrismaClient | null {
      return ensureClient();
    },

    async checkReadiness(): Promise<ReadinessDatabase> {
      const client = ensureClient();
      if (!client) {
        return {
          configured: false,
          reachable: false,
          state: 'unconfigured',
          message:
            databaseConfigError ??
            'PostgreSQL is not configured. Set DATABASE_URL in the server environment to enable database readiness.',
        };
      }

      try {
        await client.$queryRaw`SELECT 1`;
        return {
          configured: true,
          reachable: true,
          state: 'connected',
          message: 'PostgreSQL connection verified.',
        };
      } catch (err) {
        logger.warn('PostgreSQL readiness check failed', { error: err });
        return {
          configured: true,
          reachable: false,
          state: 'unreachable',
          message: 'PostgreSQL is configured but currently unreachable.',
        };
      }
    },

    async disconnect(): Promise<void> {
      if (prisma) {
        try {
          await prisma.$disconnect();
        } catch (err) {
          logger.warn('Error disconnecting Prisma client', { error: err });
        }
        prisma = null;
      }
      if (pool) {
        try {
          await pool.end();
        } catch (err) {
          logger.warn('Error closing PostgreSQL connection pool', { error: err });
        }
        pool = null;
      }
    },
  };
}
