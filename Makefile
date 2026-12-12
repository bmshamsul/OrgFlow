# OrgFlow developer entry points. Run from the repository root.
# The backend needs ORGFLOW_SECRET_KEY; a throwaway random value is generated per invocation.
# Local commands run in the development environment as the runtime role orgflow_app;
# migrations run as orgflow_migrator (role split, database-standards.md 5).
SHELL := /bin/bash
export ORGFLOW_SECRET_KEY ?= $(shell python3 -c 'import secrets;print(secrets.token_urlsafe(50))')
export ORGFLOW_ENV ?= development

.PHONY: setup dev-db migrate dev-server lint typecheck check-boundaries test-backend test-web test-mobile test-contract \
        schema check-security check-lockfiles e2e-web e2e-mobile pre-commit test-all

setup:            ## frozen installs (uv.lock and pnpm-lock.yaml are the source of truth)
	cd backend && uv sync --frozen
	pnpm install --frozen-lockfile

dev-db:           ## local roles and development database (no passwords created)
	./scripts/dev-db.sh

migrate:          ## apply migrations to the local development database as the migrator role
	cd backend && ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py migrate

dev-server:       ## local API server on 127.0.0.1:8000 as the runtime role (run make migrate first)
	cd backend && uv run python manage.py runserver 127.0.0.1:8000

lint:
	cd backend && uv run ruff check . ../scripts --config pyproject.toml && uv run ruff format --check . ../scripts --config pyproject.toml
	pnpm exec eslint .
	pnpm exec prettier --check .
	./scripts/check_shell.sh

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

e2e-web:          ## Playwright journeys against a throwaway seeded backend (scripts/e2e-web.sh)
	./scripts/e2e-web.sh

e2e-mobile:       ## Android emulator + Maestro smoke flows (see scripts/e2e-mobile.sh for prerequisites)
	./scripts/e2e-mobile.sh

pre-commit:
	backend/.venv/bin/pre-commit run --all-files

test-all: lint typecheck check-boundaries test-backend test-web test-mobile test-contract check-security check-lockfiles
