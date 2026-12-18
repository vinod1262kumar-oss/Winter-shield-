import { z } from 'zod';
import { normalizePostgresUrl, stripSurroundingQuotes } from './postgresUrl.ts';

export type NodeEnv = 'development' | 'test' | 'production';
export type SupabaseAuthMode = 'jwks' | 'hs256';

export interface SupabaseAuthConfig {
  configured: boolean;
  mode: SupabaseAuthMode | undefined;
  issuer: string | undefined;
  jwksUrl: string | undefined;
  jwtSecret: string | undefined;
  audience: string;
}

export type OfflineCaMode = 'kms' | 'env';

export interface OfflineCaConfig {
  mode: OfflineCaMode | undefined;
  configured: boolean;
  misconfigurationReason?: string;
  keyId: string;
  kmsKeyVersion: string | undefined;
  publicKeyPem: string | undefined;
  privateKeyPem: string | undefined;
}

export interface OfflineRoutingConfig {
  configured: boolean;
  privateKeyBase64Url: string | undefined;
}

export interface EnvConfig {
  nodeEnv: NodeEnv;
  port: number;
  databaseUrl: string | undefined;
  databaseConfigured: boolean;
  directUrl: string | undefined;
  directUrlConfigured: boolean;
  corsOrigins: string[];
  supabaseAuth: SupabaseAuthConfig;
  offlineCa: OfflineCaConfig;
  offlineRouting: OfflineRoutingConfig;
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

function parseHttpUrl(
  raw: string | undefined,
  options?: { trimTrailingSlash?: boolean },
): string | null | undefined {
  const cleaned = stripSurroundingQuotes(raw);
  if (!cleaned) {
    return undefined;
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const serialized = parsed.toString();
    return options?.trimTrailingSlash ? serialized.replace(/\/+$/, '') : serialized;
  } catch {
    return null;
  }
}

function parseOriginList(raw: string | undefined): { origins: string[]; invalidItem?: string } {
  const cleaned = stripSurroundingQuotes(raw);
  if (!cleaned) {
    return { origins: [] };
  }

  const parts = cleaned
    .split(',')
    .map((part) => stripSurroundingQuotes(part) ?? '')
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
          invalidItem: 'CORS_ORIGIN entries must use http or https protocol',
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
  DIRECT_URL: z.string().optional(),
  CORS_ORIGIN: z.string().optional(),
  APP_URL: z.string().optional(),
  SUPABASE_URL: z.string().optional(),
  SUPABASE_AUTH_ISSUER: z.string().optional(),
  SUPABASE_JWKS_URL: z.string().optional(),
  SUPABASE_AUTH_MODE: z.preprocess(
    (val) => {
      const cleaned = typeof val === 'string' ? stripSurroundingQuotes(val) : undefined;
      return cleaned && cleaned.length > 0 ? cleaned.toLowerCase() : undefined;
    },
    z.enum(['jwks', 'hs256']).optional(),
  ),
  SUPABASE_JWT_SECRET: z.string().optional(),
  SUPABASE_JWT_AUDIENCE: z.string().optional(),
  OFFLINE_CA_MODE: z.preprocess(
    (val) => {
      const cleaned = typeof val === 'string' ? stripSurroundingQuotes(val) : undefined;
      return cleaned && cleaned.length > 0 ? cleaned.toLowerCase() : undefined;
    },
    z.enum(['kms', 'env']).optional(),
  ),
  OFFLINE_CA_KEY_ID: z.string().optional(),
  OFFLINE_CA_KMS_KEY_VERSION: z.string().optional(),
  OFFLINE_CA_PUBLIC_KEY_PEM: z.string().optional(),
  OFFLINE_CA_PRIVATE_KEY: z.string().optional(),
  OFFLINE_SERVER_ROUTING_PRIVATE_KEY: z.string().optional(),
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

  const rawDatabaseUrl = stripSurroundingQuotes(rawEnv.DATABASE_URL);
  let databaseUrl: string | undefined;
  if (rawDatabaseUrl && rawDatabaseUrl.length > 0) {
    const normalized = normalizePostgresUrl(rawDatabaseUrl);
    if (!normalized) {
      issues.push({
        field: 'DATABASE_URL',
        message: 'Must be a valid PostgreSQL connection URI (postgresql or postgres scheme)',
      });
    } else {
      databaseUrl = normalized;
    }
  }

  const rawDirectUrl = stripSurroundingQuotes(rawEnv.DIRECT_URL);
  let directUrl: string | undefined;
  if (rawDirectUrl && rawDirectUrl.length > 0) {
    const normalized = normalizePostgresUrl(rawDirectUrl);
    if (!normalized) {
      issues.push({
        field: 'DIRECT_URL',
        message: 'Must be a valid PostgreSQL connection URI (postgresql or postgres scheme)',
      });
    } else {
      directUrl = normalized;
    }
  }

  const corsCheck = parseOriginList(rawEnv.CORS_ORIGIN);
  if (corsCheck.invalidItem) {
    issues.push({
      field: 'CORS_ORIGIN',
      message: corsCheck.invalidItem,
    });
  }

  const supabaseBaseUrl = parseHttpUrl(rawEnv.SUPABASE_URL, { trimTrailingSlash: true });
  if (supabaseBaseUrl === null) {
    issues.push({
      field: 'SUPABASE_URL',
      message: 'Must be a valid http or https URL',
    });
  }

  const explicitIssuer = parseHttpUrl(rawEnv.SUPABASE_AUTH_ISSUER, { trimTrailingSlash: true });
  if (explicitIssuer === null) {
    issues.push({
      field: 'SUPABASE_AUTH_ISSUER',
      message: 'Must be a valid http or https URL',
    });
  }

  const explicitJwksUrl = parseHttpUrl(rawEnv.SUPABASE_JWKS_URL);
  if (explicitJwksUrl === null) {
    issues.push({
      field: 'SUPABASE_JWKS_URL',
      message: 'Must be a valid http or https URL',
    });
  }

  const jwtSecret = stripSurroundingQuotes(rawEnv.SUPABASE_JWT_SECRET);
  const audience = stripSurroundingQuotes(rawEnv.SUPABASE_JWT_AUDIENCE) || 'authenticated';
  const explicitMode = parsed.success ? parsed.data.SUPABASE_AUTH_MODE : undefined;

  const derivedIssuer =
    explicitIssuer || (supabaseBaseUrl ? `${supabaseBaseUrl}/auth/v1` : undefined);
  const derivedJwksUrl =
    explicitJwksUrl ||
    (supabaseBaseUrl ? `${supabaseBaseUrl}/auth/v1/.well-known/jwks.json` : undefined);

  let mode: SupabaseAuthMode | undefined = explicitMode;
  if (!mode) {
    if (jwtSecret) {
      mode = 'hs256';
    } else if (derivedJwksUrl || derivedIssuer) {
      mode = 'jwks';
    }
  }

  if (mode === 'hs256') {
    if (!jwtSecret) {
      issues.push({
        field: 'SUPABASE_JWT_SECRET',
        message: 'SUPABASE_JWT_SECRET is required when SUPABASE_AUTH_MODE is hs256',
      });
    }
    if (!derivedIssuer) {
      issues.push({
        field: 'SUPABASE_AUTH_ISSUER',
        message: 'SUPABASE_AUTH_ISSUER or SUPABASE_URL is required when HS256 auth is enabled',
      });
    }
  } else if (mode === 'jwks') {
    if (!derivedJwksUrl) {
      issues.push({
        field: 'SUPABASE_JWKS_URL',
        message: 'SUPABASE_JWKS_URL or SUPABASE_URL is required when JWKS auth is enabled',
      });
    }
    if (!derivedIssuer) {
      issues.push({
        field: 'SUPABASE_AUTH_ISSUER',
        message: 'SUPABASE_AUTH_ISSUER or SUPABASE_URL is required when JWKS auth is enabled',
      });
    }
  }

  if (issues.length > 0 || !parsed.success) {
    throw new EnvValidationError(issues);
  }

  const corsOrigins = [...corsCheck.origins];
  const appUrl = stripSurroundingQuotes(rawEnv.APP_URL);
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

  const authConfigured =
    (mode === 'hs256' && Boolean(jwtSecret && derivedIssuer)) ||
    (mode === 'jwks' && Boolean(derivedJwksUrl && derivedIssuer));

  const kmsKeyVersionPattern =
    /^projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/]+\/cryptoKeyVersions\/[^/]+$/;

  const normalizePemEnv = (raw: string | undefined): string | undefined => {
    const cleaned = stripSurroundingQuotes(raw);
    if (!cleaned) {
      return undefined;
    }
    return cleaned.replace(/\\n/g, '\n');
  };

  const nodeEnv = parsed.data.NODE_ENV;
  const rawCaMode = parsed.data.OFFLINE_CA_MODE;
  const caKeyId = stripSurroundingQuotes(rawEnv.OFFLINE_CA_KEY_ID) || 'ws-ca-p256-v1';
  const kmsKeyVersion = stripSurroundingQuotes(rawEnv.OFFLINE_CA_KMS_KEY_VERSION);
  const caPublicKeyPem = normalizePemEnv(rawEnv.OFFLINE_CA_PUBLIC_KEY_PEM);
  const rawCaPrivateKeyPem = normalizePemEnv(rawEnv.OFFLINE_CA_PRIVATE_KEY);
  const routingPrivateKeyBase64Url = stripSurroundingQuotes(
    rawEnv.OFFLINE_SERVER_ROUTING_PRIVATE_KEY,
  );

  let offlineCa: OfflineCaConfig;
  if (nodeEnv === 'production') {
    if (rawCaMode === 'env') {
      offlineCa = {
        mode: 'kms',
        configured: false,
        misconfigurationReason:
          'Env-based CA private key signing is strictly prohibited in production; Google Cloud KMS is required.',
        keyId: caKeyId,
        kmsKeyVersion,
        publicKeyPem: caPublicKeyPem,
        privateKeyPem: undefined,
      };
    } else if (!kmsKeyVersion) {
      offlineCa = {
        mode: 'kms',
        configured: false,
        misconfigurationReason:
          'OFFLINE_CA_KMS_KEY_VERSION is not configured for production KMS signing.',
        keyId: caKeyId,
        kmsKeyVersion: undefined,
        publicKeyPem: caPublicKeyPem,
        privateKeyPem: undefined,
      };
    } else if (!kmsKeyVersionPattern.test(kmsKeyVersion)) {
      offlineCa = {
        mode: 'kms',
        configured: false,
        misconfigurationReason: 'OFFLINE_CA_KMS_KEY_VERSION does not match GCP KMS resource format.',
        keyId: caKeyId,
        kmsKeyVersion: undefined,
        publicKeyPem: caPublicKeyPem,
        privateKeyPem: undefined,
      };
    } else {
      offlineCa = {
        mode: 'kms',
        configured: true,
        keyId: caKeyId,
        kmsKeyVersion,
        publicKeyPem: caPublicKeyPem,
        privateKeyPem: undefined,
      };
    }
  } else {
    const resolvedMode: OfflineCaMode | undefined =
      rawCaMode ?? (kmsKeyVersion ? 'kms' : rawCaPrivateKeyPem ? 'env' : undefined);
    const kmsValid = Boolean(kmsKeyVersion && kmsKeyVersionPattern.test(kmsKeyVersion));
    const configured =
      resolvedMode === 'kms'
        ? kmsValid
        : resolvedMode === 'env'
          ? Boolean(rawCaPrivateKeyPem)
          : false;
    offlineCa = {
      mode: resolvedMode,
      configured,
      ...(resolvedMode === 'kms' && kmsKeyVersion && !kmsValid
        ? {
            misconfigurationReason:
              'OFFLINE_CA_KMS_KEY_VERSION does not match GCP KMS resource format.',
          }
        : {}),
      keyId: caKeyId,
      kmsKeyVersion: kmsValid ? kmsKeyVersion : undefined,
      publicKeyPem: caPublicKeyPem,
      privateKeyPem: resolvedMode === 'env' ? rawCaPrivateKeyPem : undefined,
    };
  }

  return {
    nodeEnv,
    port: parsed.data.PORT,
    databaseUrl,
    databaseConfigured: Boolean(databaseUrl),
    directUrl,
    directUrlConfigured: Boolean(directUrl),
    corsOrigins,
    supabaseAuth: {
      configured: authConfigured,
      mode: authConfigured ? mode : undefined,
      issuer: derivedIssuer,
      jwksUrl: mode === 'jwks' ? derivedJwksUrl : undefined,
      jwtSecret: mode === 'hs256' ? jwtSecret : undefined,
      audience,
    },
    offlineCa,
    offlineRouting: {
      configured: Boolean(routingPrivateKeyBase64Url),
      privateKeyBase64Url: routingPrivateKeyBase64Url,
    },
  };
}

export function loadEnv(overrides?: { nodeEnv?: NodeEnv; port?: number }): EnvConfig {
  return parseEnv({
    ...process.env,
    ...(overrides?.nodeEnv ? { NODE_ENV: overrides.nodeEnv } : {}),
    ...(overrides?.port !== undefined ? { PORT: String(overrides.port) } : {}),
  });
}
