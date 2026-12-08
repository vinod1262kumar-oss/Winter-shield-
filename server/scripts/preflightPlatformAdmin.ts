import 'dotenv/config';
import {
  runPlatformAdminPreflightFromEnv,
  sanitizePreflightReport,
} from '../services/adminBootstrapPreflight.ts';
import { parsePreflightCliArgs } from '../services/bootstrapValidation.ts';
import { logger } from '../services/logger.ts';

async function main(): Promise<void> {
  try {
    const { authSubject } = parsePreflightCliArgs(process.argv.slice(2));
    const report = await runPlatformAdminPreflightFromEnv(authSubject);
    const sanitizedReport = sanitizePreflightReport(report);

    const logMeta = {
      readOnly: sanitizedReport.readOnly,
      outcome: sanitizedReport.outcome,
      canBootstrap: sanitizedReport.canBootstrap,
      checks: sanitizedReport.checks,
      reason: sanitizedReport.reason,
    };

    if (
      sanitizedReport.outcome === 'ready_to_bootstrap' ||
      sanitizedReport.outcome === 'already_bootstrapped'
    ) {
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
