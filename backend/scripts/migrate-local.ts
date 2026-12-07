// Applies migrations to a local Postgres (docker-compose). Usage: npm run migrate:local
import pg from 'pg';
import { runMigrations } from '../src/db/runMigrations.js';

async function main() {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/appdb' });
  const applied = await runMigrations(pool);
  console.log(JSON.stringify({ msg: 'migrations_applied', applied }));
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
