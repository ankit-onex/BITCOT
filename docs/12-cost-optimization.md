# 12 · Cost estimate & optimisation

> These are approximate on-demand list prices for **ap-south-1** at low (demo) traffic. Confirm with the AWS Pricing Calculator before committing to a budget.

## 1. Dev environment (≈ USD 110–120 / month, ≈ USD 4 / day)

| Item | Sizing | ≈ USD / month | Note |
|---|---|---|---|
| NAT Gateway | 1 × (hourly + light data) | 35–45 | biggest fixed cost |
| RDS PostgreSQL | db.t4g.micro, 20 GB gp3, single-AZ | 15–20 | |
| RDS Proxy | billed per vCPU of the DB (2 vCPU minimum) | ~22 | can be turned off in dev (`enable_rds_proxy = false`) |
| Application Load Balancer (internal) | 1 ALB + minimal LCU | 18–20 | |
| ECS Fargate | 1 task × 0.25 vCPU / 0.5 GB ARM64, Spot-heavy | 5–8 | |
| CloudWatch | ~30 alarms, logs, dashboard, Container Insights | 5–8 | the first 10 alarms and 3 dashboards are free |
| Secrets Manager | 2 secrets | ~1 | |
| Lambda, API Gateway, S3, CloudFront, ECR, SQS, SNS | demo traffic | ~1–3 | mostly free tier |

## 2. Cost levers already applied

| Lever | Saving |
|---|---|
| **Graviton (arm64)** for Lambda, Fargate and RDS | ~20 % on compute vs x86 |
| **Fargate Spot** for tasks beyond the first | up to 70 % on those tasks |
| **Single NAT** in dev (per-AZ only in prod) | ~USD 35–45 / month per avoided NAT |
| **S3 gateway endpoint** (free) | ECR layer pulls and S3 traffic skip NAT data processing charges |
| **S3 + CloudFront** for the SPA instead of containers | near-zero hosting cost, global edge caching |
| **Immutable cache headers + single-path invalidation** | the first 1,000 invalidation paths per month are free; only `/index.html` is invalidated per deploy |
| **CloudFront `PriceClass_200`** | excludes the most expensive edge regions while keeping India |
| **HTTP API** (not REST API) | ~70 % cheaper per request |
| **Log retention** 14 / 30 days, Flow Logs REJECT-only | bounded CloudWatch Logs storage |
| **ECR lifecycle** (keep 30, expire untagged after 7 d) | bounded registry storage |
| **Storage autoscaling** instead of over-provisioning | pay for the GB actually used |
| **No provisioned concurrency in dev**; autoscaled provisioned concurrency in prod | warm capacity only when it is used |
| **Destroy workflow** for dev | zero cost when not in use |

## 3. Further options if budget matters more than isolation

| Option | Saves | Trade-off |
|---|---|---|
| Turn off RDS Proxy in dev | ~USD 22 | Lambda connection storms possible under load |
| Interface endpoints instead of NAT (if all egress is AWS APIs) | NAT hourly cost | ~USD 7 / endpoint / AZ; becomes cheaper only above ~5 endpoints × 2 AZ → not in dev |
| Aurora Serverless v2 (min 0 ACU with auto-pause) | DB cost while idle | cold resume latency |
| Compute Savings Plan (1 yr) for prod Fargate + Lambda | ~20–50 % | commitment |
| Reserved Instance for the prod RDS | ~30–40 % | commitment |
| Schedule dev ECS to 0 tasks at night (EventBridge Scheduler) | ~50 % of Fargate | dev unavailable at night |

## 4. Cost visibility

* All resources carry the default tags `Project`, `Environment`, `ManagedBy` and `Repository`. Activate them as **cost allocation tags** to see the spend per environment.
* Recommended: an AWS Budget on the `Project=gqlapp` tag with 80 % / 100 % alerts to the same SNS topic.
