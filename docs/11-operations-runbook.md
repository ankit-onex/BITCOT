# 11 · Operations runbook

## 1. Quick reference

| Thing | Dev value / how to find it |
|---|---|
| Frontend URL | `terraform output frontend_url` or SSM `/gqlapp/dev/frontend_url` |
| API URL | `aws cloudformation describe-stacks --stack-name gqlapp-backend-dev --query "Stacks[0].Outputs[?OutputKey=='HttpApiUrl'].OutputValue" --output text` |
| ECS | cluster `gqlapp-dev`, service `graphql-server` |
| Logs | `/ecs/gqlapp-dev/graphql-server`, `/aws/lambda/gqlapp-backend-dev-*` |
| Dashboard | CloudWatch → Dashboards → `gqlapp-dev` |
| Alarms topic | `gqlapp-dev-alerts` |

Tail logs live:

```bash
aws logs tail /ecs/gqlapp-dev/graphql-server --follow --format short
aws logs tail /aws/lambda/gqlapp-backend-dev-graphqlGateway --follow --since 15m
```

## 2. Routine operations

| Task | How |
|---|---|
| Deploy | merge to `main` (dev), `git tag vX.Y.Z` (prod) |
| Roll back | Actions → **Rollback** ([09](09-rollback-strategy.md)) |
| Scale the GraphQL server now | `aws application-autoscaling register-scalable-target --service-namespace ecs --resource-id service/gqlapp-prod/graphql-server --scalable-dimension ecs:service:DesiredCount --min-capacity 4` (then make it permanent in tfvars) |
| Restart all tasks (e.g. pick up a rotated API key) | `aws ecs update-service --cluster gqlapp-prod --service graphql-server --force-new-deployment` |
| Rotate the DB password now | `aws secretsmanager rotate-secret --secret-id <db_secret_arn>`. Apps pick it up on new connections (≤ 5 min cache) |
| Rotate the internal API key | `terraform apply -replace=random_password.internal_api_key` → force a new ECS deployment. The gateway re-reads within 5 min (a few 401s are possible during the window; do it off-peak) |
| Resize the database | change `db_instance_class` → PR → merge (Multi-AZ applies it with a failover) |
| Add a read replica | `db_read_replica_count = 2` → PR → merge |
| Redrive failed subscription events | SQS console → `gqlapp-backend-<env>-publisher-dlq` → *Start DLQ redrive* (or inspect and purge: they are stale UI notifications) |
| Check what is deployed | Release job summary, `aws ecs describe-services …taskDefinition`, `/health` → `version` = git SHA |

## 3. Alarm playbooks

### `ecs-no-running-tasks` / `alb-unhealthy-targets`
1. `aws ecs describe-services --cluster gqlapp-<env> --services graphql-server --query 'services[0].events[:5]'`
2. Stopped task reason: `aws ecs describe-tasks --cluster … --tasks $(aws ecs list-tasks --cluster … --desired-status STOPPED --query 'taskArns[0]' --output text)`
3. Common causes:
   * `ResourceInitializationError` → secrets or ECR are unreachable (NAT down, or execution role changed)
   * health check fails → DB unreachable (check RDS / Proxy status and the `rds-*` alarms)
   * `CannotPullContainerError` → missing image tag
4. If it started right after a deploy → **Rollback** (`component=ecs`).

### `httpapi-5xx` / `lambda-graphqlGateway-errors`
1. Logs Insights on the gateway: `filter msg = "upstream_error"`.
2. `upstream_error: ...timeout` → Fargate is slow (see `alb-p95-latency`, `rds-cpu`). `ECONNREFUSED` → no healthy tasks (playbook above).
3. If it's a code error introduced by the last release → **Rollback** (`component=backend`).

### `lambda-*-throttles`
1. Check `ConcurrentExecutions` against the reserved limit and the account quota.
2. A legitimate spike → raise `gatewayReservedConcurrency` (serverless params) or request a quota increase. Abuse → enable/tighten the WAF rate rule and lower API GW throttling.

### `alb-target-5xx` / `graphql-server-log-errors`
1. `fields @timestamp, msg, error | filter level="error"` on the ECS log group.
2. DB errors → RDS playbooks. Code errors → roll back.

### `rds-connections`
1. Confirm apps are using the **proxy** endpoint (SSM `db_proxy_endpoint`).
2. Look for a connection leak: the number of ECS tasks × `DB_POOL_MAX` should be well under the proxy budget.
3. Short term: scale ECS in or lower `DB_POOL_MAX`. Long term: a larger instance class.

### `rds-cpu` / `rds-read_latency`
1. Performance: slow-query log (queries > 500 ms) via the Logs Insights query in [07](07-monitoring-and-alerting.md).
2. Missing index → migration with `CREATE INDEX CONCURRENTLY` (in its own migration, outside a transaction).
3. Read-heavy → route reads to the replica, or add one.

### `rds-storage`
Storage autoscaling should already have reacted. Check `max_allocated_storage` and raise it in tfvars.

### `publisher-dlq-not-empty`
1. Inspect a message: usually the API Gateway management endpoint is unreachable (NAT) or the DB is down.
2. Fix the cause, then redrive. Events are notifications only and data is safe in RDS, so purging is acceptable.

### `lambda-graphqlGateway-invocation-spike`
Check API GW access patterns and source IPs (WAF sampled requests in prod). Tighten throttling or WAF if the traffic is abusive.

## 4. Incident checklist

1. **Acknowledge** the alarm e-mail and post in the incident channel.
2. **Assess** the impact on the dashboard (which tier is red?).
3. **Mitigate first**: if a deploy happened in the last hour, **roll back** before debugging.
4. Debug with logs, X-Ray traces and the playbooks above.
5. Confirm recovery (the alarm sends **OK**, smoke script passes).
6. Postmortem within 48 h: timeline, root cause, action items (alarm, test or runbook gap).

## 5. Break-glass database access

The database has no public endpoint and no bastion by design. For emergency read access:

* **ECS Exec** (enable `enable_execute_command = true` on the service temporarily, plus SSM permissions on the task role), then `aws ecs execute-command --interactive --command "sh"` and connect with `node` + `pg` from inside the task.
* Or a temporary **SSM Session Manager** EC2 instance in a private subnet with port forwarding to the proxy endpoint. Remove it after use.

Every access is logged in CloudTrail / Session Manager.
