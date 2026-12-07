import fs from 'node:fs';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import pg from 'pg';

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH';

export interface Task {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: Priority;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskStats {
  total: number;
  todo: number;
  inProgress: number;
  done: number;
  overdue: number;
}

/** Fields that may be changed by updateTask (whitelist -> safe dynamic SQL). */
export interface TaskPatch {
  title?: string;
  description?: string | null;
  priority?: Priority;
  dueDate?: string | null;
}

const sm = new SecretsManagerClient({});
let cachedPassword: { value: string; expires: number } | undefined;

/**
 * RDS rotates the master password automatically (managed secret). Instead of reading it
 * once at task start, pg calls this for every NEW connection, so rotation never breaks
 * a running Fargate task. Cached for 5 minutes.
 */
async function passwordFromSecret(arn: string): Promise<string> {
  if (cachedPassword && cachedPassword.expires > Date.now()) return cachedPassword.value;
  const out = await sm.send(new GetSecretValueCommand({ SecretId: arn }));
  const value = (JSON.parse(out.SecretString ?? '{}') as { password: string }).password;
  cachedPassword = { value, expires: Date.now() + 5 * 60_000 };
  return value;
}

/**
 * Username is injected by ECS from AWS Secrets Manager (DB_USER); the password is fetched
 * at connect time (DB_SECRET_ARN). Nothing sensitive is baked into the image or task definition.
 */
export function createPool(env = process.env): pg.Pool {
  const ssl =
    env.DB_SSL === 'true'
      ? {
          rejectUnauthorized: true,
          // RDS Proxy uses ACM public certs (trusted by default). For direct RDS connections
          // the RDS CA bundle is baked into the image at /certs/rds-global-bundle.pem.
          ca: env.DB_SSL_CA_PATH && fs.existsSync(env.DB_SSL_CA_PATH) ? fs.readFileSync(env.DB_SSL_CA_PATH, 'utf8') : undefined,
        }
      : undefined;

  return new pg.Pool({
    host: env.DB_HOST ?? 'localhost',
    port: Number(env.DB_PORT ?? 5432),
    database: env.DB_NAME ?? 'appdb',
    user: env.DB_USER ?? 'postgres',
    password: env.DB_SECRET_ARN ? () => passwordFromSecret(env.DB_SECRET_ARN!) : (env.DB_PASSWORD ?? 'postgres'),
    max: Number(env.DB_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl,
  });
}

const COLUMNS = `id::text, title, description, status, priority,
  to_char(due_date, 'YYYY-MM-DD') AS "dueDate",
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt",
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt"`;

const PATCH_COLUMNS: Record<keyof TaskPatch, string> = {
  title: 'title',
  description: 'description',
  priority: 'priority',
  dueDate: 'due_date',
};

/** Thin data-access layer: every query is parameterised (no string concatenation of user input). */
export class TaskRepository {
  constructor(private readonly db: Pick<pg.Pool, 'query'>) {}

  async ping(): Promise<boolean> {
    await this.db.query('SELECT 1');
    return true;
  }

  async list(status?: TaskStatus): Promise<Task[]> {
    const { rows } = status
      ? await this.db.query(`SELECT ${COLUMNS} FROM tasks WHERE status = $1 ORDER BY created_at DESC LIMIT 500`, [status])
      : await this.db.query(`SELECT ${COLUMNS} FROM tasks ORDER BY created_at DESC LIMIT 500`);
    return rows as Task[];
  }

  async get(id: string): Promise<Task | null> {
    const { rows } = await this.db.query(`SELECT ${COLUMNS} FROM tasks WHERE id = $1`, [id]);
    return (rows[0] as Task) ?? null;
  }

  async create(input: { title: string; description?: string | null; priority?: Priority; dueDate?: string | null }): Promise<Task> {
    const { rows } = await this.db.query(
      `INSERT INTO tasks (title, description, priority, due_date) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
      [input.title, input.description ?? null, input.priority ?? 'MEDIUM', input.dueDate ?? null],
    );
    return rows[0] as Task;
  }

  async update(id: string, patch: TaskPatch): Promise<Task | null> {
    const sets: string[] = [];
    const values: unknown[] = [id];
    for (const key of Object.keys(PATCH_COLUMNS) as (keyof TaskPatch)[]) {
      if (patch[key] === undefined) continue;
      values.push(patch[key]);
      sets.push(`${PATCH_COLUMNS[key]} = $${values.length}`);
    }
    if (sets.length === 0) return this.get(id);
    const { rows } = await this.db.query(
      `UPDATE tasks SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
      values,
    );
    return (rows[0] as Task) ?? null;
  }

  async updateStatus(id: string, status: TaskStatus): Promise<Task | null> {
    const { rows } = await this.db.query(
      `UPDATE tasks SET status = $2, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, status],
    );
    return (rows[0] as Task) ?? null;
  }

  async delete(id: string): Promise<boolean> {
    const { rowCount } = await this.db.query('DELETE FROM tasks WHERE id = $1', [id]);
    return (rowCount ?? 0) > 0;
  }

  async stats(today?: string): Promise<TaskStats> {
    const { rows } = await this.db.query(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE status = 'TODO')::int AS todo,
             count(*) FILTER (WHERE status = 'IN_PROGRESS')::int AS "inProgress",
             count(*) FILTER (WHERE status = 'DONE')::int AS done,
             count(*) FILTER (WHERE status <> 'DONE' AND due_date < COALESCE($1::date, current_date))::int AS overdue
      FROM tasks`, [today ?? null]);
    return rows[0] as TaskStats;
  }
}
