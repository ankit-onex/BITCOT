# 03 · Deployment & testing guide

This guide takes an empty AWS account to a running environment. After the one-time bootstrap (steps 1–4), every later change is deployed by GitHub Actions.

```
 ┌─ one time, from a laptop with admin credentials ─┐   ┌──────── every change, from GitHub Actions ────────┐
 │ 1 state bucket → 2 tfvars → 3 terraform apply →   │ → │ push/PR → CI → TF apply → λ → migrate → ECS →    │
 │ 4 GitHub environments & variables                 │   │ smoke → frontend → smoke  (auto-rollback on fail) │
 └───────────────────────────────────────────────────┘   └───────────────────────────────────────────────────┘
```

## 0. Prerequisites

* An AWS account and an admin profile on your machine (`aws sts get-caller-identity` works).
* A GitHub repository containing this code (`<owner>/<repo>`).
* A free Serverless Framework account. Create an access key under **Org settings → Access keys**. Serverless v4 requires the key for CLI use.
* Terraform ≥ 1.10, Node 22, Docker.

## 1. Bootstrap the Terraform state bucket (once per account)

```bash
cd infra/bootstrap
terraform init
terraform apply                 # creates gqlapp-tfstate-<account-id> (versioned, encrypted, TLS-only)
```

Put the bucket name into `infra/envs/dev.s3.tfbackend` and `infra/envs/prod.s3.tfbackend`. State locking uses S3 native lock files (`use_lockfile = true`), so no DynamoDB table is needed.

## 2. Configure the environment

Edit `infra/envs/dev.tfvars`:

```hcl
github_repo = "<owner>/<repo>"        # used in the OIDC trust policy
alert_email = "you@company.com"       # receives CloudWatch alarm e-mails
# optional custom domain (ACM cert in us-east-1 is created + DNS-validated automatically)
# domain_name     = "app.example.com"
# route53_zone_id = "Z123..."
```

## 3. First `terraform apply` (local)

The first apply has to run locally because it creates the IAM roles that GitHub Actions will later assume.

```bash
cd infra
terraform init -backend-config=envs/dev.s3.tfbackend
terraform plan  -var-file=envs/dev.tfvars -out tfplan     # review: ~146 resources
terraform apply tfplan                                    # ~15 min (RDS, NAT, CloudFront)
terraform output
```

**Confirm the SNS e-mail subscription** in your inbox, otherwise alarms are not delivered.

Keep these outputs for the next step: `github_deploy_role_arn`, `github_tf_apply_role_arn`, `github_tf_plan_role_arn`.

> The ECS service starts with a placeholder image (`:bootstrap`) that doesn't exist yet, so tasks fail until the first pipeline run pushes a real image. This is expected. The `ecs-no-running-tasks` alarm fires once and then clears.

## 4. Configure GitHub

**Settings → Environments**

| Environment | Protection | Variables |
|---|---|---|
| `dev` | none (auto-deploy on `main`) | `DEPLOY_ROLE_ARN`, `TF_APPLY_ROLE_ARN`, `TF_STATE_BUCKET`, `ALERT_EMAIL` |
| `prod` | **Required reviewers**, deployment branches/tags limited to `v*` | same names, prod values |

**Settings → Secrets and variables → Actions**

| Kind | Name | Value |
|---|---|---|
| Secret (repo) | `SERVERLESS_ACCESS_KEY` | Serverless Framework access key |
| Variable (repo) | `TF_PLAN_ROLE_ARN` | `github_tf_plan_role_arn` (used by PR plans) |
| Variable (repo) | `TF_STATE_BUCKET`, `ALERT_EMAIL` | same as above (used by PR plans) |

No AWS access keys are stored anywhere. Every workflow exchanges its GitHub OIDC token for 1-hour STS credentials.

## 5. Deploy

```bash
git push origin main            # → CI → deploy to dev
```

Watch **Actions → Deploy**. The `release` job prints a summary with the frontend URL, API URL and WebSocket URL, plus the rollback targets it recorded.

Production:

```bash
git tag v1.0.0 && git push origin v1.0.0     # → CI → waits for approval → deploy to prod
```

For prod, run step 3 once with `envs/prod.tfvars` and `envs/prod.s3.tfbackend`. If dev and prod share an account, `create_github_oidc_provider = false` is already set for prod.

## 6. Verify and test the deployed system

| Check | How | Expected |
|---|---|---|
| Frontend over HTTPS | open the `frontend_url` output | Task UI, header shows `API health: ok (v<sha>)` |
| HTTP → HTTPS redirect | `curl -sI http://<dist>.cloudfront.net` | `301` → https |
| Security headers | `curl -sI https://<dist>.cloudfront.net` | `strict-transport-security`, `x-frame-options: DENY`, `content-security-policy` |
| S3 not public | `curl -sI https://<bucket>.s3.ap-south-1.amazonaws.com/index.html` | `403` |
| GraphQL end-to-end | `./scripts/integration-test.sh <HttpApiUrl>` | 6 ✔ (create/update/list/delete/validation/health) |
| Subscriptions | open the UI in two tabs and add a task in one | the other tab shows `live update: CREATED: …` |
| Fargate is private | `aws elbv2 describe-load-balancers --names gqlapp-dev-gql --query 'LoadBalancers[0].Scheme'` | `"internal"` |
| RDS is private | `aws rds describe-db-instances --db-instance-identifier gqlapp-dev --query 'DBInstances[0].PubliclyAccessible'` | `false` |
| Secrets not in task def | `aws ecs describe-task-definition --task-definition gqlapp-dev-graphql-server --query 'taskDefinition.containerDefinitions[0].secrets'` | only ARNs |
| Alarms wired | CloudWatch → Alarms, filter `gqlapp-dev` | ~30 alarms, `OK` / `INSUFFICIENT_DATA` |
| Dashboard | CloudWatch → Dashboards → `gqlapp-dev` | 5 widgets populated |
| Auto scaling | `hey -z 3m -c 50 -m POST -T application/json -d '{"query":"{ tasks { id } }"}' <HttpApiUrl>/graphql` | ECS desired count rises (target tracking), then scales in after ~5 min |
| Rollback | push a commit whose `/health` returns 500 | ECS circuit breaker rolls back; the pipeline restores previous versions and the summary lists them |

## 7. Day-to-day changes

| Change | What to do | What runs |
|---|---|---|
| App code (any package) | PR → merge | CI → Terraform (no-op) → release |
| Infrastructure | edit `infra/*.tf` → PR (plan in PR summary) → merge | CI → Terraform apply → release |
| Hotfix rollback | Actions → **Rollback** → choose env/component | see [09](09-rollback-strategy.md) |

## 8. Tear down

```bash
# via GitHub: Actions → "Destroy environment" → environment=dev, confirm=dev
# or locally:
cd backend && npx serverless remove --stage dev
cd ../infra && terraform destroy -var-file=envs/dev.tfvars
```

The Serverless stack must be removed **first**: its Lambda ENIs sit in Terraform's subnets and security groups. The prod database has `deletion_protection = true` and takes a final snapshot.

## 9. Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `serverless deploy` fails: `Cannot resolve variable ${ssm:/gqlapp/dev/...}` | Terraform has not been applied for that env/region, or the deploy role lacks `ssm:GetParameter` |
| Gateway returns `502 GraphQL service unavailable` | No healthy Fargate task. Check `/ecs/gqlapp-dev/graphql-server` logs and ALB target health |
| Fargate tasks fail with `ResourceInitializationError: unable to pull secrets` | Execution role or NAT/endpoint issue: tasks cannot reach Secrets Manager |
| `password authentication failed` after a rotation | Fixed by design: the password is fetched per connection. If it persists, restart tasks (`aws ecs update-service --force-new-deployment`) |
| `no pg_hba.conf entry ... SSL off` | A client connected without TLS. `DB_SSL` must be `true` (default in AWS) |
| Migration step fails | Read `out.json` in the job log. The migration ran in a transaction, so nothing is half-applied |
| CloudFront `AccessDenied: Your account must be verified before you can add new CloudFront resources` | New AWS accounts need verification. Open a Support case (Account and billing → Account → Other Account Issues). Meanwhile set `enable_cloudfront = false`: everything else deploys and the pipeline skips the frontend steps. Set it back to `true` once AWS verifies the account |
| `Could not assume role with OIDC: Not authorized to perform sts:AssumeRoleWithWebIdentity` | The repo issues immutable OIDC subjects. Check with `gh api repos/<owner>/<repo>/actions/oidc/customization/sub` and set `github_oidc_sub_prefix` to the shown `sub_claim_prefix` |
| Trivy fails on CVEs under `/usr/local/lib/node_modules/npm` | They come from npm bundled in the Node base image. The runtime stage deletes npm/yarn/corepack, so make sure that step was not removed |
| `npm audit` fails on a transitive dependency pinned by a framework | Use an npm `overrides` entry for the patched version, with a comment explaining it, and remove it once the framework widens its range |
| `ECS ... no-running-tasks` alarm right after the first `terraform apply` | Expected: the service exists before CI has pushed the first image. It clears after the first release |
