# 08 · Scaling strategy

Each tier scales on its own signal. Limits are placed deliberately so that a spike at the edge cannot overwhelm the database.

```
 traffic ─▶ API GW throttle (100 rps / 200 burst) ─▶ Lambda (reserved ≤ 200, provisioned 2–20)
          ─▶ ECS tasks (1–N, CPU 60 % / 500 req per task) ─▶ RDS Proxy (≤ 90 % of max_connections) ─▶ RDS (+ replicas)
```

## 1. Lambda

| Mechanism | Setting | Purpose |
|---|---|---|
| On-demand concurrency | automatic, up to the account limit | absorbs bursts with no configuration |
| **Reserved concurrency** (prod, gateway) | 200 | caps the blast radius: one runaway client cannot use the whole account's concurrency or flood downstream tiers |
| **Provisioned concurrency** (prod, gateway) | 2 baseline | removes cold starts on the hot path |
| **Provisioned concurrency auto scaling** (prod) | Application Auto Scaling target tracking, `LambdaProvisionedConcurrencyUtilization = 0.7`, min 2, max 20 (`backend/resources/lambda-autoscaling.yml`) | follows the daily traffic curve, paying for warm capacity only when it is used |
| `migrate` reserved concurrency | 1 | never two migrations at once |
| `publisher` async + retries + DLQ | 1 retry, then SQS DLQ | back-pressure without losing events |
| API Gateway stage throttling | 100 rps, burst 200 | protects everything behind it, returns 429 |
| Memory | 256 MB (CPU scales with memory) | the gateway is I/O-bound. Tune with Lambda Power Tuning |

Dev runs with **no** reserved or provisioned concurrency. New AWS accounts can have a concurrency quota as low as 10, and reserving would fail.

## 2. ECS Fargate (GraphQL server)

| Mechanism | Setting |
|---|---|
| Scalable target | `ecs:service:DesiredCount`, min/max = `ecs_min_tasks` / `ecs_max_tasks` (dev 1–3, prod 2–10) |
| Policy 1: CPU target tracking | `ECSServiceAverageCPUUtilization` = **60 %** |
| Policy 2: request target tracking | `ALBRequestCountPerTarget` = **500 / min / task** |
| Cooldowns | scale-out 60 s, scale-in 300 s (fast up, slow down, no flapping) |
| Capacity mix | `FARGATE` base 1 (always on-demand) + `FARGATE_SPOT` weight (dev 3:1, prod 1:1) |
| Deployments | min healthy 100 %, max 200 %: rolling with zero downtime |
| Task size | dev 0.25 vCPU / 0.5 GB, prod 0.5 vCPU / 1 GB, Graviton |

With two target-tracking policies, ECS scales out on whichever needs more tasks and scales in only when both allow it. Spot interruptions (2-minute warning) are handled by the ALB draining the task (`deregistration_delay = 30`) and by the always-on on-demand base task.

## 3. RDS

| Dimension | Mechanism |
|---|---|
| Connections | **RDS Proxy** multiplexes Lambda and Fargate connections (`max_connections_percent = 90`). This is the most important scaling control for Lambda + RDS |
| Storage | **Storage autoscaling** `allocated 20 → max 100 GiB` (grows automatically at < 10 % free) |
| Reads | **Read replicas** (`db_read_replica_count`, prod = 1). Point heavy read queries or reporting at the replica endpoint |
| Writes / CPU | Vertical: change `db_instance_class`. With Multi-AZ it is applied by failing over to the upgraded standby (seconds of disruption) |
| Availability | Multi-AZ standby (prod) |

**Automatic read-replica scaling.** Standard RDS PostgreSQL does not support auto scaling of the replica count. That feature belongs to **Aurora** (Application Auto Scaling `rds:cluster:ReadReplicaCount`, target `RDSReaderAverageCPUUtilization`). This design therefore uses a fixed, Terraform-managed replica count plus alarms. If read traffic becomes the bottleneck, the documented upgrade path is to migrate to **Aurora PostgreSQL** (or Aurora Serverless v2) and enable:

```hcl
resource "aws_appautoscaling_target" "aurora_readers" {
  service_namespace  = "rds"
  scalable_dimension = "rds:cluster:ReadReplicaCount"
  resource_id        = "cluster:${aws_rds_cluster.main.id}"
  min_capacity       = 1
  max_capacity       = 5
}
resource "aws_appautoscaling_policy" "aurora_readers_cpu" {
  name               = "aurora-reader-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = "rds"
  scalable_dimension = aws_appautoscaling_target.aurora_readers.scalable_dimension
  resource_id        = aws_appautoscaling_target.aurora_readers.resource_id
  target_tracking_scaling_policy_configuration {
    target_value = 60
    predefined_metric_specification { predefined_metric_type = "RDSReaderAverageCPUUtilization" }
  }
}
```

## 4. Frontend

S3 and CloudFront scale without any configuration. Hashed assets are cached for 1 year, so in steady state almost every request is a CloudFront edge hit and S3 sees close to zero load.

## 5. Capacity guardrails (what limits what)

| Limit | Value | Protects |
|---|---|---|
| API GW throttle | 100 rps / 200 burst | Lambda concurrency and cost |
| Gateway reserved concurrency (prod) | 200 | account concurrency and the ALB |
| ECS max tasks | 3 dev / 10 prod | cost; RDS Proxy connection budget (10 tasks × pool 10 = 100 client connections, multiplexed) |
| Proxy max connections | 90 % of DB max | DB memory |
| WAF rate rule (prod) | 2,000 req / 5 min / IP | single-source abuse |

## 6. Load-testing procedure

```bash
# 3 minutes, 50 concurrent clients against the public API (dev)
hey -z 3m -c 50 -m POST -T application/json \
  -d '{"query":"{ tasks { id title } }"}' "$API_URL/graphql"
```

Watch the dashboard. Expected: the gateway's p95 stays stable, ECS desired count rises within 1–3 minutes, RDS connections stay flat thanks to the proxy, and the scale-in happens about 5 minutes after the load stops.
