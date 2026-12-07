# 13 · Key technical decisions (ADRs)

Each record has the same shape: the context, the decision, the alternatives considered and the consequences.

---

### ADR-001: Terraform for the platform, Serverless Framework for functions

* **Context.** The brief asks for SAM or Serverless for the Lambdas, and the platform also needs a VPC, RDS, ECS, CloudFront and IAM.
* **Decision.** Terraform owns long-lived, shared infrastructure. Serverless Framework v4 owns the Lambda functions and API Gateway. The two are connected only through **SSM parameters** (`/gqlapp/<env>/*`).
* **Alternatives.** All-SAM/CloudFormation (verbose for VPC, RDS and CloudFront, weaker plan/diff UX). All-Terraform (loses Serverless' function packaging and `serverless rollback`, which the brief asks for).
* **Consequences.** The right tool for each layer and a clean ownership boundary. The cost is two tools and a defined deploy order (Terraform first). Serverless v4 needs a free access key.

### ADR-002: React on S3 + CloudFront with OAC

* **Decision.** A private bucket, CloudFront with Origin Access Control, the managed CachingOptimized policy, immutable hashed assets and a `no-cache` index.html.
* **Alternatives.** Amplify Hosting (simpler but less control over headers and WAF, and a different pricing model). A container behind an ALB (always-on cost). A public S3 website (no HTTPS, public bucket).
* **Consequences.** About USD 1/month, global HTTPS, and the bucket is never public. SPA routing needs the 403/404 → index.html mapping.

### ADR-003: Lambda as the public edge, Apollo on private Fargate as the core

* **Context.** The brief requires Lambda functions handling GraphQL operations **and** a *private* GraphQL server on Fargate.
* **Decision.** `graphqlGateway` Lambda (behind API Gateway) validates and forwards to the private Fargate server over an internal ALB, with a shared key from Secrets Manager. Subscriptions are handled by Lambdas on the WebSocket API. Fargate invokes a `publisher` Lambda to fan out events.
* **Alternatives.**
  * AppSync with Lambda resolvers: fully managed subscriptions, but the "private GraphQL server on Fargate" requirement would become an awkward HTTP data source.
  * Apollo Server inside Lambda only: no Fargate component, and pool/cold-start issues with RDS.
  * Public ALB → Fargate: the server would no longer be private.
* **Consequences.** The core is never internet-facing. Edge concerns (throttling, validation, CORS) live in managed services. The cost is one extra hop (~5–15 ms).

### ADR-004: Subscriptions via API Gateway WebSocket, with the registry in RDS

* **Decision.** `ws_connections(connection_id, topic)` in PostgreSQL. A GraphQL-shaped `next` payload.
* **Alternatives.** DynamoDB for connections (the AWS reference pattern, better at very high fan-out). AppSync subscriptions. Apollo `graphql-ws` on Fargate behind a public NLB (not private, and stateful scaling).
* **Consequences.** No extra datastore to secure or monitor, and it exercises the Lambda ⇄ RDS integration the brief asks for. At thousands of concurrent subscribers, moving the registry to DynamoDB is a one-file change in the WS handlers.

### ADR-005: RDS PostgreSQL + RDS Proxy, credentials managed by RDS

* **Decision.** PostgreSQL 16 on Graviton, isolated subnets, `force_ssl`, RDS-managed master secret with automatic rotation, RDS Proxy in front, and the password fetched per new connection.
* **Alternatives.** Aurora Serverless v2 (better elasticity, higher minimum cost, more complexity for a demo). Terraform-generated passwords (end up in state, with no automatic rotation).
* **Consequences.** No password in code, state or CI. Lambda bursts don't exhaust connections. The proxy adds about USD 22/month (and can be switched off in dev).

### ADR-006: Migrations run by a Lambda inside the VPC

* **Decision.** A `migrate` Lambda (reserved concurrency 1, advisory lock, transactional, idempotent) invoked by CI.
* **Alternatives.** A self-hosted runner in the VPC (more infrastructure to patch). A bastion with SSH tunnel (opens an access path). Migrating on container start (races between tasks, and slower deploys).
* **Consequences.** CI never needs network access to the database. The same code runs locally in docker-compose.

### ADR-007: GitHub OIDC with three scoped roles

* **Decision.** `deploy` (least privilege), `tf-plan` (read-only, usable from PRs) and `tf-apply` (admin, but with a permissions boundary and only from protected environments).
* **Alternatives.** Static IAM user keys in GitHub secrets (long-lived and leak-prone). One admin role for everything.
* **Consequences.** No AWS secrets in GitHub, and PR code cannot mutate infrastructure. The first apply must run locally (chicken-and-egg).

### ADR-008: Terraform defines the task, CI deploys the image

* **Decision.** Terraform owns the task-definition shape. CI renders a new revision from the latest one with only the image changed. The service has `ignore_changes = [task_definition, desired_count]`.
* **Consequences.** Fast app deploys without a Terraform run per release and no drift fights. A Terraform change to the task shape takes effect at the next release.

### ADR-009: Rolling deploys with layered automatic rollback (rather than blue/green)

* **Decision.** CloudFormation rollback, the ECS circuit breaker, ECS deployment alarms, and pipeline rollback driven by smoke tests. Versioned artifacts for every component.
* **Alternatives.** CodeDeploy blue/green and canary: smaller blast radius, but more moving parts. Documented as the next step ([09 §6](09-rollback-strategy.md#6-canary-deployments-next-step)).
* **Consequences.** Simple, fast and fully automatic. A bad release is briefly visible to users until the smoke test (seconds to minutes).

### ADR-010: Graviton (arm64) and Fargate Spot

* **Decision.** arm64 for Lambda, Fargate and RDS. Spot for every task beyond the first on-demand one.
* **Consequences.** ~20 % lower compute cost plus Spot savings. The image is built with QEMU/Buildx in CI, which is slower to build (offset by the layer cache).

### ADR-011: Region ap-south-1 and PriceClass_200

* **Decision.** Mumbai for low latency to Indian users. CloudFront `PriceClass_200`, because `PriceClass_100` **excludes India** edge locations.

### ADR-012: Vitest across all packages, TypeScript 5.9

* **Decision.** One test runner (fast, ESM-native, works for Node and jsdom). TypeScript is pinned to 5.9 because the 7.x native compiler is too new for parts of the ecosystem.
