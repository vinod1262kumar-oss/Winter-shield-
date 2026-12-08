import 'dotenv/config';
import {
  createSanitizedPreflightFailure,
  runPlatformAdminPreflightFromEnv,
  sanitizePreflightReport,
} from '../services/adminBootstrapPreflight.ts';
import { parsePreflightCliArgs } from '../services/bootstrapValidation.ts';
import { logger } from '../services/logger.ts';

async function main(): Promise<void> {
  try {
    const { authSubject } = parsePreflightCliArgs(process.argv.slice(2));
    const sanitized = sanitizePreflightReport(
      await runPlatformAdminPreflightFromEnv(authSubject),
    );

    const logMeta = {
      readOnly: sanitized.readOnly,
      outcome: sanitized.outcome,
      canBootstrap: sanitized.canBootstrap,
      checks: sanitized.checks,
      reason: sanitized.reason,
    };

    if (sanitized.outcome === 'ready_to_bootstrap' || sanitized.outcome === 'already_bootstrapped') {
      logger.info('Administrator bootstrap preflight completed', logMeta);
      process.exit(0);
    }

    logger.warn('Administrator bootstrap preflight blocked', logMeta);
    process.exit(1);
  } catch (err) {
    const failureSnapshot = createSanitizedPreflightFailure(
      err,
      Boolean(process.env['DIRECT_URL']?.trim()),
    );
    logger.error('Administrator bootstrap preflight failed', {
      readOnly: failureSnapshot.readOnly,
      outcome: failureSnapshot.outcome,
      canBootstrap: failureSnapshot.canBootstrap,
      checks: failureSnapshot.checks,
      reason: failureSnapshot.reason,
    });
    process.exit(1);
  }
}

void main();
