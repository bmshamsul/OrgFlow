# ADR-002: Web frontend technology

Status: PROPOSED
Date: 2026-12-10

## Context
The web client is an authenticated, internal, form- and table-heavy application. There are no public, SEO-driven
pages. All data comes from the REST API. The server is operated manually by administrators per client.

## Problem
Select the web framework and build/deploy model. The PO proposed Next.js + TypeScript + React.

## Options considered
1. Next.js (server mode).
2. Next.js with static export (no server features).
3. React + TypeScript SPA built with Vite, served statically by nginx.
4. Other frameworks (Vue, Svelte, Angular).

## Decision / recommendation
**Option 3.** React + TypeScript SPA (Vite), TanStack Query for server state, React Router or TanStack Router
(chosen in Phase 1), static files served by nginx. This deviates from the PO's candidate; it needs explicit approval
(DR-01). If the PO prefers Next.js, choose option 2 and treat server features (route handlers, server actions, SSR
with cookies) as forbidden so authorization stays in Django.

## Consequences
- No Node.js process on client servers; deployment is a directory copy.
- One authorization authority (Django).
- No SSR; initial load is client-rendered (acceptable for an internal app).
- Shares TypeScript, React skills and generated API types with the mobile app.

## Risks
| Risk | Mitigation |
|---|---|
| PO or team strongly prefers Next.js | Option 2 retains most skills; decision recorded in DR-01. |
| New major tool versions cause friction | Verified 2026-12-10: TypeScript 7 is excluded (typescript-eslint peer `<6.1.0`, Expo pins ~6.0.3); pin TypeScript ~6.0.3, React 19.3.0, Vite 8.4.x with plugin-react 6 (technology-evaluation.md section 2a). |
| Large bundle | Route-level code splitting; budget checked in CI. |

## Related
ADR-006, ADR-010, technology-evaluation section 5.

## Revision history
- 2026-12-10 (review): version pins added (TypeScript ~6.0.3, React 19.3.0, Vite 8.4.x). Recommendation unchanged; still awaiting DR-01. Status unchanged (PROPOSED).
- 2026-12-10: the PO approved DR-01 (Vite SPA) and DR-34 (toolchain pins) in the decision register. The ADR status is unchanged (PROPOSED); only the PO marks it ACCEPTED.
