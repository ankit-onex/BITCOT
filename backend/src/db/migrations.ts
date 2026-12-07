/**
 * Ordered, idempotent, forward-only migrations. Applied by the `migrate` Lambda
 * (which runs inside the VPC, so CI never needs network access to the private RDS).
 * Rule: migrations must be backward compatible with the previous app version
 * (expand -> deploy -> contract) so an application rollback never needs a DB rollback.
 */
export const migrations: { id: string; sql: string }[] = [
  {
    id: '001_create_tasks',
    sql: `
      CREATE TABLE IF NOT EXISTS tasks (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        title       varchar(200) NOT NULL,
        description text,
        status      varchar(20)  NOT NULL DEFAULT 'TODO'
                    CHECK (status IN ('TODO', 'IN_PROGRESS', 'DONE')),
        created_at  timestamptz  NOT NULL DEFAULT now(),
        updated_at  timestamptz  NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_status_created ON tasks (status, created_at DESC);
    `,
  },
  {
    id: '002_create_ws_connections',
    sql: `
      CREATE TABLE IF NOT EXISTS ws_connections (
        connection_id varchar(128) NOT NULL,
        topic         varchar(64)  NOT NULL DEFAULT '__connected__',
        connected_at  timestamptz  NOT NULL DEFAULT now(),
        PRIMARY KEY (connection_id, topic)
      );
      CREATE INDEX IF NOT EXISTS idx_ws_connections_topic ON ws_connections (topic);
    `,
  },
  {
    // Additive (expand) change: existing rows get defaults, the previous app version keeps working.
    id: '003_task_priority_due_date',
    sql: `
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS priority varchar(10) NOT NULL DEFAULT 'MEDIUM';
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS due_date date;
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tasks_priority_check') THEN
          ALTER TABLE tasks ADD CONSTRAINT tasks_priority_check CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH'));
        END IF;
      END $$;
      CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks (due_date) WHERE status <> 'DONE';
    `,
  },
];

export const MIGRATIONS_TABLE = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    id         varchar(100) PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  );`;
