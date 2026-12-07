# 07 · Monitoring & alerting (CloudWatch)

## 1. Telemetry sources

| Source | Where it goes | Retention | Configured in |
|---|---|---|---|
| Lambda logs (structured JSON) | `/aws/lambda/gqlapp-backend-<env>-<fn>` | 14 d (dev) / 30 d (prod) | `serverless.yml` `logRetentionInDays` |
| Lambda metrics | `AWS/Lambda`: Invocations, Errors, Throttles, Duration, ConcurrentExecutions | 15 months | built-in |
| Lambda traces | **AWS X-Ray** (`tracing.lambda: true`) | 30 d | `serverless.yml` |
| API Gateway metrics | `AWS/ApiGateway`: Count, 4xx, 5xx, Latency, IntegrationLatency | | built-in |
| ECS app logs (JSON) | `/ecs/gqlapp-<env>/graphql-server` (awslogs driver) | 14 / 30 d | `infra/ecs.tf` |
| ECS metrics | `AWS/ECS` CPU/Memory and **Container Insights** (`ECS/ContainerInsights`: RunningTaskCount, network, storage) | | `containerInsights = enabled` |
| ALB metrics | `AWS/ApplicationELB`: RequestCount, TargetResponseTime, HTTPCode_Target_5XX, UnHealthyHostCount | | built-in |
| RDS metrics | `AWS/RDS`: CPU, DatabaseConnections, FreeableMemory, FreeStorageSpace, Read/WriteLatency, ReplicaLag. **Enhanced Monitoring** (OS-level, 60 s) | | `infra/rds.tf` |
| RDS logs | `/aws/rds/instance/gqlapp-<env>/postgresql` (includes slow queries > 500 ms and connections) | | `enabled_cloudwatch_logs_exports` |
| Custom metric | `gqlapp/<env>` `GraphqlServerErrors` (count of `level=error` log lines) | | log metric filter |
| VPC Flow Logs | `/vpc/gqlapp-<env>/flow-logs` (REJECT) | 14 d | `infra/network.tf` |

## 2. Alarms

Every alarm notifies the SNS topic `gqlapp-<env>-alerts` (e-mail subscription, KMS-encrypted). Most also send **OK** notifications, so recovery is visible.

### Lambda (Terraform, `infra/monitoring.tf`)

| Alarm | Metric / statistic | Threshold | Why |
|---|---|---|---|
| `lambda-<fn>-errors` ×6 | Errors, Sum / 5 min | ≥ 5 | unhandled exceptions, timeouts |
| `lambda-<fn>-throttles` ×6 | Throttles, Sum / 5 min | ≥ 1 | concurrency limit hit, so users get 429/5xx |
| `lambda-graphqlGateway-p95-latency` | Duration p95 / 5 min, 2 of 3 | > 2,000 ms | user-facing slowness (upstream or cold starts) |
| `lambda-graphqlGateway-invocation-spike` | Invocations, Sum / 5 min | > 20,000 | abuse, a runaway client, or a cost spike |

### API Gateway & DLQ (Serverless, `backend/resources/base.yml`)

| Alarm | Metric | Threshold |
|---|---|---|
| `httpapi-5xx` | `5xx` Sum / 1 min, 2 of 3 | > 5 |
| `httpapi-p95-latency` | `Latency` p95 / 5 min ×2 | > 2,500 ms |
| `publisher-dlq-not-empty` | SQS `ApproximateNumberOfMessagesVisible` | > 0 (subscription events failed) |

### ECS / ALB

| Alarm | Metric | Threshold | Notes |
|---|---|---|---|
| `ecs-cpu-high` | CPUUtilization avg, 2 × 5 min | > 85 % | autoscaling targets 60 %, so this means scaling can't keep up (max tasks reached) |
| `ecs-memory-high` | MemoryUtilization avg | > 85 % | leak or undersized task |
| `ecs-no-running-tasks` | RunningTaskCount min, 3 × 1 min | < 1 (missing = breaching) | total outage of the GraphQL core |
| `alb-unhealthy-targets` | UnHealthyHostCount max, 3 × 1 min | > 0 | a task fails `/health` (often a DB connectivity problem) |
| `alb-target-5xx` | HTTPCode_Target_5XX_Count, 2 of 3 min | > 10 | **also wired to the ECS deployment alarm, so it triggers automatic rollback** |
| `alb-p95-latency` | TargetResponseTime p95 | > 1 s | slow resolvers / DB |
| `graphql-server-log-errors` | custom `GraphqlServerErrors` | > 10 / 5 min | application-level errors that still return 200 |

### RDS

| Alarm | Metric | Threshold | Why |
|---|---|---|---|
| `rds-cpu` | CPUUtilization avg, 2 × 5 min | > 80 % | scale up / optimise queries |
| `rds-connections` | DatabaseConnections max | > 60 | t4g.micro max ≈ 80. A spike means pooling is bypassed or there is a leak |
| `rds-storage` | FreeStorageSpace min | < 2 GiB | autoscaling should trigger first, so this is the safety net |
| `rds-memory` | FreeableMemory min | < 100 MiB | swap risk |
| `rds-read_latency` | ReadLatency avg | > 50 ms | I/O saturation |
| `rds-replica-N-lag` (if replicas) | ReplicaLag max, 5 × 1 min | > 30 s | stale reads |

## 3. Dashboard

`CloudWatch → Dashboards → gqlapp-<env>` (Terraform-managed, so it is versioned with the code):

1. Lambda invocations and errors per function
2. Gateway latency p50 / p95
3. ECS CPU, memory and running tasks
4. Internal ALB requests, 5xx and p95 latency
5. RDS CPU, connections and freeable memory

## 4. Logs Insights queries (copy & paste)

Slowest GraphQL forwards in the last hour:

```
fields @timestamp, requestId, status, latencyMs
| filter msg = "graphql_forwarded"
| sort latencyMs desc
| limit 20
```

Error rate per 5 minutes (gateway):

```
filter msg in ["graphql_forwarded", "upstream_error"]
| stats count(*) as total, sum(msg = "upstream_error") as errors by bin(5m)
```

Application errors (Fargate):

```
fields @timestamp, msg, error
| filter level = "error"
| sort @timestamp desc
```

Subscription fan-out health:

```
filter msg = "published"
| stats sum(delivered) as delivered, sum(pruned) as pruned by bin(15m)
```

Slow SQL (RDS log group):

```
filter @message like /duration:/
| parse @message "duration: * ms  statement: *" as ms, sql
| sort ms desc | limit 20
```

## 5. Alert handling

Each alarm description says *what* is wrong. The matching playbook (*what to do*) is in [11-operations-runbook.md](11-operations-runbook.md#3-alarm-playbooks).

## 6. Going further

* Composite alarms (for example, page only when `httpapi-5xx` **and** `alb-target-5xx` fire together) to cut noise
* CloudWatch Synthetics canary hitting the frontend and `{ health }` every 5 min from outside AWS
* Forwarding SNS to Slack / PagerDuty through AWS Chatbot
* Anomaly-detection alarms on invocations and latency instead of static thresholds once there is traffic history
