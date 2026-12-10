# ADR-006: Repository strategy

Status: PROPOSED
Date: 2026-12-10

## Context
Backend, web, mobile, shared API contract, docs, scripts and deployment templates must evolve together. Team is small.

## Problem
Monorepo or separate repositories, and how to share contracts.

## Options considered
1. Monorepo, light tooling (pnpm workspaces + uv + scripts).
2. Separate repositories per component.
3. Monorepo with orchestration framework (Nx, Turborepo).

## Decision / recommendation
**Option 1.** Layout and details: [repository-strategy.md](../architecture/repository-strategy.md).
Contract: backend OpenAPI schema is committed; `packages/api-client` generates TypeScript types; CI fails on drift.
One product version per release artifact. Tooling approvals (pnpm, uv, openapi-typescript, import-linter, ruff, pytest)
happen with the Phase 1 plan. Repository hosting and CI platform are undecided (DR-23).

## Consequences
- Atomic API+client changes; one set of docs; one release version.
- Mixed toolchains in one tree; path-scoped CI needed.
- Mobile store releases are decoupled from server releases by an enforced API compatibility range.

## Risks
Clone/CI growth; toolchain confusion. Mitigations in the strategy document.

## Related
ADR-002, ADR-003, ADR-010.

## Revision history
- 2026-12-10 (review): pnpm pinned at the installed 9.15.4 (no upgrade needed); `openapi-typescript` declares TypeScript ^5 only, so the generator is chosen in the P1-A spike (openapi-typescript, @hey-api/openapi-ts or orval). Status unchanged (PROPOSED).
