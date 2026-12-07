# 05 · CI/CD pipeline (GitHub Actions)

## 1. Workflows at a glance

| File | Trigger | Purpose |
|---|---|---|
| `ci.yml` | every PR, pushes to non-main branches, **called by** `deploy.yml` | Quality gate: build, test and scan every component. Posts a Terraform plan on PRs |
| `deploy.yml` | push to `main` → **dev**; tag `v*.*.*` → **prod**; manual dispatch | Runs `ci.yml`, then the reusable `_deploy.yml` for the chosen environment |
| `_deploy.yml` | `workflow_call` | Terraform apply, then the application release, smoke tests and **automatic rollback** |
| `rollback.yml` | manual (`workflow_dispatch`) | Roll any component back to the previous or a chosen version |
| `destroy.yml` | manual, typed confirmation | Tear down a non-prod environment (cost control) |

```mermaid
flowchart LR
  PR[Pull request] --> CI
  subgraph CI[ci.yml]
    direction TB
    A1[graphql-server: typecheck · test · audit · docker build · Trivy]
    A2[backend: typecheck · test · esbuild bundle · audit]
    A3[frontend: typecheck · test · build]
    A4[integration: docker compose + e2e]
    A5[terraform: fmt · validate · Checkov]
    A6[terraform plan → PR summary]
  end
  main[push main] --> CI2[ci.yml] --> TF[TF apply dev] --> REL[release dev]
  tag[tag v*] --> CI3[ci.yml] --> APPROVE{{prod approval}} --> TFP[TF apply prod] --> RELP[release prod]
```

## 2. CI (`ci.yml`): what must pass before anything deploys

| Job | Steps | Fails the build when |
|---|---|---|
| `graphql-server` | `npm ci` → `tsc --noEmit` → vitest (16 tests) → `npm audit --omit=dev --audit-level=high` → `docker build` → **Trivy** image scan | type error, test failure, high/critical vulnerable dependency, fixable HIGH/CRITICAL CVE in the image |
| `backend` | `npm ci` → typecheck → vitest (13 tests) → `bundle:check` (esbuild bundles all 6 handlers) → audit | any of the above, or an un-bundleable import |
| `frontend` | `npm ci` → typecheck → vitest + Testing Library (5 tests) → `vite build` | |
| `integration` | `docker compose up --wait` (Postgres 16 → migrations → server image) → `scripts/integration-test.sh` | any GraphQL e2e assertion fails |
| `terraform` | `fmt -check` → `init -backend=false` → `validate` → **Checkov** (soft-fail report) | formatting or invalid config |
| `terraform-plan` (PRs only) | OIDC → **read-only** role → `terraform plan` (dev) → job summary | plan error |

Concurrency: `cancel-in-progress: true` per ref, so a new push cancels the outdated CI run.

## 3. CD (`_deploy.yml`): release sequence

### Job 1: `terraform` (GitHub Environment = target env)

1. Assume the `tf-apply` role via OIDC.
2. `terraform init` with the env's backend config (the state bucket comes from a variable).
3. `terraform plan -detailed-exitcode`. The full plan goes to the job summary.
4. `terraform apply tfplan` **only if there are changes** (exit code 2). The exact reviewed plan file is applied.

### Job 2: `release` (needs `terraform`)

| # | Step | Detail |
|---|---|---|
| 0 | Context | Read IDs from SSM `/gqlapp/<env>/*` (buckets, ECR, cluster, distribution) |
| 0 | **Record rollback targets** | Latest Serverless deployment timestamp, current ECS task definition, `releases/LAST_GOOD` frontend SHA. Written to the job summary |
| 1 | **Lambda deploy** | `npx serverless deploy --stage <env> --conceal`. A failed CloudFormation update is rolled back by CloudFormation itself |
| 2 | **Migrations** | `aws lambda invoke migrate`. The step fails if `FunctionError` is set |
| 3 | Resolve endpoints | `HttpApiUrl` and `ServiceEndpointWebsocket` from stack outputs |
| 4 | **Image** | QEMU + Buildx → `linux/arm64` → push `:<git-sha>` (immutable) with a GHA layer cache |
| 5 | **ECS** | Render the latest task-definition revision with the new image and `APP_VERSION=<sha>` → `amazon-ecs-deploy-task-definition` (waits for stability, up to 15 min) |
| 6 | Verify | The PRIMARY deployment must be the new revision with `rolloutState=COMPLETED`. This catches a silent circuit-breaker rollback |
| 7 | **API smoke test** | `integration-test.sh <HttpApiUrl>` (full CRUD in dev, read-only `SMOKE_ONLY=1` in prod), 3 retries |
| 8 | Frontend build | `VITE_GRAPHQL_URL` / `VITE_WS_URL` injected from step 3 |
| 9 | **Publish frontend** | Archive to `artifacts/releases/<sha>/`, then upload hashed assets (`max-age=1y, immutable`), then `index.html` (`no-cache`), then delete stale files, then invalidate `/index.html` only |
| 10 | Frontend smoke | CloudFront URL returns the SPA shell (12 × 10 s retries) |
| 11 | Mark good | `releases/LAST_GOOD = <sha>`. Release summary |
| R | **Rollback (on failure)** | Frontend (if touched) → ECS (if touched) → Lambda (`serverless rollback --timestamp`). See [09](09-rollback-strategy.md) |

Concurrency: `group: deploy-<env>`, `cancel-in-progress: false`. Two deploys never overlap, and a running deploy is never killed halfway.

## 4. Environments, promotion and approvals

| | dev | prod |
|---|---|---|
| Trigger | every merge to `main` | annotated tag `vX.Y.Z` on a commit already running in dev |
| Approval | none | **required reviewers** on the `prod` GitHub Environment (gates both jobs) |
| Smoke tests | full CRUD | read-only |
| Infra profile | single NAT, t4g.micro, 1–3 tasks, Spot-heavy | per-AZ NAT, Multi-AZ t4g.medium + replica, 2–10 tasks, WAF, endpoints |

The same commit, the same image tag and the same pipeline code are used in both environments. Only the tfvars and Serverless `params` differ.

## 5. Configuration reference

| Name | Kind | Scope | Used by |
|---|---|---|---|
| `DEPLOY_ROLE_ARN` | variable | environment | release, rollback |
| `TF_APPLY_ROLE_ARN` | variable | environment | terraform, destroy |
| `TF_PLAN_ROLE_ARN` | variable | repository | PR plan |
| `TF_STATE_BUCKET` | variable | env + repo | all Terraform steps |
| `ALERT_EMAIL` | variable | env + repo | Terraform `alert_email` |
| `SERVERLESS_ACCESS_KEY` | **secret** | repository | Serverless CLI |

## 6. Why these choices

* **A reusable workflow (`_deploy.yml`).** dev and prod run identical steps, so prod is never the first place a step runs.
* **Infra before app, in the same run.** Application changes that need new infrastructure (a new env var, a new permission) land atomically and in order.
* **Render from the latest task definition.** Terraform owns the *shape* of the task (roles, secrets, sizing) and CI owns the *image*. `ignore_changes = [task_definition]` on the service keeps them from fighting.
* **Migrations through a Lambda.** RDS stays in isolated subnets, and no bastion or self-hosted runner is needed.
* **Smoke tests use the public path.** They exercise CloudFront/API Gateway → Lambda → ALB → Fargate → Proxy → RDS, so a passing smoke test proves every integration.
