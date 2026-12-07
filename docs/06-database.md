# 06 · Database setup & security best practices

## 1. What is provisioned (`infra/rds.tf`)

| Setting | dev | prod | Why |
|---|---|---|---|
| Engine | PostgreSQL 16 | PostgreSQL 16 | |
| Instance | `db.t4g.micro` | `db.t4g.medium` | Graviton burstable. Size up with metrics |
| Storage | gp3 20 GiB, **autoscaling to 100 GiB** | same | gp3 baseline 3,000 IOPS. No out-of-disk outages |
| Multi-AZ | off | **on** | synchronous standby, ~60–120 s automatic failover |
| Read replicas | 0 | 1 | read scaling and fast DR promotion |
| Subnets | isolated DB subnets (no route to IGW/NAT) | same | |
| `publicly_accessible` | false | false | |
| Encryption | KMS at rest | same | |
| TLS | `rds.force_ssl=1`, CA `rds-ca-rsa2048-g1` | same | plain-text connections are rejected |
| Credentials | `manage_master_user_password = true` | same | generated, stored and **rotated** by RDS in Secrets Manager |
| Backups | 7 days PITR, window 00:30–01:30 IST | 14 days | point-in-time restore to any second |
| Deletion protection | off | **on** + final snapshot | |
| Monitoring | Enhanced Monitoring 60 s; `postgresql` + `upgrade` logs → CloudWatch; slow-query log > 500 ms | same | |
| Minor upgrades | automatic in maintenance window (Sun 20:30 UTC = Mon 02:00 IST) | same | |

### RDS Proxy

* Lambda can open hundreds of connections in a burst. `db.t4g.micro` allows ~80. **RDS Proxy** multiplexes client connections onto a small pool (`max_connections_percent = 90`, `max_idle_connections_percent = 50`).
* Lambda and Fargate both connect to the **proxy endpoint**. The proxy authenticates to the DB with the same RDS-managed secret and handles rotation transparently.
* `require_tls = true`. Proxy certificates are ACM-issued (publicly trusted), so clients verify them with the default trust store. For direct-to-RDS connections the image ships the RDS CA bundle at `/certs/rds-global-bundle.pem`.
* Failover is faster too: the proxy keeps client connections open while the Multi-AZ standby takes over.

## 2. Network path and security groups

```
Lambda (lambda-sg) ─┐
                    ├─5432─▶ RDS Proxy (rds-proxy-sg) ─5432─▶ RDS (rds-sg)   [isolated subnets]
Fargate (ecs-sg) ───┘
```

`rds-sg` also allows `lambda-sg` and `ecs-sg` directly. That way the proxy can be switched off (`enable_rds_proxy = false`) without touching rules. Nothing else in the VPC, and nothing outside it, can reach port 5432.

## 3. Connecting from application code

| | Lambda (`backend/src/lib/db.ts`) | Fargate (`graphql-server/src/db.ts`) |
|---|---|---|
| Host | `DB_HOST` = proxy endpoint (from SSM) | `DB_HOST` = proxy endpoint (task env) |
| User | read from the secret at cold start | injected by ECS: `secrets: DB_USER = <secret-arn>:username::` |
| Password | `password: async () => secret.password` (5-min cache) | same, via the task role |
| Pool | `max: 2` per execution environment (the proxy does the real pooling) | `max: 10` per task |
| TLS | `rejectUnauthorized: true` | same (+ RDS CA for direct connections) |
| On fatal pool error | drop pool + secret cache → rebuild on next invoke | logged, `pg` replaces broken clients |

## 4. Schema & migrations

Tables (`backend/src/db/migrations.ts`):

```sql
tasks(id uuid PK default gen_random_uuid(), title varchar(200), description text,
      status varchar(20) CHECK (status IN ('TODO','IN_PROGRESS','DONE')),
      priority varchar(10) DEFAULT 'MEDIUM' CHECK (priority IN ('LOW','MEDIUM','HIGH')),  -- 003
      due_date date,                                                                    -- 003
      created_at timestamptz, updated_at timestamptz)
  INDEX (status, created_at DESC), INDEX (due_date) WHERE status <> 'DONE'

ws_connections(connection_id varchar(128), topic varchar(64), connected_at timestamptz,
               PRIMARY KEY (connection_id, topic))
  INDEX (topic)

schema_migrations(id varchar(100) PK, applied_at timestamptz)
```

Migration runner rules:

* **Forward-only, append-only**, with ids sorted lexically (`001_…`, `002_…`).
* Each migration runs in **its own transaction**, so it either applies fully or not at all.
* A **Postgres advisory lock** (`pg_advisory_lock(727274)`) serialises concurrent runs. The Lambda also has reserved concurrency 1.
* SQL is idempotent (`IF NOT EXISTS`), so re-running is harmless. A unit test enforces this and forbids `DROP TABLE/COLUMN`.
* It runs from **inside the VPC** (`migrate` Lambda) and is invoked by CI after the Lambda deploy and before the new container version rolls out.
* The same code runs locally (`npm run migrate:local`, docker-compose `migrate` service).

## 5. Backup, restore & DR

| Scenario | Procedure | RPO / RTO (approx.) |
|---|---|---|
| Bad data written by a bug | PITR to a new instance at `T-1min`, copy the affected rows back | RPO ≈ 5 min / RTO ≈ 20–30 min |
| AZ failure | Multi-AZ automatic failover (prod) | RPO 0 / RTO 1–2 min |
| Primary corruption or region-level issue for reads | Promote the read replica (`aws rds promote-read-replica`), repoint the proxy target | RPO = replica lag / RTO ≈ 10 min |
| Accidental `terraform destroy` (prod) | Blocked by `deletion_protection`. Otherwise restore from the final snapshot | |

Restore drill (run quarterly):

```bash
aws rds restore-db-instance-to-point-in-time \
  --source-db-instance-identifier gqlapp-prod \
  --target-db-instance-identifier gqlapp-prod-restore-test \
  --restore-time 2026-12-05T10:00:00Z \
  --db-subnet-group-name gqlapp-prod --vpc-security-group-ids <rds-sg> --no-publicly-accessible
```

## 6. Best-practice checklist

- [x] Private, isolated subnets, no public endpoint
- [x] SG-to-SG access only from the application tiers
- [x] TLS enforced server-side **and** verified client-side
- [x] Encryption at rest (KMS) for the instance, snapshots and replicas
- [x] Credentials generated and rotated by AWS, never in code, env files, Terraform state or CI logs
- [x] Connection pooling (RDS Proxy) sized for Lambda bursts
- [x] Automated backups + PITR, final snapshot and deletion protection in prod
- [x] Slow-query logging and engine logs shipped to CloudWatch, plus CPU, connections, memory, storage and latency alarms
- [x] Parameterised queries only, `CHECK` constraints, length limits
- [x] Migrations transactional, locked and backward compatible (expand/contract)
- [ ] Separate least-privilege `app_rw` DB role (backlog, see [04 §8](04-iam-and-security.md#8-known-gaps-and-the-hardening-backlog-honest-list))
- [ ] IAM database authentication for humans (no shared passwords for break-glass access)
