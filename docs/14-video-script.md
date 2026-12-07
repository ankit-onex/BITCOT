# 14 · Loom walkthrough: script & recording plan

The HR e-mail asks for: **"a Loom video explaining your implementation, architecture, deployment process, and key technical decisions."**

Target length is **12–14 minutes**. Record in 1080p with the camera bubble on (bottom-left). Use the slides in `docs/presentation/index.html` (open in a browser, press **F** for fullscreen and the arrow keys to move) and switch to the terminal or editor where marked.

---

## Before you hit record (checklist)

- [ ] `make local-down && make install && make local-up && ./scripts/seed-demo.sh` (UI on http://localhost:8088). Have a fresh terminal at the repo root with a large font (≥ 16 pt).
- [ ] Browser tabs: (1) slides, (2) `docs/diagrams/architecture.png`, (3) the GitHub repo (README rendered), (4) `localhost:5173` (start it later).
- [ ] Editor tabs: `backend/serverless.yml`, `backend/src/functions/graphqlGateway.ts`, `graphql-server/src/app.ts`, `infra/ecs.tf`, `infra/rds.tf`, `infra/github_oidc.tf`, `.github/workflows/_deploy.yml`.
- [ ] Optional: run `terraform plan` once beforehand and keep the output (`Plan: 146 to add`) in a scrollable terminal tab.
- [ ] Close Slack and e-mail notifications. Hide bookmarks.

---

## Current deployment state (read before recording)

The backend is **live on AWS** (dev). **CloudFront is pending AWS account verification** (Support case 179654876400808), so for the demo, run the React app locally against the real AWS API:

```bash
cd frontend && npm run dev     # http://localhost:5173 (uses .env.development.local -> AWS API)
```

Suggested line: *"The frontend runs locally here but talks to the real AWS backend. The CloudFront distribution is fully coded and switched off by one variable, because AWS asks new accounts to verify before they can create CloudFront resources. I've raised a support case for that."*

Consider adding a 1-minute section on the **real deployment incidents** (README → "Issues found and fixed"). The audit and Trivy gates blocking vulnerable builds, and the OIDC immutable-subject fix, are good evidence of hands-on DevOps work.

## Script

> The *italic* lines are what you say. `[SCREEN]` lines are what to show. Adapt freely, because sounding natural matters more than reading word for word.

### 0. Intro (0:00 – 0:45) · slide 1

`[SCREEN] Title slide`

*"Hi, I'm Ankit. This is my submission for the mid-level DevOps assessment: a GraphQL platform on AWS that is serverless where it helps, built to scale, and integrated with RDS, with a full GitHub Actions CI/CD pipeline. In about twelve minutes I'll cover the architecture, the implementation of each layer, how deployment and rollback work, and the main technical decisions and trade-offs. Everything is in one repository with infrastructure as code, and there's a docs folder with fourteen documents if you want the detail afterwards."*

### 1. Architecture (0:45 – 3:00) · slides 2–3

`[SCREEN] Architecture diagram, full screen. Trace each flow with the cursor.`

*"Let me follow a request. The React app is served from a **private** S3 bucket through CloudFront using Origin Access Control. The bucket is never public, CloudFront handles HTTPS, caching and security headers, and in prod WAF is attached."*

*"GraphQL queries and mutations go to an API Gateway HTTP API, which invokes the **graphqlGateway** Lambda. That Lambda validates the request, reads an internal API key from Secrets Manager, and forwards the call to the **private** Apollo GraphQL server on ECS Fargate, through an **internal** load balancer. The Fargate service has no public IP, and its security group only accepts traffic from the ALB, which in turn only accepts traffic from the Lambda security group."*

*"The Fargate server talks to RDS PostgreSQL through **RDS Proxy**. RDS sits in isolated subnets that don't even have a route to the NAT gateway."*

*"For **subscriptions** I use an API Gateway WebSocket API with three Lambdas: connect, disconnect and subscribe, which store subscriptions in RDS. When a mutation happens, the Fargate server asynchronously invokes a **publisher** Lambda, which looks up the subscribers and pushes the event to each connection. There's also a **migrate** Lambda that CI invokes to run schema migrations from inside the VPC."*

*"Across all of this: CloudWatch alarms, logs and a dashboard; Secrets Manager for credentials; and GitHub Actions deploying everything using OIDC, so there are no stored AWS keys."*

### 2. Why this shape (3:00 – 4:00) · slide 4

*"The brief asked for Lambda functions handling GraphQL **and** a private GraphQL server on Fargate. I made Lambda the public edge and Fargate the private core. The edge scales instantly and the managed services give me throttling and CORS for free. The core keeps a warm connection pool to the database with no cold starts, and it's never exposed to the internet. The trade-off is one extra network hop, around 5 to 15 milliseconds, which I think is worth the security boundary. The alternatives I considered, like AppSync or Apollo inside Lambda, are written up in the ADR document."*

### 3. Implementation walkthrough (4:00 – 6:30) · slide 5 → editor

`[SCREEN] Repo tree (README section "What is in this repository").`

*"Four main folders: frontend, backend for the Lambdas, graphql-server for Fargate, and infra for Terraform."*

`[SCREEN] backend/serverless.yml`

*"The Lambdas are deployed with **Serverless Framework v4**, TypeScript bundled by its built-in esbuild, on arm64 Graviton. I don't hard-code any infrastructure IDs. VPC subnets, security groups, the RDS proxy endpoint and secret **ARNs** all come from SSM parameters that Terraform publishes. That's the contract between the two tools. The IAM statements are scoped to specific secret ARNs and this API's connections only."*

`[SCREEN] graphqlGateway.ts (scroll)`

*"The gateway enforces a 100 KB limit, rejects subscriptions over HTTP, adds the internal key and maps upstream failures to a clean 502 instead of leaking errors."*

`[SCREEN] graphql-server/src/app.ts, then db.ts`

*"The Fargate server is Apollo Server 5 on Express 5. It has a `/health` endpoint for the ALB, timing-safe key checking, and introspection is off in production. One detail I'm proud of: RDS **rotates** the DB password automatically, so instead of reading it once at startup, the `pg` driver calls a function that fetches it from Secrets Manager for each new connection. Rotation never breaks running containers."*

`[SCREEN] infra/ (file list), then ecs.tf and rds.tf briefly`

*"Terraform is split by concern: network, security groups, RDS, ECS, frontend, IAM, monitoring. The ECS service has the deployment circuit breaker with rollback, and also a **deployment alarm**: if the 5xx alarm fires during a deploy, ECS rolls back by itself. RDS uses managed passwords, forced TLS, encryption, backups, storage autoscaling, and in prod Multi-AZ plus a read replica."*

### 4. Local demo & tests (6:30 – 8:00) · terminal

`[SCREEN] Terminal`

```bash
make test        # 34 unit tests
make itest       # compose: postgres → migrations → production image → e2e
```

*"Unit tests cover the resolvers, the HTTP layer, every Lambda handler, the migrations and the UI. Thirty-four tests in about two seconds. The integration test brings up real Postgres, runs the **same** migration code the Lambda runs, builds the **production** Docker image, and runs create, update, filter and delete against it. Without the internal key you get a 401."*

`[SCREEN] ./scripts/seed-demo.sh → browser http://localhost:8088`

*"And here's the React app, also in Docker, behind nginx that plays the role of CloudFront and the gateway Lambda. It's a Kanban board on top of the GraphQL API: one `Board` query fetches the tasks **and** server-side stats in a single round trip. I can drag a card to another column (that's the `updateTaskStatus` mutation, applied optimistically and reverted if the API fails), create a task with a priority and due date, edit it, search and filter. The status bar at the bottom is live operational data: API and database health from the `health` query, the deployed version, which in AWS is the git SHA, and the request latency."*

*"Priority and due date were added with migration 003. It's purely additive, with defaults for existing rows, so the previous release keeps working. That's the expand/contract rule that makes rollbacks safe."*

`[SCREEN] (optional) terraform plan output: "Plan: 146 to add"`

*"I validated the Terraform with `validate` and a full `plan` against an AWS account: 146 resources for dev and 157 for prod, with no errors."*

### 5. CI/CD & deployment process (8:00 – 10:00) · slide 6 → `_deploy.yml`

`[SCREEN] Slide with the pipeline, then scroll _deploy.yml`

*"Every pull request runs CI: type checks, unit tests, the docker-compose integration test, npm audit, a **Trivy** scan of the image, terraform fmt and validate, Checkov, and a Terraform plan posted to the PR using a **read-only** role."*

*"Merging to main deploys to dev. Tagging a version deploys to prod, and prod is a GitHub Environment with required reviewers. The AWS role trust policy only accepts tokens from that environment, so nobody gets prod credentials without an approval."*

*"The release order: Terraform applies infra changes first. Then the Lambdas deploy with Serverless. Then the migrate Lambda runs. Then the arm64 image is built and pushed with an immutable git-SHA tag and rolled out to ECS. A smoke test goes through the **public** path, so it proves the whole chain: API Gateway, Lambda, ALB, Fargate, the proxy and RDS. Finally the frontend is built with the real API URLs. Hashed assets get a one-year cache, index.html gets no-cache, and I only invalidate index.html, which keeps it cheap."*

### 6. Rollback (10:00 – 11:00) · slide 7

*"Rollback is layered. CloudFormation rolls back a failed Lambda stack update. The ECS circuit breaker rolls back tasks that never become healthy, and the deployment alarm rolls back tasks that are healthy but throwing 5xx. On top of that, before deploying, the pipeline records the current Serverless deployment timestamp, the current task definition and the current frontend release. If anything fails, including the smoke tests, it runs `serverless rollback` to that timestamp, points ECS back at the old task definition and re-syncs the previous frontend from the release archive. There's also a manual rollback workflow."*

*"Database migrations are **never** rolled back. They must be backward compatible (expand, then contract), so the old code always works with the new schema. A unit test even blocks DROP statements."*

### 7. Monitoring, security, scaling (11:00 – 12:30) · slides 8–10

*"Monitoring: around thirty CloudWatch alarms to an SNS e-mail topic. They cover Lambda errors, throttles, p95 latency and invocation spikes; ECS CPU, memory and running tasks; ALB 5xx, latency and unhealthy targets; and RDS CPU, connections, storage, memory and latency. There's also a dashboard and structured JSON logs with a metric filter on errors."*

*"Security: no static AWS keys, three scoped CI roles, secrets only referenced by ARN, private subnets, security groups chained to each other, TLS everywhere, a non-root read-only container and image scanning. I also listed the gaps honestly in the security doc, like adding Cognito auth and a separate least-privilege DB user."*

*"Scaling: ECS target tracking on CPU and requests per task with Fargate Spot; Lambda reserved concurrency plus autoscaled provisioned concurrency in prod; API throttling; and RDS Proxy, storage autoscaling and read replicas. Standard RDS can't auto-scale replicas, only Aurora can, so I documented that upgrade path with the exact Terraform."*

### 8. Close (12:30 – 13:15) · slide 11

*"To sum up: a private-by-default GraphQL platform, fully in code, tested at every level, deployed by a pipeline that rolls itself back. With more time I'd add Cognito authentication, canary deployments with CodeDeploy, and a DynamoDB connection store for very large fan-out. The README maps every requirement in the brief to where it's implemented. Thanks for watching!"*

---

## Likely follow-up questions (prepare answers)

| Question | Short answer |
|---|---|
| Why not AppSync? | The brief requires a private GraphQL server on Fargate. AppSync would turn that into an HTTP data source and add a third API layer. Good alternative for a greenfield app (ADR-003) |
| How do Lambdas reach RDS without exhausting connections? | RDS Proxy + `max: 2` pool per execution environment + reserved concurrency |
| What happens when the DB password rotates? | Nothing breaks. The password is fetched per new connection (5-min cache), and the cache is cleared on auth errors |
| How would you do zero-downtime schema changes? | Expand/contract migrations, `CREATE INDEX CONCURRENTLY`, never destructive in the same release |
| How do you stop someone deploying to prod from a fork or PR? | OIDC `sub` condition = `repo:<owner>/<repo>:environment:prod` + required reviewers |
| Cost of dev? | ≈ USD 4/day, mainly NAT, RDS + Proxy and the ALB. Destroy workflow when idle (doc 12) |
| How would you add auth? | Cognito user pool + HTTP API JWT authorizer + WebSocket Lambda authorizer; pass `sub` into resolver context |
| How do you debug a slow request? | X-Ray trace on the gateway → ALB TargetResponseTime → Logs Insights `latencyMs` → RDS slow-query log |
