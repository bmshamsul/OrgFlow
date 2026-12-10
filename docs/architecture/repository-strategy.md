# Repository Strategy

Status: PROPOSED (ADR-006).

## Options
| Option | For | Against |
|---|---|---|
| **Monorepo** (backend, web, mobile, docs, scripts, deploy) | One place for an API change plus both client changes in one pull request; one version/release number per installation; shared generated types; one CI; simplest for a small team; docs live with code. | Mixed toolchains (Python and Node) in one tree; CI must scope jobs by path; mobile and web release cadences differ (handled by tags/paths). |
| Separate repos (backend, web, mobile, docs) | Independent release cadence and access control. | API changes need coordinated PRs across repos; type sharing needs publishing a package; version skew between clients and server; overhead for a small team. |
| Monorepo with heavy tooling (Nx/Turborepo/Bazel) | Caching, task graphs. | Unneeded complexity at this size. |

## Recommendation
Single monorepo, no monorepo orchestration framework. Use pnpm workspaces for the JavaScript packages (web, mobile,
shared) and uv for the Python project. Plain `Makefile`/scripts as the task entry point (verified commands go into AGENTS.md in Phase 1).

Reason: the API contract is the center of the product, and web, Android and iOS must move with it. Atomic changes
across the contract beat independent cadences for a small team. Installations deploy a single versioned release,
which matches a single repo version.

## Proposed layout (NOT created in Phase 0)
```
OrgFlow/
├── AGENTS.md  README.md  .gitignore
├── .kiro/                      # agent memory, specs, steering for this repo
├── docs/                       # product, architecture, adr, standards, operations, planning
├── backend/                    # Django project (uv, pyproject.toml, manage.py)
│   └── orgflow/                #   project package: settings, urls, common/, modules/<key>/
├── web/                        # React + Vite SPA
├── mobile/                     # React Native + Expo app
├── packages/
│   └── api-client/             # TypeScript types and client generated from the OpenAPI schema
├── scripts/                    # dev and release helper scripts (bash/python)
├── deploy/                     # systemd units, nginx config templates, env example, install/upgrade scripts
└── tests/                      # cross-component tests (end-to-end, contract), per-component tests live in each component
```
- `pnpm-workspace.yaml` at root lists `web`, `mobile`, `packages/*`.
- `deploy/` holds templates only. No secrets. `orgflow.env.example` lists variable names and safe sample values.
- `docs/` stays at the root so product and architecture are visible to all.

## Shared contracts
- Source of truth: the backend's OpenAPI schema (drf-spectacular), exported to `packages/api-client/openapi.json`
  and committed so schema changes show up in review.
- `packages/api-client` generates TypeScript types (candidate tool: `openapi-typescript`, approve in Phase 1) and a thin
  fetch wrapper used by web and mobile.
- CI check: regenerate and fail if committed output differs (catches unnoticed contract changes).
- Shared validation: server validation is authoritative; client-side schemas are for UX only and may be derived from
  the OpenAPI schema where convenient. No hand-duplicated business rules.

## Versioning and releases
- One product version (SemVer-like `MAJOR.MINOR.PATCH`) tagged on the repo. The API has its own version in the path
  (`/api/v1`).
- Installation release artifact: `orgflow-<version>.tar.gz` containing backend source, locked dependency list, built
  web assets, migration files and deploy templates. The mobile app is released through the stores separately but
  declares the API version range it supports. Minimum supported app version is enforced by the server (see
  api-standards.md).

## Branching and CI
See [git-workflow.md](../standards/git-workflow.md). CI hosting is undecided (DR-23). Pipelines are path-scoped:
backend, web, mobile, contract, docs.

## Risks
| Risk | Mitigation |
|---|---|
| Repo grows slow to clone or CI slows | Path-scoped CI; large assets out of the repo. |
| Python and Node toolchain confusion | One root `README` + `scripts/` entry points; pinned versions (`.python-version`, `.nvmrc`/`engines`). |
| Mobile build needs differ | Mobile CI/builds are separate jobs; they do not block backend/web jobs. |
