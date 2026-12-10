# Coding Standards

Status: PROPOSED. Applies after the stack is approved. Where the codebase and these standards disagree, raise it; do
not silently diverge.

## 1. General
- Smallest change that solves the problem. No speculative abstractions (YAGNI).
- Code is written for readers: clear names, short functions, comments explain why not what.
- No dead code, no commented-out code, no TODO stubs left in merged code (track work in the backlog).
- Every behavior change comes with tests.
- No secrets, tokens, real personal data or production data in code, tests, fixtures, logs or docs.

## 2. Naming
| Thing | Convention | Example |
|---|---|---|
| Module key | lowercase, singular word or hyphen-free | `payroll`, `leave` |
| Python packages/modules/functions/variables | `snake_case` | `process_payroll_run` |
| Python classes | `PascalCase` | `PayrollRun` |
| Constants | `UPPER_SNAKE` | `MAX_PAGE_SIZE` |
| DB tables | `<module>_<entity>` plural handled by Django default (`payroll_payrollrun` is acceptable; set explicit `db_table` only when needed) | |
| Permission codes | `<module>.<resource>.<action>` lowercase, resource singular | `leave.application.approve` |
| Feature keys | `<module>.<feature>` | `sales.quotations` |
| API paths | plural nouns, kebab-case | `/api/v1/leave-applications/` |
| JSON fields | `snake_case` | `start_date` |
| TypeScript | `camelCase` vars/functions, `PascalCase` components/types, file names `kebab-case` (components `PascalCase.tsx` if the web team prefers; decide in Phase 1) | |
| Error codes | `UPPER_SNAKE` | `MODULE_DISABLED` |

## 3. Backend structure
Per module layout is in [module-architecture.md](../architecture/module-architecture.md) section 8.
Rules:
1. Views/serializers are thin: parse input, call a service, shape output.
2. Business rules, transactions, audit calls and permission/scope checks live in `services.py`.
3. Reads go through `selectors.py`; selectors accept the acting user/context and apply scope filters.
4. Only `interface.py` may be imported by other modules. Never import another module's `models`.
5. No logic in `signals` except wiring; no hidden side effects in `save()`.
6. Use `transaction.atomic` around multi-step writes; use `select_for_update` for balances and numbering.
7. Avoid N+1 queries (`select_related`/`prefetch_related`), checked by query-count tests on list endpoints.
8. Type hints on public functions; `ruff` (lint + format) and a type checker (mypy or pyright; choose in Phase 1).
9. No `fields = "__all__"` in serializers. Writable fields are explicit.
10. No raw SQL without review and parameters.

## 4. Frontend (web and mobile)
- TypeScript `strict`. No `any` without a comment explaining why.
- API access only through `packages/api-client`. No hand-written URLs in components.
- Server state via TanStack Query; local UI state via React state; avoid global stores unless justified.
- Permission/module checks in the UI use the server-provided capabilities and only affect visibility.
- Accessibility: semantic elements, labels, keyboard operation, sufficient contrast (web); accessibility labels and
  dynamic type (mobile).
- Strings through an i18n layer from the start (the set of languages is a decision, DR-12).
- No secrets or environment-specific URLs in bundles; the web app uses relative `/api`; the mobile app takes the
  server URL from configuration/input.
- ESLint + Prettier.

## 5. Validation
- Validate at the boundary (serializers) for shape and type; validate business rules in services; database constraints
  are the last line (NOT NULL, unique, check, FK).
- Reject unknown fields on write where practical.
- Dates/times: validate ranges; amounts: non-negative unless the field allows signed values.

## 6. Error handling
- Services raise typed domain exceptions (`ValidationFailed`, `NotFound`, `PermissionDenied`, `Conflict`,
  `ModuleDisabled`). A single exception handler maps them to the API error shape.
- Never swallow exceptions; never expose internals to clients. Log with request ID.
- Background tasks: catch, record failure reason, mark retryable vs permanent.

## 7. Logging
- Structured JSON logs; levels used consistently (ERROR needs action, WARNING is anomalous, INFO is lifecycle).
- Include request ID, user ID (not names/emails), module.
- Never log passwords, tokens, secret keys, full request bodies for auth/payroll, or salary values.
- Audit events are not logs; use the audit service.

## 8. Environment configuration
- 12-factor: environment variables for deployment config, validated at startup (missing/invalid fails fast).
- `settings` split by purpose, not by client. No `if client == ...`.
- Provide `deploy/orgflow.env.example` with names only and safe sample values.
- Never write to or commit real `.env` files.

## 9. Dependencies
- New dependency requires: purpose, license, maintenance status, size, alternatives, recorded in the PR and, for runtime
  dependencies, in an ADR or the phase plan.
- Pin versions with lockfiles (`uv.lock`, `pnpm-lock.yaml`). Review updates; do not auto-merge.

## 10. Documentation
- Public interfaces have docstrings. Each module has a short `README.md` (purpose, interface, events, permissions).
- API docs come from OpenAPI; descriptions on every endpoint.
- Architecture-relevant changes update `docs/` and `.kiro/memory/` in the same PR.
- Decisions go to ADRs; superseding is by new ADR.

## 11. Security review checklist (every PR touching auth, permissions, files, payroll or new endpoints)
- [ ] Endpoint declares module/feature and permission.
- [ ] Objects fetched through scope-aware selectors.
- [ ] Writable fields explicit; no mass assignment.
- [ ] Input validated; no string-built SQL/shell.
- [ ] Sensitive data not logged or over-exposed in responses.
- [ ] File handling follows the files policy.
- [ ] Tests: allowed, forbidden, wrong scope, disabled module, anonymous.
- [ ] Audit entries for important writes.

## 12. Code review
- At least one reviewer other than the author (the PO or delegate for architecture-affecting changes).
- Reviewer checks: correctness, tests, standards, security checklist, boundaries, docs.
- Small PRs (target < 400 changed lines excluding generated files).
- Generated files (OpenAPI schema, api-client) are reviewed as diffs of the contract.
