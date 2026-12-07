# 02 · Development guide

## 1. Prerequisites

| Tool | Version used | Needed for |
|---|---|---|
| Node.js / npm | 22+ (tested on 26) | all packages |
| Docker + Compose v2 | 24+ | local stack, image builds |
| Terraform | ≥ 1.10 (tested 1.17) | infra |
| AWS CLI v2 | any recent | deploys, debugging |
| Serverless Framework | v4 (installed per project via `npx`) | Lambda deploys (needs a free `SERVERLESS_ACCESS_KEY`) |

## 2. Repository layout

| Path | What lives there | Test command |
|---|---|---|
| `graphql-server/src/schema.ts` | GraphQL SDL | |
| `graphql-server/src/resolvers.ts` | resolvers with input validation and event publishing | `npm test` |
| `graphql-server/src/db.ts` | `pg` pool (password fetched from Secrets Manager per connection) and `TaskRepository` | |
| `graphql-server/src/app.ts` | Express 5 + Apollo, `/health`, internal-key middleware, 100 KB body limit | `npm test` |
| `backend/src/functions/*.ts` | one file per Lambda handler | `npm test` |
| `backend/src/db/migrations.ts` | ordered, idempotent SQL migrations | `npm test` |
| `backend/src/lib/` | secrets cache, pg pool, logger | |
| `frontend/src/` | React app, tiny GraphQL client, WebSocket subscription client | `npm test` |
| `infra/*.tf` | one file per concern (network, rds, ecs, …) | `make tf-validate` |

## 3. Run everything locally

```bash
make install
make local-up     # postgres:16 → migrate (same code as the Lambda) → graphql-server image
make itest        # end-to-end GraphQL tests
cd frontend && cp .env.example .env && npm run dev   # http://localhost:5173
```

| Local piece | Stands in for |
|---|---|
| `postgres` container | RDS PostgreSQL |
| `migrate` container (`npm run migrate:local`) | `migrate` Lambda |
| `graphql-server` container (same Dockerfile, `INTERNAL_API_KEY=local-dev-key`) | Fargate task |
| Vite dev proxy adding `x-internal-api-key` | `graphqlGateway` Lambda |

Try it by hand:

```bash
curl -s localhost:4000/graphql -H 'content-type: application/json' \
  -H 'x-internal-api-key: local-dev-key' \
  -d '{"query":"mutation { createTask(input:{title:\"hello\"}) { id status } }"}'
```

Stop and wipe the stack with `make local-down`.

## 4. Adding a feature end-to-end (example: `priority` on tasks)

1. **Migration.** Append to `backend/src/db/migrations.ts`, and never edit an applied one:
   ```ts
   { id: '003_task_priority', sql: `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS priority smallint NOT NULL DEFAULT 3;` }
   ```
   The change must be *additive* (expand/contract, see [09](09-rollback-strategy.md#4-database-changes-and-rollbacks)).
2. **Schema.** Add `priority: Int!` to `Task` in `graphql-server/src/schema.ts`.
3. **Repository.** Add the column to `COLUMNS` and to the insert in `db.ts`.
4. **Tests.** Extend `graphql-server/test/resolvers.test.ts`, then run `npm test` and `make itest`.
5. **UI.** Add the field to `TASK_FIELDS` in `frontend/src/graphql.ts`.
6. Open a PR. CI runs every check and posts a Terraform plan. Merging deploys to dev.

## 5. Conventions

* **TypeScript strict** everywhere. `npm run typecheck` must pass.
* **Parameterised SQL only.** No string concatenation of user input.
* **Structured JSON logs** (`{level,msg,...}`). `level=error` lines feed a CloudWatch metric filter and alarm.
* **Secrets are never read from env vars in code paths that run in AWS.** Only ARNs are put in env vars, and the value is fetched at runtime.
* **Config comes from SSM / env, not code.** Nothing account-specific is committed.
* Conventional commit messages (`feat:`, `fix:`, `chore:`). Releases are cut with `git tag vX.Y.Z`.

## 6. Useful scripts

| Command | Where | Purpose |
|---|---|---|
| `npm run dev` | graphql-server | hot-reload server (`tsx watch`) |
| `npm run bundle:check` | backend | esbuild-bundles every Lambda exactly as Serverless would |
| `npm run migrate:local` | backend | migrations against `DATABASE_URL` |
| `npx serverless package --stage dev` | backend | build the CloudFormation template without deploying (needs AWS + SSM params) |
| `./scripts/integration-test.sh <url>` | root | e2e tests against local or any deployed API (`SMOKE_ONLY=1` for read-only) |
| `python3 docs/diagrams/generate_architecture.py` | root | regenerate the architecture SVG |
