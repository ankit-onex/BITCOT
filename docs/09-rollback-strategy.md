# 09 · Rollback strategy

**Goal:** if a deployment fails *at any point*, or a bad release is discovered later, production returns to the last known-good version **automatically** where possible and in **one click** otherwise. Nobody has to rebuild anything.

This works because every deployable unit is versioned and kept:

| Component | Version identifier | Kept where | Retention |
|---|---|---|---|
| Lambda functions | Serverless deployment **timestamp** | S3 deployment bucket `serverless/gqlapp-backend/<env>/<ts>-<date>/` (template + zip) | Serverless keeps the latest 5; bucket versioning 30 d |
| GraphQL server | **git SHA** image tag → ECS **task-definition revision** | ECR (immutable tags) + ECS revisions | last 30 images |
| Frontend | **git SHA** | `artifacts/releases/<sha>/` + pointer `releases/LAST_GOOD` | 60 days |
| Infrastructure | git commit + Terraform state versions | git + S3 state bucket (versioned) | forever |

## 1. Layered automatic rollback

```mermaid
flowchart TD
  D[Deploy step] -->|CloudFormation update fails| CFN[CloudFormation auto-rollback<br/>stack returns to previous template]
  D -->|new tasks never healthy| CB[ECS deployment circuit breaker<br/>rollback = true]
  D -->|tasks healthy but 5xx spike| AL[ECS deployment alarm<br/>alb-target-5xx → rollback]
  D -->|smoke test or any later step fails| GH[GitHub Actions rollback steps]
  GH --> F[frontend: re-sync releases/PREV_SHA + invalidate]
  GH --> E[ECS: update-service → PREV_TASK_DEF, wait stable]
  GH --> L[Lambda: serverless rollback --timestamp PREV_TS]
```

| Layer | What triggers it | Owner | Implemented in |
|---|---|---|---|
| 1. CloudFormation | Any resource in the Serverless stack fails to update | AWS | built-in |
| 2. ECS circuit breaker | Tasks of the new revision fail to start or fail health checks repeatedly | AWS | `deployment_circuit_breaker { enable = true, rollback = true }` |
| 3. ECS deployment alarms | `alb-target-5xx` goes into ALARM **during** the deployment | AWS | `alarms { alarm_names = [alb_target_5xx], rollback = true }` |
| 4. Pipeline | Migration failure, ECS verification failure, API or frontend smoke-test failure, any step error | GitHub Actions | `_deploy.yml` "Rollback …" steps (`if: failure()`) |
| 5. Manual | A bug found after release | On-call engineer | `rollback.yml` |

### How the pipeline knows what to roll back to

Before changing anything, the `release` job records:

```bash
PREV_SLS_TS=$(aws s3 ls s3://$DEPLOYMENT_BUCKET/serverless/gqlapp-backend/$STAGE/ | awk '{print $2}' | sort | tail -1 | cut -d- -f1)
PREV_TASK_DEF=$(aws ecs describe-services ... --query 'services[0].taskDefinition')
PREV_FRONTEND_SHA=$(aws s3 cp s3://$ARTIFACTS_BUCKET/releases/LAST_GOOD -)
```

These values are printed in the job summary. On failure, each rollback step runs **only for components that were actually changed**. For example, if the Lambda deploy itself failed, CloudFormation has already restored it, so the Serverless rollback step is skipped (`steps.backend.conclusion == 'success'` guard).

The pipeline also catches a **silent** ECS rollback. After the deploy action returns, it checks that the PRIMARY deployment is the new task definition with `rolloutState = COMPLETED`. If the circuit breaker rolled back, the step fails and the rest of the release is undone too, so the frontend and Lambda never end up out of step with the container.

`LAST_GOOD` is only updated **after** every smoke test passes, so it always points at a release that was verified end-to-end.

## 2. Manual rollback (`rollback.yml`)

**Actions → Rollback → Run workflow**

| Input | Default (empty) | Example |
|---|---|---|
| `environment` | — | `prod` |
| `component` | `all` | `backend`, `ecs`, `frontend` |
| `backend_timestamp` | the deployment before the current one | `1733412345678` (`npx serverless deploy list --stage prod`) |
| `ecs_task_definition` | current revision − 1 | `gqlapp-prod-graphql-server:41` |
| `frontend_sha` | previous `releases/<sha>` | `3f2a9c1…` |

It uses the same deploy role and GitHub Environment, so prod rollbacks still need the environment's approval. Add a dedicated "rollback approvers" group if faster break-glass is needed.

CLI equivalents (for a laptop with the deploy role):

```bash
npx serverless rollback --timestamp <ts> --stage prod                      # Lambda
aws ecs update-service --cluster gqlapp-prod --service graphql-server \
  --task-definition gqlapp-prod-graphql-server:<rev>                         # Fargate
aws s3 sync s3://<artifacts>/releases/<sha>/ s3://<frontend>/ --delete && \
aws cloudfront create-invalidation --distribution-id <id> --paths '/*'     # Frontend
```

## 3. Infrastructure (Terraform) rollback

Terraform is declarative, so a rollback is a **revert commit**: `git revert <sha>` → PR (plan visible) → merge → apply. The state bucket is versioned, so a corrupted state can be restored from a previous object version. Destructive changes to data resources are protected by `deletion_protection` (RDS prod) and `prevent_destroy` (state bucket).

## 4. Database changes and rollbacks

Application rollbacks **never roll the schema back**. Down-migrations on live data are where outages and data loss come from. Every migration must therefore be **backward compatible with the previous application version** (expand → migrate → contract):

| Change | Release N (expand) | Release N+1 | Release N+2 (contract) |
|---|---|---|---|
| Add column | `ADD COLUMN … NULL` or with `DEFAULT` | code starts using it | (optional) `SET NOT NULL` |
| Rename column | add new column + backfill/trigger | code reads new, writes both | drop old column |
| Drop column | stop using it in code | — | `DROP COLUMN` |

This guarantees the previous container image and Lambda version still work against the migrated schema, so any of the rollbacks above is always safe. A unit test (`backend/test/migrations.test.ts`) forbids `DROP TABLE/COLUMN` in migrations, which forces contract steps to be deliberate.

If data itself is damaged, the fix is point-in-time restore ([06 §5](06-database.md#5-backup-restore--dr)), not a down-migration.

## 5. Rollback drill (do this once per quarter)

1. Deploy a commit whose `/health` returns 500. Expected: the circuit breaker plus the pipeline roll back, and the summary lists the restored versions.
2. Deploy a commit that returns `{errors}` for `tasks`. Expected: the smoke test fails and all three components are restored.
3. Run `rollback.yml` with `component=frontend` and confirm the previous UI is served after invalidation.
4. Record time-to-recover. Target: < 10 min automatic, < 5 min manual trigger to restored.

## 6. Canary deployments (next step)

The current strategy is rolling deploys with fast rollback. For a gradual traffic shift the next steps are:

* **Lambda**: `serverless-plugin-canary-deployments` (CodeDeploy `Canary10Percent5Minutes`, alarms as automatic rollback triggers) on the gateway alias.
* **ECS**: CodeDeploy blue/green (`deployment_controller { type = "CODE_DEPLOY" }`) or ECS native blue/green with a test listener, rolling back on `alb-target-5xx` / `alb-p95-latency`.
