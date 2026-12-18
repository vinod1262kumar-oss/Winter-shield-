export type LogLevel = 'info' | 'warn' | 'error';

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|token|authorization|cookie|database_?url|direct_?url|connectionstring|api_?key|contact_?info|verification_?notes|private_?key|ca_?key|routing_?private_?key|sealed_?envelope|server_?routing_?box)/i;
const POSTGRES_URI_PATTERN = /postgres(?:ql)?:\/\/[^\s'"]+/gi;
const PEM_PRIVATE_KEY_PATTERN =
  /-----BEGIN(?: [A-Z0-9]+)? PRIVATE KEY-----[\s\S]*?-----END(?: [A-Z0-9]+)? PRIVATE KEY-----/gi;
const SENSITIVE_ASSIGNMENT_PATTERN =
  /\b(DATABASE_URL|DIRECT_URL|SUPABASE_JWT_SECRET|OFFLINE_CA_PRIVATE_KEY|OFFLINE_SERVER_ROUTING_PRIVATE_KEY)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;

function sanitizeString(value: string): string {
  return value
    .replace(POSTGRES_URI_PATTERN, '[REDACTED_POSTGRES_URI]')
    .replace(PEM_PRIVATE_KEY_PATTERN, '[REDACTED_PRIVATE_KEY]')
    .replace(SENSITIVE_ASSIGNMENT_PATTERN, '$1=[REDACTED]');
}

export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (depth > 4) {
    return '[TRUNCATED]';
  }
  if (typeof value === 'string') {
    return sanitizeString(value);
  }
  if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Error) {
    const rawCode =
      'code' in value && (typeof (value as { code?: unknown }).code === 'string' || typeof (value as { code?: unknown }).code === 'number')
        ? sanitizeString(String((value as { code: string | number }).code))
        : undefined;
    return {
      name: sanitizeString(value.name),
      ...(rawCode ? { code: rawCode } : {}),
      message: sanitizeString(value.message),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      const safeKey = sanitizeString(key);
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[safeKey] = '[REDACTED]';
      } else {
        out[safeKey] = sanitizeForLog(val, depth + 1);
      }
    }
    return out;
  }
  return sanitizeString(String(value));
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  return sanitizeForLog(value, depth);
}

function emit(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'wintershield-api',
    message: sanitizeString(message),
    ...(meta ? { meta: sanitizeValue(meta) } : {}),
  };

  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  info(message: string, meta?: Record<string, unknown>): void {
    emit('info', message, meta);
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    emit('warn', message, meta);
  },
  error(message: string, meta?: Record<string, unknown>): void {
    emit('error', message, meta);
  },
};
