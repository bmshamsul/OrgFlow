# Git Workflow

Status: PROPOSED. Repository hosting and CI platform undecided (DR-23).

## Branching
- `main`: always releasable; protected (no direct pushes; PR + review + green checks).
- Short-lived branches from `main`: `feat/<area>-<short-desc>`, `fix/<area>-<short-desc>`, `docs/<desc>`, `chore/<desc>`.
- Release tags on `main`: `vMAJOR.MINOR.PATCH`. Hotfix for a deployed release: branch from the tag, tag a patch release, merge back.
- No long-lived feature branches; split work behind module/feature flags if needed (module state is a natural flag).
- Rebase onto `main` before merge or use squash merge. History is not rewritten once shared.
- Force-push only to your own unshared branch; never to `main`; destructive git commands require explicit confirmation.

## Commits
Conventional Commits:
```
<type>(<scope>): <summary in imperative, <= 72 chars>

<body: what and why, wrap at 100>
<footer: refs, BREAKING CHANGE:>
```
Types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `build`, `ci`, `perf`, `security`.
Scope = module key or area (`payroll`, `accounts`, `web`, `mobile`, `deploy`, `docs`).
Examples: `feat(modules): block disabled module routes at API gate`, `fix(leave): lock balance row on approval`.
One logical change per commit. No secrets or generated noise.

## Pull requests
- Small, focused, linked to a backlog item/ADR.
- Template: summary, what changed, how tested (real output), screenshots for UI, security checklist (coding standards section 11), docs/memory updated, migration notes, decision-register impact.
- Required: green CI (lint, type, tests, contract check), one approving review, no unresolved comments.
- Changes touching architecture, auth, permissions or payroll need PO-designated reviewer.
- ADR changes only by PO approval for status ACCEPTED.

## Code review expectations
Review within one working day; comment on behavior and risk first, style second; verify tests actually test the
change; verify module gates and permission declarations on new endpoints.

## Release process
1. Freeze `main`, update CHANGELOG, bump version.
2. CI builds the release artifact (backend + web dist + deploy templates + checksums); mobile builds produced separately.
3. Run install and upgrade tests on clean VM; backup/restore check.
4. Tag, publish artifact to the internal distribution location (DR-22), publish release notes (including supported PG version, migration notes, minimum mobile app version).

## Repository hygiene
- `.gitignore` excludes env files, keys, build output, media, backups.
- Secret scanning pre-commit hook (`gitleaks` or equivalent; approve in Phase 1).
- Large binary files not committed.
- Documentation and `.kiro/memory/` updated in the same PR as the change they describe.
