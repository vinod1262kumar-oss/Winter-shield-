import 'dotenv/config';
import { runPlatformAdminPreflightFromEnv } from '../services/adminBootstrapPreflight.ts';
import { parsePreflightCliArgs } from '../services/bootstrapValidation.ts';
import { logger } from '../services/logger.ts';

async function main(): Promise<void> {
  try {
    const { authSubject } = parsePreflightCliArgs(process.argv.slice(2));
    const report = await runPlatformAdminPreflightFromEnv(authSubject);

    const logMeta = {
      readOnly: report.readOnly,
      outcome: report.outcome,
      canBootstrap: report.canBootstrap,
      checks: report.checks,
      reason: report.reason,
    };

    if (report.outcome === 'ready_to_bootstrap' || report.outcome === 'already_bootstrapped') {
      logger.info('Administrator bootstrap preflight completed', logMeta);
      process.exit(0);
    }

    logger.warn('Administrator bootstrap preflight blocked', logMeta);
    process.exit(1);
  } catch (err) {
    logger.error('Administrator bootstrap preflight failed', { error: err });
    process.exit(1);
  }
}

void main();
