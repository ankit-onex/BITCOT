# 04 · IAM policies & security configuration

## 1. Principles applied

1. **No long-lived credentials.** CI uses GitHub OIDC. Workloads use IAM roles. Database passwords are generated and rotated by AWS.
2. **Least privilege per component.** Each role is scoped to named resources (ARNs). `*` is used only where the AWS API offers no resource-level permissions, and that is noted where it happens.
3. **Defence in depth.** Network isolation (subnet tiers and SG-to-SG rules), then an application-level shared key, then IAM, then encryption.
4. **Secrets are referenced, never copied.** Env vars, SSM parameters and task definitions contain **ARNs only**.

## 2. Role inventory

| Role (dev names) | Trusted by | Permissions (summary) | File |
|---|---|---|---|
| `gqlapp-dev-ecs-execution` | `ecs-tasks.amazonaws.com` (SourceArn = this account's ECS) | `AmazonECSTaskExecutionRolePolicy` (ECR pull, logs) + `secretsmanager:GetSecretValue` on **the two** app secrets | `infra/ecs.tf` |
| `gqlapp-dev-ecs-task` | `ecs-tasks.amazonaws.com` | `lambda:InvokeFunction` on **only** the `publisher` function; `secretsmanager:GetSecretValue` on the DB secret (rotation-safe password reads) | `infra/ecs.tf` |
| `gqlapp-backend-dev-ap-south-1-lambdaRole` | `lambda.amazonaws.com` (created by Serverless) | VPC ENI management (managed policy), logs, X-Ray; `secretsmanager:GetSecretValue` on DB + API-key secrets; `execute-api:ManageConnections` on **this** WebSocket API/stage; `sqs:SendMessage` on the DLQ | `backend/serverless.yml` |
| `gqlapp-dev-rds-proxy` | `rds.amazonaws.com` | Read the RDS master secret; `kms:Decrypt` only *via* Secrets Manager | `infra/rds.tf` |
| `gqlapp-dev-rds-enhanced-monitoring` | `monitoring.rds.amazonaws.com` | AWS managed `AmazonRDSEnhancedMonitoringRole` | `infra/rds.tf` |
| `gqlapp-dev-vpc-flow-logs` | `vpc-flow-logs.amazonaws.com` | Write to one log group | `infra/network.tf` |
| `gqlapp-dev-github-deploy` | GitHub OIDC, `sub = repo:<owner>/<repo>:environment:dev` | See §3 | `infra/github_oidc.tf` |
| `gqlapp-dev-github-tf-plan` | GitHub OIDC, PRs + `environment:dev` | `ReadOnlyAccess` + state lock-file writes | `infra/github_oidc.tf` |
| `gqlapp-dev-github-tf-apply` | GitHub OIDC, `environment:dev` only | `AdministratorAccess` **bounded** by a permissions boundary (see §3.3) | `infra/github_oidc.tf` |

## 3. CI/CD access (GitHub Actions)

### 3.1 OIDC trust policy (deploy role)

```json
{
  "Effect": "Allow",
  "Principal": { "Federated": "arn:aws:iam::<acct>:oidc-provider/token.actions.githubusercontent.com" },
  "Action": "sts:AssumeRoleWithWebIdentity",
  "Condition": {
    "StringEquals": { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
    "StringLike":   { "token.actions.githubusercontent.com:sub": "repo:<owner>/<repo>:environment:dev" }
  }
}
```

* A fork, another repository, or a workflow that is not running in the `dev` GitHub Environment **cannot** assume the role.
* For prod, the `sub` is `environment:prod`. That environment has required reviewers, so **a human approval is needed before any credentials are issued**.

### 3.2 Deploy role (least privilege)

| Statement | Actions | Resource scope |
|---|---|---|
| ECR push | layer upload, `PutImage`, `BatchGetImage`, describe | the one repository |
| ECS deploy | `RegisterTaskDefinition`, `DescribeTaskDefinition` | `*` (the API has no resource-level support) |
| ECS service | `UpdateService`, `DescribeServices` | the one service |
| PassRole | `iam:PassRole` | only the two ECS roles, and only to `ecs-tasks.amazonaws.com` |
| S3 | list/get/put/delete | frontend, artifacts and deployment buckets |
| CloudFront | `CreateInvalidation` | the one distribution |
| Serverless | CloudFormation `*` | stack `gqlapp-backend-dev/*` |
| | Lambda `*` | functions `gqlapp-backend-dev-*` |
| | IAM role CRUD | roles `gqlapp-backend-dev-*` |
| | SQS `*` | queues `gqlapp-backend-dev-*` |
| | API Gateway, Logs, App Auto Scaling, alarms, `ec2:Describe*` | `*` (API Gateway and Logs need it for create calls) |
| SSM | `GetParameter(s)` | `/gqlapp/dev/*` |

### 3.3 Terraform apply role and its permissions boundary

Provisioning VPCs, IAM, RDS and CloudFront genuinely needs broad rights. Instead of pretending otherwise, the role is contained:

* It is assumable **only** from the protected GitHub Environment (approval required in prod).
* Its **permissions boundary** denies:
  * editing or removing the boundary policy itself (prevents privilege escalation)
  * deleting the state bucket or changing its policy or versioning
  * Organizations, account and billing actions

A **read-only** plan role is used for pull requests. Code from an unmerged PR can never change infrastructure.

### 3.4 Secrets in GitHub

| Item | Type | Why |
|---|---|---|
| `SERVERLESS_ACCESS_KEY` | Secret | Serverless v4 CLI licence key. It is not an AWS credential |
| Role ARNs, state bucket, alert e-mail | Variables | Not sensitive (ARNs are identifiers, not credentials) |

Application secrets **never pass through GitHub**. The pipeline deploys ARNs, and workloads fetch values at runtime.

## 4. Secrets management

| Secret | Created by | Stored in | Consumed by | Rotation |
|---|---|---|---|---|
| RDS master credentials | RDS (`manage_master_user_password = true`) | Secrets Manager `rds!db-…` | RDS Proxy (auth); Lambda and Fargate (`password` callback per new connection, 5-min cache) | **Automatic, every 7 days** (RDS-managed) |
| Internal API key (Lambda → Fargate) | Terraform `random_password` (48 chars) | Secrets Manager `gqlapp-dev/internal-api-key` | Gateway λ (runtime fetch, 5-min cache); ECS (injected at task start) | `terraform apply -replace=random_password.internal_api_key` then redeploy ECS (both sides re-read within 5 min) |

Why the password is read per connection and not once at start: RDS rotates the master secret automatically. If a container read it once at boot, the first rotation would break every new connection. The `pg` driver accepts an async `password()` function, which is called for each new physical connection. The cache is cleared on pool errors.

> The secret value never appears in Terraform state. With `manage_master_user_password`, Terraform only sees the ARN. The internal API key does live in state, which is why the state bucket is encrypted, versioned, TLS-only and access-restricted.

## 5. Network security

| Control | Implementation |
|---|---|
| No public compute or data | Fargate: `assign_public_ip = false`. ALB: `internal = true`. RDS: `publicly_accessible = false` in subnets **without any internet route** |
| Least-path SG rules | `lambda → alb:80`, `alb → ecs:4000`, `lambda/ecs → proxy:5432`, `proxy → rds:5432` (SG references, no CIDRs) |
| Application-layer check | Fargate rejects any `/graphql` request without the internal key (timing-safe compare) → 401 |
| Edge protection | API Gateway throttling (100 rps / 200 burst). WAF on CloudFront (prod): AWS Common Rule Set + 2,000 req/5 min per IP. Request size limit 100 KB |
| Egress | Single NAT (dev) or per-AZ NAT (prod). Optional interface endpoints (`enable_interface_endpoints`) keep AWS API traffic private |
| Audit | VPC Flow Logs (REJECT), CloudTrail (account default), ALB drop-invalid-headers |

## 6. Data protection

| Data | At rest | In transit |
|---|---|---|
| RDS | `storage_encrypted = true` (KMS) | `rds.force_ssl = 1`, Proxy `require_tls`, clients verify certs (`rejectUnauthorized: true`) |
| S3 buckets | SSE-S3, versioning, public access blocked, `BucketOwnerEnforced` | bucket policies deny non-TLS |
| Secrets Manager | KMS | TLS |
| ECR | AES-256 | TLS |
| SNS | `alias/aws/sns` | TLS |
| Browser ↔ CloudFront | | HTTPS only (redirect), HSTS preload, TLS 1.2+ with a custom cert |

## 7. Application & container hardening

* Apollo introspection and stack traces are **disabled in production**.
* Input validation: UUID format checks, length limits, enum checks, and parameterised SQL everywhere.
* The container runs as non-root `node` with a read-only root filesystem, a multi-stage build without dev dependencies, and a `HEALTHCHECK`.
* ECR uses immutable tags and scan-on-push. CI runs **Trivy** (fails on fixable HIGH/CRITICAL), **npm audit** and **Checkov**.
* Security headers on the SPA: HSTS, CSP, X-Frame-Options DENY, nosniff, and a referrer policy.

## 8. Known gaps and the hardening backlog (honest list)

| Gap | Recommended fix |
|---|---|
| The apps use the RDS **master** user | Add a migration-time `app_rw` role with DML-only grants and a separate rotated secret; keep master for migrations only |
| Plain HTTP between Lambda and the internal ALB (inside the VPC) | HTTPS listener with an ACM Private CA cert, or Service Connect with TLS |
| Public API has no end-user authentication (demo app) | Cognito user pool + HTTP API JWT authorizer; pass the `sub` to resolvers for row-level ownership |
| WebSocket `$connect` is unauthenticated | Lambda authorizer validating the same JWT |
| Single shared Lambda role (Serverless default) | Per-function roles (`serverless-iam-roles-per-function` or Serverless v4 function-level `iam`) |
| GitHub Actions referenced by tag | Pin actions by commit SHA and enable Dependabot for `github-actions` |
| CloudTrail / GuardDuty / Security Hub | Enable at the organisation level (outside this repo's scope) |
