# OrgFlow developer entry points (P1-A). Run from the repository root.
# The backend needs ORGFLOW_SECRET_KEY; a throwaway random value is generated per invocation.
SHELL := /bin/bash
export ORGFLOW_SECRET_KEY ?= $(shell python3 -c 'import secrets;print(secrets.token_urlsafe(50))')

.PHONY: setup dev-db lint typecheck check-boundaries test-backend test-web test-mobile test-contract \
        schema check-security check-lockfiles e2e-web pre-commit test-all

setup:            ## frozen installs (uv.lock and pnpm-lock.yaml are the source of truth)
	cd backend && uv sync --frozen
	pnpm install --frozen-lockfile

dev-db:           ## local roles and development database (no passwords created)
	./scripts/dev-db.sh

lint:
	cd backend && uv run ruff check . ../scripts --config pyproject.toml && uv run ruff format --check . ../scripts --config pyproject.toml
	pnpm exec eslint .
	pnpm exec prettier --check .

typecheck:
	cd backend && uv run mypy .
	pnpm --filter @orgflow/api-client typecheck
	pnpm --filter @orgflow/web typecheck
	pnpm --filter @orgflow/mobile typecheck

check-boundaries:
	cd backend && uv run lint-imports

test-backend:
	cd backend && uv run python manage.py check && uv run python manage.py makemigrations --check --dry-run
	cd backend && uv run pytest

test-web:
	pnpm --filter @orgflow/web test

test-mobile:
	pnpm --filter @orgflow/mobile test

schema:           ## regenerate the committed OpenAPI schema and client
	cd backend && uv run python manage.py spectacular --validate --fail-on-warn --format openapi-json --file ../packages/api-client/openapi.json
	pnpm --filter @orgflow/api-client generate
	pnpm exec prettier --write packages/api-client/src/index.ts >/dev/null

test-contract:
	./scripts/check_contract.sh

check-security:
	cd backend && uv run bandit -q -r orgflow -c pyproject.toml
	cd backend && uv run pip-audit
	python3 scripts/audit_policy.py   # prod and dev audits reported separately; high/critical need a waiver (scripts/audit-waivers.json); moderates reported
	git ls-files -z | xargs -0 python3 scripts/secret_scan.py

check-lockfiles:
	./scripts/check_lockfiles.sh

e2e-web:
	pnpm --filter @orgflow/web e2e

pre-commit:
	backend/.venv/bin/pre-commit run --all-files

test-all: lint typecheck check-boundaries test-backend test-web test-mobile test-contract check-security check-lockfiles
