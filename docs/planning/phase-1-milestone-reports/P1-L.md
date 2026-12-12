# P1-L report: Phase 1 review and completion

Date: 2026-12-12. Branch: `feature/orgflow-phase1-p1l` (stacked on P1-K, PR #15; none merged). Gate: **G2** and the PO's explicit start of Phase 2 planning. Evidence: `evidence/P1-L/`. Companion document: [phase-1-security-review.md](../phase-1-security-review.md).

## 1. Conclusion
**Phase 1 is not ready for sign-off.** Eleven of the 13 acceptance criteria are met with evidence, one is met with a stated gap (item 3) and **one is not met: item 11 (install verified on a clean Ubuntu 24.04 VM)**. Item 12 (independent review) is partly done: three reviewer agents found one High and it is fixed, no High is open, but the human reviewer has not reviewed and the VM-dependent parts could not be reviewed. Everything built is on stacked pull requests; nothing is merged into `main`.

## 2. Acceptance matrix (plan section 9)
| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | A clean checkout builds and passes all tests with the documented commands | **Met** | Fresh clone of `f540c14`: `make setup && make test-all` exit 0 in 48 s: backend **685**, web **20**, mobile **52**, boundaries 3 kept, contract check, audit policy, secret scan, lockfiles; `make e2e-web` 11 passed (`evidence/P1-L/fresh-clone-test-all.txt`). `scripts/ci.sh --all`: every job passed (`ci-all.txt`). |
| 2 | Administrator signs in and out on web and mobile; deactivation ends the existing web session and mobile token family on the next request; refresh-token reuse revokes the family | **Met** | Web journeys 2 and 8 (`evidence/P1-H/e2e-web.txt`); Maestro smoke and forced re-login flows (`evidence/P1-I/`); **cross-client run** where one deactivation ended both the web session and the Android session (`evidence/P1-J/cross-client-e2e.txt`); backend `test_auth_accounts.py` (deactivation), `test_auth_mobile.py` (rotation, reuse revokes the family). |
| 3 | Organization profile, departments, branches and employees: create, edit, deactivate, list, search through API and web; directory and profile viewable on Android | **Met, with a gap** | API: `test_organization.py` (20), `test_people.py` (20), the 285-case matrix. Web: journeys for directory search, create employee (with duplicate code), organization and departments pages checked with axe. Android: directory, detail and profile flows. **Gap:** no web journey creates or edits a department or a branch; those pages are covered by component tests and axe only (P1-H report, section 7). |
| 4 | Scoped roles; union of roles; access targets apply only to their own assignment; a user limited to a department or branch cannot read or write outside it (IDOR and write-reference cases) | **Met** | `test_authorization.py` (33), `test_authz_api.py` (19), matrix (anonymous, no permission, wrong scope, in scope, deactivated, module disabled for every route); journey "create a role and assign it with an access target". The reviewer re-checked scope resolution, list and count parity and write references and found them sound (review section 4). |
| 5 | No privilege escalation; the last administrator cannot be removed or deactivated, including under concurrency | **Met, after fixes** | The review found escalation gaps (Z-01 High, Z-03, Z-04). All three are fixed with tests (`test_privilege_review.py`). The concurrent last-administrator test passes. **Open for the PO:** Z-02 (whether a role manager may grant a permission they do not hold). |
| 6 | Modules and features configurable; dependencies enforced; disabled modules blocked for API and direct URL regardless of permission; dummy modules prove service, job, event and consumer gates; re-enabling restores access | **Met** | `test_gates.py` (19), `test_module_config.py` (29), `test_registry.py` (17); module journey (403 `MODULE_DISABLED`, then 200, then 403 again) using the dummy modules, because no optional module is available in Phase 1 (PO decision). |
| 7 | The route-declaration meta-test fails if a route lacks a declaration (demonstrated) | **Met** | `evidence/P1-L/gate-proofs.txt`: an undeclared route stops `manage.py check`; a route missing from the matrix fails `test_authz_matrix.py` and `test_routes.py`. |
| 8 | Audit of toggles, role and assignment changes, user activation, password resets, CRUD; the app DB role cannot update or delete audit rows; login history shows success and failure | **Met** | Matrix test checks an audit entry per write route; `test_audit.py` connects as the app role and proves UPDATE, DELETE and TRUNCATE fail; `orgflow_verify_install` checks the same privileges on a real installation (rehearsal and backup drill transcripts); login history journey and `test_auth_accounts.py`. |
| 9 | No `tenant_id`, no Docker files, no Redis or Celery | **Met** | `tests/test_product_constraints.py` (3 tests, new). |
| 10 | OpenAPI schema generated, committed, consumed by `api-client`; contract check passes | **Met** | `make test-contract` in every run; web and mobile use the generated client; the gate proof shows drift is caught. |
| 11 | Install verified on a clean Ubuntu 24.04 VM following the deployment guide, including backup/restore and upgrade/rollback rehearsals | **NOT MET** | No VM has been provided. The scripts, templates and documents exist and were rehearsed on a Mac (install, upgrade, rollback, automatic switch-back, nginx with TLS, encrypted backup and restore, failure injection): `evidence/P1-L/rehearse-install.txt`, `drill-backup-restore.txt`. The guide says on its first line that it is not verified on Ubuntu. |
| 12 | Independent security review of authentication, authorization, audit and module gates with no open high-severity finding | **Partly met** | Three reviewer agents; 42 findings; the one High is fixed; no High open; 2 Mediums open with owners (review section 2). **Not done:** the human reviewer chosen by the PO, and the parts that need the VM (review section 5). |
| 13 | Documentation, ADR statuses (PO-controlled), decision register and memory updated; Phase 2 blocking decisions listed | **Met** | Reports P1-A to P1-L, operations guides corrected, finding register extended, risks added to plan section 10, decision register Part I added (proposals only), `.kiro/memory/` updated. No ADR status was changed. Phase 2 blockers: section 5. |

## 3. What Phase 1 contains
Backend: module framework and gates, audit, organization, people, accounts and authentication (web session and mobile tokens), authorization with scopes and access targets, module and feature configuration, 685 tests. Web client: all card screens, 20 component tests, 11 browser journeys with accessibility checks. Android client: server connection, sign-in, session handling, directory, profile; 52 tests and 3 emulator flows. Operations: deploy templates, install verification command, release build, upgrade and rollback, encrypted backup and restore, local pipeline, performance and cross-client tests.

## 4. Verification this milestone
| Command | Result |
|---|---|
| Fresh clone, `make setup && make test-all` | exit 0 (48 s), 685 / 20 / 52 tests |
| `make e2e-web` (fresh clone) | 11 passed |
| `scripts/ci.sh --all` | all jobs passed |
| `scripts/gate-proofs.sh` | 7 of 7 deliberate breaks caught |
| `scripts/rehearse-install.sh`, `scripts/drill-backup-restore.sh` | exit 0 after the review fixes |
| Review fixes | 20 findings fixed or mitigated, each with a test or a rehearsal step |

Not re-run in this milestone: the Android emulator flows and the cross-client run (they need the emulator; last passed in P1-I and P1-J, and only one mobile line changed since: the refresh-failure handling, covered by a unit test).

## 5. Phase 2 readiness and blocking decisions
Decision register Part D: **before Phase 2 starts** DR-03 (background jobs), DR-04, DR-07 (push), DR-08, DR-15 (file storage), DR-27 (attendance details), DR-35 (retention policy). Carried over from Phase 1 and needed first: DR-23 (CI host), DR-43 (installation and support), DR-22 (release distribution and signing), Z-02 and Z-05 (authorization policy), A-08 (temporary password expiry).

Ready to build on: the module registry and gates, the audit service, the authorization resolver with scopes, the generated API client, both client shells, and the test, pipeline and release tooling. Not ready: a background worker (no unit, no queue), file storage, push.

## 6. What I need from the PO
1. **Provide the Ubuntu 24.04 VM and an access arrangement** (no credentials in chat), plus a domain or approval of a documented self-signed lab exception. Without it criterion 11 cannot be met.
2. **Choose the human reviewer** and say when. The review report lists the seven decisions the reviewers raised (Z-02, Z-05, Z-10, A-08, O-04, O-14).
3. Approve or change the open items listed in every milestone report: Expo patch updates, organization-name exposure on `/system/info`, DR-43, `age` as the backup encryption tool, `pytest-cov`, DR-23, the earlier branch-protection items; the 2027-01-11 review date is still "PROPOSED by Kiro, needs PO confirmation".
4. The G2 reviews of P1-H, P1-I and P1-K, and your decision on merging the stack. Pull requests in order: #6 P1-B, #7 P1-C, #8 P1-D, #9 P1-E, #10 P1-F, #11 P1-G, #12 P1-I, #13 P1-H, #14 P1-J, #15 P1-K, then P1-L. Each is based on the one before, so they merge in that order.

## 7. PO approval
(written by the PO only)
