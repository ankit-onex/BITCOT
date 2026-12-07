import { runMigrations } from '../db/runMigrations.js';
import { getPool } from '../lib/db.js';
import { log } from '../lib/log.js';

/** Invoked by GitHub Actions (`aws lambda invoke`) after each backend deploy. */
export async function handler(): Promise<{ applied: string[] }> {
  const applied = await runMigrations(await getPool());
  log('info', 'migrations_applied', { applied });
  return { applied };
}
