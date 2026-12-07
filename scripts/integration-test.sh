#!/usr/bin/env bash
# End-to-end GraphQL test. Works against local docker-compose OR a deployed stage:
#   ./scripts/integration-test.sh                                       # local (http://localhost:4000)
#   ./scripts/integration-test.sh https://abc.execute-api.ap-south-1.amazonaws.com   # via Lambda gateway
#   SMOKE_ONLY=1 ./scripts/integration-test.sh <url>                                 # read-only checks
set -euo pipefail
BASE_URL="${1:-http://localhost:4000}"
KEY_HEADER=()
[[ "$BASE_URL" == *localhost* ]] && KEY_HEADER=(-H "x-internal-api-key: ${INTERNAL_API_KEY:-local-dev-key}")

gql() {
  curl -sS --fail-with-body --max-time 15 -X POST "$BASE_URL/graphql" \
    -H 'content-type: application/json' "${KEY_HEADER[@]}" -d "$1"
}
pass() { echo "  ✔ $1"; }
fail() { echo "  ✘ $1"; exit 1; }

echo "Running GraphQL integration tests against $BASE_URL"

out=$(gql '{"query":"{ health { status database version } }"}')
[[ "$out" == *'"status":"ok"'* ]] && pass "health ok ($out)" || fail "health: $out"

# SMOKE_ONLY=1 -> read-only checks (used against prod after a deploy).
if [[ "${SMOKE_ONLY:-0}" == "1" ]]; then
  out=$(gql '{"query":"{ tasks { id } }"}')
  [[ "$out" == *'"tasks"'* ]] && pass "tasks query" || fail "tasks: $out"
  echo "Smoke tests passed."; exit 0
fi

out=$(gql '{"query":"mutation($i: CreateTaskInput!){ createTask(input:$i){ id title status } }","variables":{"i":{"title":"it-'"$RANDOM"'"}}}')
id=$(echo "$out" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
[[ -n "$id" ]] && pass "createTask -> $id" || fail "createTask: $out"

out=$(gql '{"query":"mutation{ updateTask(id:\"'"$id"'\", input:{priority: HIGH, dueDate: \"2030-01-15\", description: \"from integration test\"}){ priority dueDate description } }"}')
[[ "$out" == *'"priority":"HIGH"'* && "$out" == *'"dueDate":"2030-01-15"'* ]] && pass "updateTask (priority + due date)" || fail "updateTask: $out"

out=$(gql '{"query":"{ taskStats { total todo inProgress done overdue } }"}')
[[ "$out" == *'"total":'* ]] && pass "taskStats ($out)" || fail "taskStats: $out"

out=$(gql '{"query":"mutation{ updateTaskStatus(id:\"'"$id"'\", status: DONE){ status } }"}')
[[ "$out" == *'"status":"DONE"'* ]] && pass "updateTaskStatus" || fail "updateTaskStatus: $out"

out=$(gql '{"query":"{ tasks(status: DONE){ id } }"}')
[[ "$out" == *"$id"* ]] && pass "tasks(status: DONE) contains new task" || fail "tasks: $out"

out=$(gql '{"query":"mutation{ deleteTask(id:\"'"$id"'\") }"}')
[[ "$out" == *'"deleteTask":true'* ]] && pass "deleteTask" || fail "deleteTask: $out"

out=$(gql '{"query":"{ task(id:\"not-a-uuid\"){ id } }"}' || true)
[[ "$out" == *'Invalid id'* ]] && pass "input validation" || fail "validation: $out"

echo "All integration tests passed."
