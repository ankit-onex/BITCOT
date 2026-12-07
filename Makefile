# Developer shortcuts. `make help` lists targets.
.PHONY: help install test lint local-up local-down itest tf-validate tf-plan-dev

help:            ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  %-14s %s\n",$$1,$$2}'

install:         ## npm ci in every package
	cd graphql-server && npm ci
	cd backend && npm ci
	cd frontend && npm ci

test:            ## Unit tests for all packages
	cd graphql-server && npm test
	cd backend && npm test
	cd frontend && npm test

lint:            ## Type-check all packages + terraform fmt check
	cd graphql-server && npm run typecheck
	cd backend && npm run typecheck && npm run bundle:check
	cd frontend && npm run typecheck
	terraform -chdir=infra fmt -check -recursive

local-up:        ## Start the full stack (FRONTEND_PORT=8088 API_PORT=4000 DB_PORT=5432 overridable)
	docker compose up -d --build --wait
	@echo "Frontend: http://localhost:$${FRONTEND_PORT:-8088}   GraphQL: http://localhost:$${API_PORT:-4000}/graphql"

local-down:      ## Stop the local stack and delete its data
	docker compose down -v

itest: local-up  ## End-to-end GraphQL tests against the local stack
	./scripts/integration-test.sh http://localhost:$${API_PORT:-4000}

tf-validate:     ## terraform init (no backend) + validate
	terraform -chdir=infra init -backend=false -input=false >/dev/null && terraform -chdir=infra validate

tf-plan-dev:     ## terraform plan for dev (needs AWS credentials + state bucket)
	terraform -chdir=infra plan -var-file=envs/dev.tfvars
