import { z } from 'zod';

export type NodeEnv = 'development' | 'test' | 'production';

export interface EnvConfig {
  nodeEnv: NodeEnv;
  port: number;
  databaseUrl: string | undefined;
  databaseConfigured: boolean;
  corsOrigins: string[];
}

export class EnvValidationError extends Error {
  public readonly issues: ReadonlyArray<{ field: string; message: string }>;

  constructor(issues: ReadonlyArray<{ field: string; message: string }>) {
    const summary = issues.map((issue) => `${issue.field}: ${issue.message}`).join('; ');
    super(`Invalid server environment configuration (${summary})`);
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

function isValidPostgresUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    const validProtocol = parsed.protocol === 'postgresql:' || parsed.protocol === 'postgres:';
    return validProtocol && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function parseOriginList(raw: string | undefined): { origins: string[]; invalidItem?: string } {
  if (!raw || raw.trim() === '') {
    return { origins: [] };
  }

  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const origins: string[] = [];
  for (const part of parts) {
    if (part === '*') {
      return { origins: [], invalidItem: 'Wildcard "*" is not permitted in CORS_ORIGIN' };
    }
    try {
      const parsed = new URL(part);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return {
          origins: [],
          invalidItem: 'CORS_ORIGIN entries must use http:// or https:// protocol',
        };
      }
      if (!origins.includes(parsed.origin)) {
        origins.push(parsed.origin);
      }
    } catch {
      return {
        origins: [],
        invalidItem: 'CORS_ORIGIN must contain valid comma-separated HTTP/HTTPS origins',
      };
    }
  }

  return { origins };
}

const RawEnvSchema = z.object({
  NODE_ENV: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.enum(['development', 'test', 'production']).default('development'),
  ),
  PORT: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.coerce
      .number({ error: 'PORT must be a valid integer between 1 and 65535' })
      .int('PORT must be an integer')
      .min(1, 'PORT must be at least 1')
      .max(65535, 'PORT must be at most 65535')
      .default(3000),
  ),
  DATABASE_URL: z.string().optional(),
  CORS_ORIGIN: z.string().optional(),
  APP_URL: z.string().optional(),
});

export function parseEnv(rawEnv: Record<string, string | undefined>): EnvConfig {
  const issues: Array<{ field: string; message: string }> = [];
  const parsed = RawEnvSchema.safeParse(rawEnv);

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({
        field: issue.path.join('.') || 'ENV',
        message: issue.message,
      });
    }
  }

  const rawDatabaseUrlTrimmed = rawEnv.DATABASE_URL?.trim();
  const rawDatabaseUrl =
    rawDatabaseUrlTrimmed &&
    ((rawDatabaseUrlTrimmed.startsWith('"') && rawDatabaseUrlTrimmed.endsWith('"')) ||
      (rawDatabaseUrlTrimmed.startsWith("'") && rawDatabaseUrlTrimmed.endsWith("'")))
      ? rawDatabaseUrlTrimmed.slice(1, -1).trim()
      : rawDatabaseUrlTrimmed;
  let databaseUrl: string | undefined;
  if (rawDatabaseUrl && rawDatabaseUrl.length > 0) {
    if (!isValidPostgresUrl(rawDatabaseUrl)) {
      issues.push({
        field: 'DATABASE_URL',
        message: 'Must be a valid PostgreSQL connection URI (postgresql:// or postgres://)',
      });
    } else {
      databaseUrl = rawDatabaseUrl;
    }
  }

  const corsCheck = parseOriginList(rawEnv.CORS_ORIGIN);
  if (corsCheck.invalidItem) {
    issues.push({
      field: 'CORS_ORIGIN',
      message: corsCheck.invalidItem,
    });
  }

  if (issues.length > 0 || !parsed.success) {
    throw new EnvValidationError(issues);
  }

  const corsOrigins = [...corsCheck.origins];
  const appUrl = rawEnv.APP_URL?.trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      const parsedAppUrl = new URL(appUrl);
      if (
        (parsedAppUrl.protocol === 'http:' || parsedAppUrl.protocol === 'https:') &&
        !corsOrigins.includes(parsedAppUrl.origin)
      ) {
        corsOrigins.push(parsedAppUrl.origin);
      }
    } catch {
      // Ignore non-URL runtime placeholders in APP_URL
    }
  }

  return {
    nodeEnv: parsed.data.NODE_ENV,
    port: parsed.data.PORT,
    databaseUrl,
    databaseConfigured: Boolean(databaseUrl),
    corsOrigins,
  };
}

export function loadEnv(overrides?: { nodeEnv?: NodeEnv; port?: number }): EnvConfig {
  return parseEnv({
    ...process.env,
    ...(overrides?.nodeEnv ? { NODE_ENV: overrides.nodeEnv } : {}),
    ...(overrides?.port !== undefined ? { PORT: String(overrides.port) } : {}),
  });
}
