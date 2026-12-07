# 01 · Architecture

![Architecture](diagrams/architecture.png)

> `diagrams/architecture.svg` is the editable vector version. Regenerate it with `python3 docs/diagrams/generate_architecture.py`.

## 1. Goals that shaped the design

| Goal | Consequence |
|---|---|
| Nothing private is reachable from the internet | Fargate, ALB and RDS have no public IPs. The only public entry points are AWS-managed edges: CloudFront and API Gateway |
| Serverless where traffic is spiky, containers where state helps | Lambda is the public edge and handles WebSocket events. The GraphQL core runs on Fargate, which keeps a warm connection pool and has no cold starts |
| Every tier scales on its own | Lambda concurrency, ECS target tracking, RDS Proxy pooling, replicas and storage autoscaling |
| Cost-aware by default | Graviton everywhere, Fargate Spot, a single NAT in dev, S3 + CloudFront for the SPA, pay-per-request API Gateway |
| Every deploy can be undone automatically | Versioned artifacts everywhere: S3 releases, immutable ECR tags, ECS revisions and Serverless deployment timestamps |

## 2. Components

| Component | AWS service | Responsibility | Defined in |
|---|---|---|---|
| Web app | S3 (private) + CloudFront + OAC (+ ACM, WAF optional) | Serve the React SPA over HTTPS from edge caches | `infra/frontend.tf` |
| Public GraphQL endpoint | API Gateway **HTTP API** (`POST /graphql`) | TLS termination, CORS, throttling (100 rps, burst 200) | `backend/serverless.yml` |
| Subscription endpoint | API Gateway **WebSocket API** | Persistent connections and route selection on `$request.body.action` | `backend/serverless.yml` |
| `graphqlGateway` λ | Lambda (VPC) | Validate the body (size ≤ 100 KB, `query` present, no subscriptions over HTTP), read the internal key from Secrets Manager, forward to the private server, 8 s timeout and 502 mapping | `backend/src/functions/graphqlGateway.ts` |
| `wsConnect` / `wsDisconnect` λ | Lambda (VPC) | Add and remove connections in `ws_connections` | `backend/src/functions/ws*.ts` |
| `wsMessage` λ | Lambda (VPC) | `subscribe` / `unsubscribe` / `ping` against an allow-list of topics | `backend/src/functions/wsMessage.ts` |
| `publisher` λ | Lambda (VPC), async, DLQ | Fan out a mutation event to every subscriber and prune gone connections (HTTP 410) | `backend/src/functions/publisher.ts` |
| `migrate` λ | Lambda (VPC), reserved concurrency 1 | Apply SQL migrations under a Postgres advisory lock | `backend/src/functions/migrate.ts` |
| GraphQL server | ECS **Fargate** (ARM64) behind an **internal ALB** | Apollo Server 5: schema, resolvers, validation, RDS access, publish events | `graphql-server/`, `infra/ecs.tf`, `infra/alb.tf` |
| Database | **RDS PostgreSQL 16** + **RDS Proxy** | Tasks and the subscription registry. TLS-only, encrypted, backed up | `infra/rds.tf` |
| Secrets | **Secrets Manager** | RDS-managed master secret (auto-rotated) and the internal API key | `infra/rds.tf`, `infra/secrets.tf` |
| Config hand-over | **SSM Parameter Store** `/gqlapp/<env>/*` | Terraform publishes IDs and ARNs. Serverless and CI consume them | `infra/ssm.tf` |
| Images | **ECR** | Immutable SHA tags, scan on push, lifecycle keeps 30 | `infra/ecr.tf` |
| Observability | CloudWatch Logs/Metrics/Alarms/Dashboard, Container Insights, X-Ray, SNS | See [07](07-monitoring-and-alerting.md) | `infra/monitoring.tf`, `backend/resources/base.yml` |
| CI/CD | GitHub Actions + OIDC | See [05](05-cicd-pipeline.md) | `.github/workflows/` |

## 3. Request flows

### 3.1 Query / mutation

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser (React)
    participant H as API Gateway HTTP API
    participant G as graphqlGateway λ
    participant S as Secrets Manager
    participant A as Internal ALB
    participant F as Apollo server (Fargate)
    participant P as RDS Proxy
    participant D as RDS PostgreSQL
    participant PB as publisher λ

    B->>H: POST /graphql {query, variables} (HTTPS)
    H->>G: invoke (throttled, CORS checked)
    G->>G: validate size / shape / not a subscription
    G->>S: GetSecretValue(internal-api-key) [cached 5 min]
    G->>A: POST /graphql + x-internal-api-key
    A->>F: forward to healthy task
    F->>F: auth middleware (timing-safe key compare)
    F->>P: parameterised SQL (TLS)
    P->>D: pooled connection
    D-->>F: rows
    opt mutation succeeded
        F-)PB: lambda:Invoke (InvocationType=Event)
    end
    F-->>G: {data}
    G-->>B: 200 {data}
```

### 3.2 Subscription (`taskChanged`)

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant W as API Gateway WebSocket
    participant C as wsConnect / wsMessage λ
    participant D as RDS
    participant F as Apollo server (Fargate)
    participant PB as publisher λ

    B->>W: wss:// connect
    W->>C: $connect
    C->>D: INSERT ws_connections(connection_id)
    B->>W: {"action":"subscribe","topic":"taskChanged"}
    W->>C: route "subscribe"
    C->>D: INSERT (connection_id, 'taskChanged')
    Note over F: some client runs createTask / updateTaskStatus / deleteTask
    F-)PB: {topic, change, task}
    PB->>D: SELECT connection_id WHERE topic='taskChanged'
    PB->>W: PostToConnection (each subscriber)
    W-->>B: {"type":"next","payload":{"data":{"taskChanged":{...}}}}
    PB->>D: DELETE stale connections (410 Gone)
```

The message format is shaped like GraphQL (`type: next`, `payload.data.<field>`). The topics allow-list maps one-to-one onto fields of the GraphQL `Subscription` type:

```graphql
type TaskChangedEvent { change: String!  task: Task! }
type Subscription   { taskChanged: TaskChangedEvent! }
```

### 3.3 Static site

The browser calls `https://<dist>.cloudfront.net/`. CloudFront serves from its cache, or on a miss fetches from S3 with a SigV4-signed request (OAC). The bucket policy only allows that distribution. 403/404 responses are rewritten to `/index.html` so client-side routing works.

## 4. GraphQL schema (served by Fargate)

```graphql
enum TaskStatus { TODO IN_PROGRESS DONE }

enum Priority { LOW MEDIUM HIGH }

type Task { id: ID!  title: String!  description: String  status: TaskStatus!  priority: Priority!  dueDate: String  createdAt: String!  updatedAt: String! }
type TaskStats { total: Int!  todo: Int!  inProgress: Int!  done: Int!  overdue: Int! }
type Health { status: String!  database: String!  version: String! }

type Query {
  health: Health!
  tasks(status: TaskStatus): [Task!]!
  task(id: ID!): Task
  taskStats(today: String): TaskStats!   # today = caller's local date for "overdue"
}

input CreateTaskInput { title: String!  description: String  priority: Priority  dueDate: String }
input UpdateTaskInput { title: String  description: String  priority: Priority  dueDate: String }

type Mutation {
  createTask(input: CreateTaskInput!): Task!
  updateTask(id: ID!, input: UpdateTaskInput!): Task
  updateTaskStatus(id: ID!, status: TaskStatus!): Task
  deleteTask(id: ID!): Boolean!
}
```

## 5. Network layout

| Tier | CIDR (dev) | Route | Contents |
|---|---|---|---|
| Public ×2 AZ | `10.20.0.0/24`, `10.20.1.0/24` | IGW | NAT gateway only |
| Private ×2 AZ | `10.20.16.0/20`, `10.20.32.0/20` | NAT (1 in dev, 1 per AZ in prod) + S3 gateway endpoint | Lambda ENIs, Fargate tasks, internal ALB, RDS Proxy, optional interface endpoints |
| Database ×2 AZ | `10.20.100.0/24`, `10.20.101.0/24` | **local only** | RDS primary/standby, replicas |

The private subnets are /20 (4,091 IPs each). Lambda scale-out and Fargate tasks each need an IP, so that space is reserved up front.

Security groups reference each other instead of CIDR ranges, so access follows the workload:

```
lambda-sg ──80──▶ alb-sg ──4000──▶ ecs-sg
lambda-sg, ecs-sg ──5432──▶ rds-proxy-sg ──5432──▶ rds-sg
```

VPC Flow Logs (REJECT only) go to CloudWatch so blocked traffic can be audited.

## 6. Why a Lambda in front of a private Fargate server?

The brief asks for both Lambda functions handling GraphQL operations **and** a *private* GraphQL server on Fargate. Putting Lambda at the edge gives:

* **A security boundary.** The container is never internet-facing. The gateway is the single, simple, auditable choke point. It does request validation and size limits, and the HTTP API adds throttling.
* **Elastic absorption.** Bursts scale Lambda instantly, while the Fargate fleet scales on target tracking behind it.
* **Separation of concerns.** The schema and business logic live in one place (Fargate). Lambdas handle edge concerns and event-driven work (subscriptions, fan-out, migrations).

The trade-off is about 5–15 ms of extra latency per request, which is acceptable here. [ADR-003](13-design-decisions.md) lists the alternatives considered.
