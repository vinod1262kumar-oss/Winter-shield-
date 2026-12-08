import 'dotenv/config';
import { logger } from '../services/logger.ts';
import { runControlledMigration } from '../services/migrations.ts';

async function main(): Promise<void> {
  try {
    const result = await runControlledMigration();
    logger.info('Controlled migration operation finished successfully', {
      outcome: result.outcome,
      classification: result.classification,
      verifiedTables: result.verifiedTables,
    });
    process.exit(0);
  } catch (err) {
    logger.error('Controlled migration operation failed; stopping safely', { error: err });
    process.exit(1);
  }
}

void main();
