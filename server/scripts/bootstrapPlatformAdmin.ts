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
      profileId: result.profile.id,
      role: result.profile.role,
      accountStatus: result.profile.accountStatus,
      organisationId: result.profile.organisationId,
      auditLogCreated: result.auditLogCreated,
      ...(result.auditLogId ? { auditLogId: result.auditLogId } : {}),
    });
    process.exit(0);
  } catch (err) {
    logger.error('Platform administrator bootstrap failed; stopping safely', { error: err });
    process.exit(1);
  }
}

void main();
