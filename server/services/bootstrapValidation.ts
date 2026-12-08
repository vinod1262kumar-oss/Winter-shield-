import { z } from 'zod';

export type AdminBootstrapErrorCode =
  | 'INVALID_INPUT'
  | 'FORBIDDEN_CLI_ARGUMENT'
  | 'DIRECT_URL_INVALID'
  | 'DATABASE_UNREACHABLE'
  | 'AUTH_USERS_TABLE_MISSING'
  | 'AUTH_USERS_READ_DENIED'
  | 'AUTH_USER_NOT_FOUND'
  | 'EXISTING_NON_ADMIN_PROFILE'
  | 'ACTIVE_ADMIN_ALREADY_EXISTS'
  | 'TRANSACTION_CONFLICT';

export class AdminBootstrapError extends Error {
  public readonly code: AdminBootstrapErrorCode;

  constructor(code: AdminBootstrapErrorCode, message: string) {
    super(message);
    this.name = 'AdminBootstrapError';
    this.code = code;
  }
}

export const AuthSubjectSchema = z
  .string({ error: 'Supabase Auth UID is required.' })
  .trim()
  .uuid('Supabase Auth UID must be a valid UUID.')
  .transform((value) => value.toLowerCase());

export const BootstrapPlatformAdminInputSchema = z
  .object({
    authSubject: AuthSubjectSchema,
    displayName: z
      .string({ error: 'Display name is required.' })
      .trim()
      .min(2, 'Display name must be at least 2 characters.')
      .max(120, 'Display name must be at most 120 characters.'),
  })
  .strict();

export type BootstrapPlatformAdminInput = z.infer<typeof BootstrapPlatformAdminInputSchema>;

const FORBIDDEN_CREDENTIAL_FLAGS = new Set([
  '--password',
  '--passwd',
  '--secret',
  '--token',
  '--jwt',
  '--bearer',
  '--auth-token',
  '--service-role',
  '--service-role-key',
  '--api-key',
  '--direct-url',
  '--database-url',
]);

export function normalizeAuthSubject(rawUid: unknown): string {
  const parsed = AuthSubjectSchema.safeParse(rawUid);
  if (!parsed.success) {
    const summary = parsed.error.issues.map((issue) => issue.message).join(' ');
    throw new AdminBootstrapError('INVALID_INPUT', summary);
  }
  return parsed.data;
}

export function validateBootstrapInput(input: {
  authSubject: unknown;
  displayName: unknown;
}): BootstrapPlatformAdminInput {
  const parsed = BootstrapPlatformAdminInputSchema.safeParse(input);
  if (!parsed.success) {
    const summary = parsed.error.issues.map((issue) => issue.message).join(' ');
    throw new AdminBootstrapError('INVALID_INPUT', summary);
  }
  return parsed.data;
}

export function parseBootstrapCliArgs(argv: string[]): BootstrapPlatformAdminInput {
  let rawUid: string | undefined;
  let rawDisplayName: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--') {
      continue;
    }

    const eqIndex = arg.indexOf('=');
    const flagName = (eqIndex >= 0 ? arg.slice(0, eqIndex) : arg).toLowerCase();

    if (FORBIDDEN_CREDENTIAL_FLAGS.has(flagName)) {
      throw new AdminBootstrapError(
        'FORBIDDEN_CLI_ARGUMENT',
        `Credential or connection option "${flagName}" must never be passed via CLI arguments.`,
      );
    }

    const readFlagValue = (): string => {
      if (eqIndex >= 0) {
        return arg.slice(eqIndex + 1);
      }
      const nextArg = argv[i + 1];
      if (nextArg === undefined || nextArg.startsWith('--')) {
        throw new AdminBootstrapError('INVALID_INPUT', `Missing value for CLI option "${flagName}".`);
      }
      i += 1;
      return nextArg;
    };

    if (flagName === '--uid' || flagName === '--auth-subject') {
      if (rawUid !== undefined) {
        throw new AdminBootstrapError('INVALID_INPUT', 'Duplicate Supabase Auth UID option.');
      }
      rawUid = readFlagValue();
      continue;
    }

    if (flagName === '--display-name') {
      if (rawDisplayName !== undefined) {
        throw new AdminBootstrapError('INVALID_INPUT', 'Duplicate display name option.');
      }
      rawDisplayName = readFlagValue();
      continue;
    }

    throw new AdminBootstrapError(
      'INVALID_INPUT',
      arg.startsWith('--')
        ? `Unsupported CLI option "${flagName}". Allowed options: --uid, --display-name.`
        : 'Unexpected positional argument. Use --uid=<uuid> and --display-name="<name>".',
    );
  }

  return validateBootstrapInput({
    authSubject: rawUid,
    displayName: rawDisplayName,
  });
}

export function parsePreflightCliArgs(argv: string[]): { authSubject: string } {
  let rawUid: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--') {
      continue;
    }

    const eqIndex = arg.indexOf('=');
    const flagName = (eqIndex >= 0 ? arg.slice(0, eqIndex) : arg).toLowerCase();

    if (FORBIDDEN_CREDENTIAL_FLAGS.has(flagName)) {
      throw new AdminBootstrapError(
        'FORBIDDEN_CLI_ARGUMENT',
        `Credential or connection option "${flagName}" must never be passed via CLI arguments.`,
      );
    }

    const readFlagValue = (): string => {
      if (eqIndex >= 0) {
        return arg.slice(eqIndex + 1);
      }
      const nextArg = argv[i + 1];
      if (nextArg === undefined || nextArg.startsWith('--')) {
        throw new AdminBootstrapError('INVALID_INPUT', `Missing value for CLI option "${flagName}".`);
      }
      i += 1;
      return nextArg;
    };

    if (flagName === '--uid' || flagName === '--auth-subject') {
      if (rawUid !== undefined) {
        throw new AdminBootstrapError('INVALID_INPUT', 'Duplicate Supabase Auth UID option.');
      }
      rawUid = readFlagValue();
      continue;
    }

    throw new AdminBootstrapError(
      'INVALID_INPUT',
      arg.startsWith('--')
        ? `Unsupported CLI option "${flagName}". Allowed option: --uid.`
        : 'Unexpected positional argument. Use --uid=<uuid>.',
    );
  }

  return {
    authSubject: normalizeAuthSubject(rawUid),
  };
}
