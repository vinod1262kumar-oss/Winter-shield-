
import 'dotenv/config';
import {
  parseBootstrapCliArgs,
  runPlatformAdminBootstrapFromEnv,
} from '../services/adminBootstrap.ts';
import { logger } from '../services/logger.ts';

async function main(): Promise<void> {
  try {
    const input = parseBootstrapCliArgs(process.argv.slice(2));
    const result = await runPlatformAdminBootstrapFromEnv(input);

    logger.info('Platform administrator bootstrap completed', {
      outcome: result.outcome,
      role: result.profile.role,
      accountStatus: result.profile.accountStatus,
      auditLogCreated: result.auditLogCreated,
    });

    process.exit(0);
  } catch (err) {
    const safeError =
      err instanceof Error
        ? {
            name: err.name,
            code:
              'code' in err && typeof err.code === 'string'
                ? err.code
                : 'BOOTSTRAP_FAILED',
            message: err.message,
          }
        : {
            name: 'UnknownError',
            code: 'BOOTSTRAP_FAILED',
            message: 'An unexpected error occurred.',
          };

    logger.error('Platform administrator bootstrap failed; stopping safely', {
      error: safeError,
    });

    process.exit(1);
  }
}

void main();
