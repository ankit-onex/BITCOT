# 10 · Testing strategy

```
                 ▲  post-deploy smoke (real AWS path)          every deploy
                ▲▲▲  integration (docker-compose + Postgres)   every PR
             ▲▲▲▲▲▲▲  unit tests (vitest, mocks)               every PR, < 2 s
        ▲▲▲▲▲▲▲▲▲▲▲▲▲  static: tsc strict, terraform validate/fmt, Checkov, Trivy, npm audit
```

## 1. What is tested where

| Level | Scope | Tool | Count | Runs |
|---|---|---|---|---|
| Static | Type safety for all TS | `tsc --noEmit` (strict) | 3 packages | CI |
| Static | IaC syntax and formatting | `terraform fmt -check`, `validate` | all `.tf` | CI |
| Static | IaC misconfigurations | Checkov | all `.tf` | CI (report) |
| Static | Dependencies | `npm audit --omit=dev --audit-level=high` | 3 packages | CI |
| Static | Container CVEs | Trivy (HIGH/CRITICAL, fixable) | image | CI |
| Unit | Resolvers: validation (title, priority, due date, today), publish-on-mutation, partial updateTask, taskStats, health degraded | vitest | 13 | CI |
| Unit | HTTP layer: `/health` unauthenticated, 401 without key, 200 with key | vitest + real Express/Apollo on a random port | 3 | CI |
| Unit | Gateway Lambda: bad JSON, missing query, subscription rejected, 413, forwarding + key header, 502 | vitest (fetch stubbed) | 6 | CI |
| Unit | WebSocket Lambdas + publisher: connect, subscribe, topic allow-list, fan-out + pruning of gone connections | vitest (pg + API GW client mocked) | 4 | CI |
| Unit | Migrations: unique ordered ids, idempotent, no destructive SQL | vitest | 3 | CI |
| Unit | React: board columns + stats + health, create dialog sends priority/due date, search filter, optimistic move, error banner | vitest + Testing Library + jsdom | 5 | CI |
| Integration | Real Postgres 16 + migrations + production Docker image: health, create, updateTask, taskStats, status change, filter, delete, validation, plus 401 without key | `scripts/integration-test.sh` | 8 + 1 | CI |
| Smoke (deployed) | Public API → Lambda → ALB → Fargate → Proxy → RDS (full CRUD in dev, read-only in prod) | same script, `SMOKE_ONLY=1` in prod | 2–6 | every deploy |
| Smoke (deployed) | CloudFront serves the SPA shell | curl | 1 | every deploy |
| Plan | The infra change is what was intended | `terraform plan` in the PR summary | — | every PR |

Total unit tests: **34** (graphql-server 16, backend 13, frontend 5).

## 2. Run locally

```bash
make test       # all unit tests
make lint       # typecheck + bundle check + terraform fmt
make itest      # compose stack + integration tests
make tf-validate
```

## 3. Results at the time of writing

```
graphql-server  Test Files 2 passed · Tests 16 passed
backend         Test Files 3 passed · Tests 13 passed
frontend        Test Files 1 passed · Tests  5 passed
integration     8/8 passed, unauthenticated request → 401, re-running migrations applies nothing (idempotent)
terraform       validate: Success · plan (dev): 146 to add · plan (prod): 157 to add, 0 errors
```

## 4. Principles

* **Tests gate deployment.** `deploy.yml` calls `ci.yml` first, and nothing deploys on red.
* **The same artifact is promoted.** The image tested by Trivy in CI is built from the same commit as the one pushed (tagged with the SHA). dev and prod run the same SHA.
* **Smoke tests use the user's path.** They pass only if every integration (IAM, SGs, secrets, proxy, TLS) is correct, so they double as an infrastructure test.
* **Post-deploy failures roll back.** A failed smoke test is treated like a failed deploy ([09](09-rollback-strategy.md)).

## 5. Next additions

* Contract test: snapshot the GraphQL SDL and fail on breaking changes (`graphql-inspector diff`).
* WebSocket e2e in the smoke stage (`wscat` subscribe → mutation → expect `next`).
* Load test (k6) in a nightly workflow against dev, with p95 budget assertions.
* `terraform test` or Terratest for modules once the infra is split into modules.
