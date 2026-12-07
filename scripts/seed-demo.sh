#!/usr/bin/env bash
# Fills the board with realistic demo tasks (for the video / screenshots).
#   ./scripts/seed-demo.sh                 # local GraphQL server on :4000
#   ./scripts/seed-demo.sh http://localhost:8088   # through the nginx frontend
set -euo pipefail
BASE_URL="${1:-http://localhost:${API_PORT:-4000}}"
H=(-H 'content-type: application/json' -H "x-internal-api-key: ${INTERNAL_API_KEY:-local-dev-key}")
day() { date -d "$1 day" +%F 2>/dev/null || date -v"$1"d +%F; }

create() { # title priority due description status
  local id
  id=$(curl -sS -X POST "$BASE_URL/graphql" "${H[@]}" -d "$(printf '{"query":"mutation($i: CreateTaskInput!){ createTask(input:$i){ id } }","variables":{"i":{"title":"%s","priority":"%s","dueDate":%s,"description":"%s"}}}' "$1" "$2" "$3" "$4")" \
       | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
  if [[ "$5" != "TODO" ]]; then
    curl -sS -X POST "$BASE_URL/graphql" "${H[@]}" -d "{\"query\":\"mutation{ updateTaskStatus(id:\\\"$id\\\", status: $5){ id } }\"}" > /dev/null
  fi
  echo "  + [$5] $1"
}

echo "Seeding demo tasks into $BASE_URL"
create "Provision VPC, subnets and NAT with Terraform" HIGH null "3-tier network: public / private / isolated DB subnets" DONE
create "RDS PostgreSQL + RDS Proxy" HIGH null "force_ssl, managed secret rotation, storage autoscaling" DONE
create "GitHub OIDC roles for CI/CD" MEDIUM null "deploy, tf-plan (read-only), tf-apply with permission boundary" DONE
create "Deploy Lambda functions with Serverless" HIGH "\"$(day +1)\"" "gateway, websocket handlers, publisher, migrate" IN_PROGRESS
create "ECS Fargate service behind internal ALB" HIGH "\"$(day +0)\"" "circuit breaker + alarm-based rollback" IN_PROGRESS
create "CloudWatch alarms & dashboard" MEDIUM "\"$(day +3)\"" "Lambda errors/throttles, ECS CPU, RDS connections" IN_PROGRESS
create "Load test auto scaling with hey" MEDIUM "\"$(day +5)\"" "50 concurrent clients for 3 minutes" TODO
create "Add Cognito JWT authorizer" LOW "\"$(day +14)\"" "HTTP API JWT authorizer + WebSocket Lambda authorizer" TODO
create "Rollback drill" HIGH "\"$(day -1)\"" "Deploy a failing /health and verify automatic rollback" TODO
create "Record Loom walkthrough" MEDIUM "\"$(day +1)\"" "Architecture, deployment, key decisions" TODO
echo "Done."
