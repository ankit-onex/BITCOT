# Serverless GraphQL Platform on AWS

A GraphQL platform on AWS that is built to scale and covered by CI/CD. It includes:

* a **React** frontend on **S3 + CloudFront**
* **TypeScript Lambda** functions behind **API Gateway**
* a **private Apollo GraphQL server** on **ECS Fargate**
* **RDS PostgreSQL** in isolated subnets
* infrastructure as code with **Terraform** and the **Serverless Framework**
* **GitHub Actions** CI/CD with automated rollback
* **CloudWatch** monitoring and alerting
* **Secrets Manager** for secrets
* **auto scaling** at every tier

> Built for the *Mid-level DevOps Assessment: "Setup and Deploy a GraphQL-Based Serverless Architecture with RDS Integration"*.

![Architecture](docs/diagrams/architecture.png)

---

## Live deployment status (dev, ap-south-1)

| Component | Status | Detail |
|---|---|---|
| GraphQL API (HTTP) | ✅ live | `https://vmyg3qjuq0.execute-api.ap-south-1.amazonaws.com/graphql` |
| Subscriptions (WebSocket) | ✅ live | `wss://obj5o2vvv8.execute-api.ap-south-1.amazonaws.com/dev` |
| Lambda functions (6) | ✅ deployed | Serverless Framework v4, arm64, in the VPC |
| Apollo server on ECS Fargate | ✅ running | private, behind an internal ALB, image tag = git SHA |
| RDS PostgreSQL 16 + RDS Proxy | ✅ running | isolated subnets, TLS enforced, migrations 001–003 applied |
| CloudWatch alarms + dashboard | ✅ active | SNS e-mail alerts |
| GitHub Actions CI/CD | ✅ green | first full release on 2026-12-06: CI → Terraform → Lambda → migrations → ECS → smoke test |
| **CloudFront (frontend CDN)** | ⏸️ **pending AWS** | AWS requires **account verification** before a new account can create CloudFront distributions. Support case **179654876400808** was opened on 2026-12-06. Until it is verified, `enable_cloudfront = false` in `infra/envs/dev.tfvars` and the pipeline skips the frontend publish steps. The React app runs against the live AWS API from `npm run dev` (port 5173). |

**Turning CloudFront on** after AWS verifies the account takes one change: set `enable_cloudfront = true` and push. The pipeline then creates the distribution, publishes the React build, and runs the frontend smoke test.

### Issues found and fixed during the first real deployment

| # | Problem | Fix |
|---|---|---|
| 1 | The pinned `trivy-action` tag no longer existed | Pinned to `v0.36.0` |
| 2 | The CloudWatch dashboard body was rejected (metrics must be a list of lists) | Generated with `setproduct` |
| 3 | `rds.force_ssl` showed a change on every plan | Set `apply_method = "pending-reboot"`, the way RDS stores it |
| 4 | **npm audit** blocked the release: high-severity GHSA-c4qx-w738-7hr3 in `@graphql-tools/utils` (Apollo pins the vulnerable range) | npm `overrides` to the patched 12.0.4 |
| 5 | **Trivy** blocked the release: 33 HIGH/CRITICAL CVEs, all in npm bundled in `node:22-alpine` | Removed npm/yarn/corepack from the runtime image |
| 6 | GitHub OIDC sign-in failed: the repo issues **immutable subject claims** (`repo:owner@id/repo@id:…`) | New variable `github_oidc_sub_prefix` |
| 7 | CloudFront `AccessDenied: account must be verified` | Made CloudFront switchable; AWS Support case opened |

Items 4 and 5 show the quality gates working: vulnerable builds were stopped before anything reached AWS.

---

## Contents

0. [Live deployment status](#live-deployment-status-dev-ap-south-1)
1. [What is in this repository](#what-is-in-this-repository)
2. [Requirement → implementation map](#requirement--implementation-map)
3. [Quick start (local, 5 minutes)](#quick-start-local-5-minutes)
4. [Deploying to AWS](#deploying-to-aws)
5. [Documentation index](#documentation-index)
6. [Tech stack & key decisions](#tech-stack--key-decisions)
7. [Cost](#cost)

---

## What is in this repository

```
.
├── frontend/              React 19 + Vite SPA (GraphQL client + live WebSocket updates)
├── backend/               Lambda functions (TypeScript) deployed with Serverless Framework v4
│   ├── src/functions/     graphqlGateway · wsConnect · wsDisconnect · wsMessage · publisher · migrate
│   ├── src/db/            versioned SQL migrations + migration runner
│   ├── resources/         extra CloudFormation: DLQ, API GW alarms, Lambda autoscaling (prod)
│   └── serverless.yml
├── graphql-server/        Private Apollo Server 5 (Express 5) for ECS Fargate + Dockerfile
├── infra/                 Terraform: VPC, RDS(+Proxy, replicas), ECS, ALB, ECR, S3, CloudFront,
│   │                      IAM/OIDC, Secrets Manager, CloudWatch alarms + dashboard, SSM hand-over
│   ├── bootstrap/         one-time remote-state bucket
│   └── envs/              dev / prod tfvars + backend configs
├── .github/workflows/     ci.yml · deploy.yml · _deploy.yml · rollback.yml · destroy.yml
├── scripts/               integration-test.sh (local + post-deploy smoke tests)
├── docker-compose.yml     local stack: Postgres + migrations + GraphQL server
├── Makefile               developer shortcuts (make help)
└── docs/                  full documentation, architecture diagram, video script, slides
```

### How a request flows

| Operation | Path |
|---|---|
| **Page load** | Browser → CloudFront (HTTPS, edge cache) → private S3 bucket (Origin Access Control) |
| **Query / Mutation** | Browser → API Gateway HTTP API → `graphqlGateway` Lambda (validates, adds internal API key from Secrets Manager) → **internal** ALB → Apollo server on Fargate → RDS Proxy → RDS PostgreSQL |
| **Subscription** | Browser ⇄ API Gateway WebSocket → `wsConnect` / `wsMessage` Lambdas store the subscription in RDS. After every mutation the Fargate server async-invokes the `publisher` Lambda, which reads the subscribers from RDS and pushes the event through `@connections` |
| **Migrations** | GitHub Actions → `aws lambda invoke migrate` (the Lambda runs **inside** the VPC, so CI never needs network access to the private database) |

---

## Requirement → implementation map

| Assessment requirement | Where / how |
|---|---|
| **Frontend UI** | Kanban board (drag & drop between To do / In progress / Done), create/edit dialog with priority + due date, search / priority filter / sort / overdue-only, live stats + completion bar, system-status bar (API, DB, version, latency, real-time state), toasts, dark mode, keyboard shortcuts (`N`, `/`, `R`, `Esc`, `Ctrl+Enter`), optimistic updates with rollback on error |
| **Frontend**: React on AWS with cost-optimized hosting, caching, access control, SSL | `frontend/`, `infra/frontend.tf`: private S3 bucket + CloudFront with **OAC**, `CachingOptimized` policy, immutable hashed assets and a `no-cache` `index.html`, security-headers policy, HTTPS redirect, optional **ACM** custom domain and **WAF**, `PriceClass_200` (includes India edge locations) |
| **Backend**: multiple TypeScript Lambda functions for queries, mutations and subscriptions, deployed with SAM/Serverless | `backend/serverless.yml` (Serverless Framework v4, built-in esbuild). Six functions: HTTP GraphQL gateway (queries + mutations), WebSocket connect/disconnect/message (subscriptions), publisher (subscription fan-out), migrate |
| **Private GraphQL server on ECS Fargate** with IAM and security best practices | `graphql-server/` and `infra/ecs.tf`, `infra/alb.tf`: private subnets, no public IP, **internal** ALB that only the Lambda SG can reach, shared internal API key, separate execution and task IAM roles, read-only root FS, non-root user, Graviton, introspection off in prod |
| **RDS** (PostgreSQL) in private subnets with SGs, subnets and VPC; connected to Lambda and Fargate | `infra/rds.tf`, `infra/network.tf`, `infra/security_groups.tf`: isolated DB subnets with no internet route, SG-to-SG rules, **RDS Proxy**, `rds.force_ssl=1`, encryption, backups, Multi-AZ (prod), read replicas, storage autoscaling |
| **Lambda ⇄ GraphQL server ⇄ RDS integration** | gateway Lambda → Fargate (internal ALB), Fargate → RDS, Fargate → publisher Lambda (async invoke), WS Lambdas and publisher → RDS, migrate Lambda → RDS |
| **CI/CD with GitHub Actions**: build, test, deploy frontend and backend, validation before prod | `.github/workflows/`. CI gate covers typecheck, unit tests, docker-compose integration tests, `npm audit`, Trivy image scan, `terraform fmt/validate`, Checkov and a PR plan. CD: push to `main` deploys **dev**; tag `v*` deploys **prod** behind a GitHub Environment approval. Smoke tests run after every deploy |
| **CloudWatch** logs, metrics and alarms (errors, latency, invocations, DB connections) | `infra/monitoring.tf` + `backend/resources/base.yml`: **~30 alarms** → SNS e-mail, a dashboard, Container Insights, structured JSON logs + metric filter, X-Ray, RDS enhanced monitoring and log exports |
| **IAM** for Lambda, ECS, RDS and CI/CD | Least-privilege roles per component, GitHub **OIDC** (no static keys), three CI roles (deploy / tf-plan read-only / tf-apply with permission boundary). See [docs/04](docs/04-iam-and-security.md) |
| **Secrets Manager** + GitHub Actions variables | DB password is generated **and rotated by RDS** (`manage_master_user_password`) and read at connection time. The internal API key is generated by Terraform. ECS injects secrets at start. GitHub holds no AWS secrets: only role ARNs (variables) and `SERVERLESS_ACCESS_KEY` |
| **Scaling**: Lambda, ECS and RDS | ECS target tracking (CPU 60 %, 500 req/task) plus Fargate Spot. Lambda reserved concurrency and **provisioned concurrency auto scaling** (prod). API throttling. RDS Proxy, storage autoscaling, read replicas and Multi-AZ. See [docs/08](docs/08-scaling-strategy.md) |
| **Rollback** with Serverless + GitHub Actions | Automatic: CloudFormation stack rollback, ECS **circuit breaker** + **CloudWatch-alarm** rollback, and a pipeline that runs `serverless rollback --timestamp`, restores the previous ECS task definition and re-syncs the previous frontend release whenever a smoke test fails. A manual `rollback.yml` covers anything else. See [docs/09](docs/09-rollback-strategy.md) |
| **Architecture diagram** | [`docs/diagrams/architecture.png`](docs/diagrams/architecture.png) (plus SVG and generator script) |
| **Documentation** | [`docs/`](docs/), indexed below |

---

## Quick start (local, 5 minutes)

Prerequisites: Docker, Node.js 22+, npm.

```bash
make install          # npm ci in graphql-server, backend, frontend
make test             # unit tests (vitest): 34 tests across the three packages
make itest            # docker-compose: Postgres + migrations + GraphQL server, then e2e tests
```

Expected output of `make itest`:

```
Running GraphQL integration tests against http://localhost:4000
  ✔ health ok ({"data":{"health":{"status":"ok","database":"ok","version":"local"}}})
  ✔ createTask -> ced77f93-…
  ✔ updateTask (priority + due date)
  ✔ taskStats ({"data":{"taskStats":{"total":1,…}}})
  ✔ updateTaskStatus
  ✔ tasks(status: DONE) contains new task
  ✔ deleteTask
  ✔ input validation
All integration tests passed.
```

Run the **whole stack in Docker** (Postgres → migrations → GraphQL server → React/nginx):

```bash
make local-up                         # UI: http://localhost:8088   GraphQL: http://localhost:4000/graphql
./scripts/seed-demo.sh                # optional: 10 realistic demo tasks for screenshots / the video
# any ports you like:
FRONTEND_PORT=3001 API_PORT=4500 DB_PORT=5433 docker compose up -d --build --wait
make local-down                       # stop + delete data
```

In the frontend container, nginx stands in for CloudFront (static files, cache headers, SPA fallback) and for the gateway Lambda (it proxies `/graphql` and adds the internal API key). For hot reload while coding, use `cd frontend && cp .env.example .env && npm run dev` (port 5173). Details are in [docs/02-development-guide.md](docs/02-development-guide.md).

---

## Deploying to AWS

The short version follows. The full walk-through is in [docs/03-deployment-guide.md](docs/03-deployment-guide.md).

```bash
# 0. one-time: remote state bucket
cd infra/bootstrap && terraform init && terraform apply

# 1. edit infra/envs/dev.tfvars (github_repo, alert_email) + infra/envs/dev.s3.tfbackend (bucket)
cd ../ && terraform init -backend-config=envs/dev.s3.tfbackend
terraform apply -var-file=envs/dev.tfvars          # first apply runs locally (creates the OIDC roles)

# 2. GitHub → Settings → Environments → "dev" (and "prod" with required reviewers)
#    variables: DEPLOY_ROLE_ARN, TF_APPLY_ROLE_ARN, TF_STATE_BUCKET, ALERT_EMAIL
#    repo variable: TF_PLAN_ROLE_ARN        secret: SERVERLESS_ACCESS_KEY
# 3. git push origin main   → CI → Terraform → Lambda → migrations → ECS → smoke → frontend
# 4. git tag v1.0.0 && git push --tags      → same pipeline to prod (after approval)
```

Tear down dev with the **Destroy environment** workflow, or with `serverless remove` followed by `terraform destroy`.

---

## Documentation index

| # | Document | Covers |
|---|---|---|
| 01 | [Architecture](docs/01-architecture.md) | Components, request flows (sequence diagrams), network layout |
| 02 | [Development guide](docs/02-development-guide.md) | Local setup, code layout, adding a field end-to-end |
| 03 | [Deployment guide](docs/03-deployment-guide.md) | Bootstrap → first deploy → verify → teardown (**how to deploy and test**) |
| 04 | [IAM & security](docs/04-iam-and-security.md) | Every role and policy, OIDC trust, secrets, network and data security |
| 05 | [CI/CD pipeline](docs/05-cicd-pipeline.md) | Workflows, jobs, gates, environments, variables |
| 06 | [Database](docs/06-database.md) | RDS setup, Proxy, TLS, rotation, migrations, backups, best practices |
| 07 | [Monitoring & alerting](docs/07-monitoring-and-alerting.md) | Every alarm and why, dashboard, logs, Logs Insights queries |
| 08 | [Scaling strategy](docs/08-scaling-strategy.md) | Lambda / ECS / RDS scaling policies and limits |
| 09 | [Rollback strategy](docs/09-rollback-strategy.md) | Automated and manual rollback per component, DB compatibility rules |
| 10 | [Testing strategy](docs/10-testing-strategy.md) | Test pyramid, what runs where |
| 11 | [Operations runbook](docs/11-operations-runbook.md) | Day-2 operations and incident playbooks |
| 12 | [Cost](docs/12-cost-optimization.md) | Monthly estimate and the cost levers used |
| 13 | [Design decisions (ADRs)](docs/13-design-decisions.md) | Why each technology / trade-off was chosen |
| 14 | [Video walkthrough script](docs/14-video-script.md) | Script for the Loom recording |
| – | [Slides](docs/presentation/index.html) | Slide deck used in the video (open in a browser) |

---

## Tech stack & key decisions

| Layer | Choice | Why (short) |
|---|---|---|
| IaC (platform) | **Terraform** ≥ 1.10, AWS provider 6.x, S3 state with native locking | Multi-service platform; reviewable plans; drift detection |
| IaC (functions) | **Serverless Framework v4** | Required by the brief; versioned deploys + `serverless rollback` |
| Runtime | Node.js 22, TypeScript, **arm64 / Graviton** everywhere | ~20 % cheaper, faster |
| GraphQL | Apollo Server 5 on Fargate; Lambda as the public edge | Long-lived pool to RDS and no cold starts on the core; Lambda absorbs spiky public traffic |
| Subscriptions | API Gateway WebSocket + Lambda; subscriptions stored in RDS | Fully serverless and no extra datastore; DynamoDB would be the swap-in at very high fan-out |
| DB access | **RDS Proxy** + TLS, password fetched per new connection | Survives Lambda connection storms and automatic secret rotation |
| CI auth | **GitHub OIDC** | No long-lived AWS keys anywhere |

The full reasoning is in [docs/13-design-decisions.md](docs/13-design-decisions.md).

## Cost

The **dev** environment runs ≈ **USD 110–120 / month** (≈ USD 4 / day) in ap-south-1. Most of that is the NAT gateway, RDS + RDS Proxy and the ALB. Lambda, API Gateway, S3 and CloudFront are close to zero at demo traffic. Each line item and how to cut it is in [docs/12-cost-optimization.md](docs/12-cost-optimization.md).
