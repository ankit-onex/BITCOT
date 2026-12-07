import pg from 'pg';
import { clearSecretCache, getJsonSecret } from './secrets.js';

let pool: pg.Pool | undefined;

/**
 * One small pool per Lambda execution environment, reused across invocations.
 * Lambdas connect through RDS Proxy, which multiplexes thousands of short-lived
 * Lambda connections onto a few database connections.
 */
export async function getPool(env = process.env): Promise<pg.Pool> {
  if (pool) return pool;
  const arn = env.DB_SECRET_ARN;
  const username = arn ? (await getJsonSecret<{ username: string }>(arn)).username : (env.DB_USER ?? 'postgres');
  // Password resolved per new connection => automatic RDS secret rotation is picked up.
  const password = arn
    ? async () => (await getJsonSecret<{ password: string }>(arn)).password
    : (env.DB_PASSWORD ?? 'postgres');

  pool = new pg.Pool({
    host: env.DB_HOST,
    port: Number(env.DB_PORT ?? 5432),
    database: env.DB_NAME ?? 'appdb',
    user: username,
    password,
    max: 2,
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 5_000,
    ssl: env.DB_SSL === 'false' ? undefined : { rejectUnauthorized: true },
  });
  pool.on('error', () => {
    // Drop the pool + secret cache on fatal errors (e.g. password just rotated).
    clearSecretCache();
    pool = undefined;
  });
  return pool;
}

export function setPoolForTests(p: pg.Pool | undefined): void {
  pool = p;
}
