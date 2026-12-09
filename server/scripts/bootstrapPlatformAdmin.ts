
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
  } catch {
    logger.error('Platform administrator bootstrap failed; stopping safely', {
      error: {
        name: 'BootstrapError',
        code: 'BOOTSTRAP_FAILED',
        message: 'Bootstrap failed. Details withheld for security.',
      },
    });

    process.exit(1);
  }
}

void main();
