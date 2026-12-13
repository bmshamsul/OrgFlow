# P1-J report: cross-client tests and CI consolidation

Date: 2026-12-12. Branch: `feature/orgflow-phase1-p1j` (stacked on P1-H, PR #13; none merged). Gate: **G1**. Evidence folder: `evidence/P1-J/` (transcripts as `.txt` because `*.log` is gitignored; three screenshots).

## 0. Assumption to confirm
The card says P1-J cannot start while P1-H and P1-I are unapproved. Neither has its G2 approval yet. I started under the PO's authorization of 2026-12-11 for all remaining milestones, with the gate approvals left to the comprehensive Phase 1 review. If you want P1-J held until G2 for P1-H and P1-I, nothing here is merged and it can wait.

## 1. Scope delivered (against card P1-J)
| Card item | Result |
|---|---|
| CI (DR-23) or documented local pipeline | DR-23 is open, so a **documented local pipeline**: `scripts/ci.sh`. No workflow file, no runner, no credentials. |
| Path-scoped jobs | Jobs: lint, typecheck, boundaries, authz, backend, web, mobile, contract, security, lockfiles, e2e-web (opt-in). Scoped by what changed against `--base` (default `origin/main`). Checked: a docs-only change ran lint, security and lockfiles; a web-only change added typecheck and web. Root config changes or `--all` run everything. |
| Contract-drift check, authorization matrix and module meta-tests in the required set | `contract` job; `authz` job (`test_authz_matrix`, `test_routes`, `test_registry`, `test_gates`, `test_module_config`) runs before the full backend job so a failure is named. |
| Static security tools | `security` job: bandit, pip-audit, audit policy with waiver file, secret scan; plus lint's `dangerouslySetInnerHTML` ban. |
| Seeded performance test (500 employees, two years of audit data) | `scripts/perf.sh`, results in section 3. |
| Cross-client E2E | `scripts/e2e-cross.sh`, section 4. |
| Flake review | section 5. |
| Test inventory mapped to the testing strategy | section 6. |
| Deliberate breaks fail each gate | `scripts/gate-proofs.sh`, section 2. |

## 2. Verification (2026-12-12)
| Command | Result |
|---|---|
| Fresh clone of the branch, `make setup && make test-all` | exit 0 in **50 s**: lint, typecheck, boundaries (3 kept), backend **665**, web 20, mobile 51, contract check, audit policy, secret scan, lockfiles (`evidence/P1-J/fresh-clone-test-all.txt`) |
| `make e2e-web` in that fresh clone | 11 passed |
| `scripts/ci.sh --all` | every job passed (`ci-all.txt`) |
| `scripts/gate-proofs.sh` | **7 of 7 breaks caught**, each for the expected reason, working tree restored (`gate-proofs.txt`) |
| `scripts/e2e-cross.sh` (emulator `Medium_Phone_API_37.0`) | exit 0 (`cross-client-e2e.txt`) |

Gate proofs (each break is applied to the tree, the gate is run, the tree is restored):
| Break | Gate output |
|---|---|
| route without a declaration | `SystemCheckError` from `manage.py check` |
| contract drift | `contract check FAILED: OpenAPI schema drift` |
| module imports another module's model | import-linter: "Code outside a module imports only that module's interface BROKEN" |
| planted secret (AWS key shape) | `possible AWS access key id` |
| web type error | `error TS2322` |
| `dangerouslySetInnerHTML` | ESLint `no-restricted-syntax` |
| route missing from the authorization matrix and route tests | `RouteDeclarationError` |

The dependency-audit gate (high/critical fail unless waived) is proved by the 49 tests in `tests/test_audit_policy.py`, which run in every backend job. These are local breaks on the working tree, not pull requests, because no CI host exists yet.

## 3. Performance (`evidence/P1-J/perf-report.md`)
Dataset: 500 employees, 120,519 audit entries over two years, runtime database role, 60 runs per call after warm-up. Target (architecture-overview.md): **p95 < 500 ms** for typical list and detail calls on a 2 vCPU / 4 GB VPS.

All 17 measured calls are under the target. The slowest p95 values: roles list 30.5 ms (one 124 ms outlier in 60 runs), audit feed newest 50 10.6 ms (one 57 ms outlier), employee search 12.4 ms. Audit feed 40 pages deep: p95 4.4 ms (the cursor stays fast). A failed login takes about 30 ms (Argon2, by design).

Limits of this measurement: it runs on the development Mac, in process (no network, no nginx, no gunicorn), against PostgreSQL on the same machine. It shows large headroom, not a VPS result. P1-K repeats the run on the Ubuntu VM. The payroll run named in the testing strategy does not exist in Phase 1.

## 4. Cross-client E2E
One backend, Playwright for the web and Maestro for the Android emulator, one throwaway database `orgflow_e2e_cross`:
1. Android: the user signs in; employee `XCROSS01` does not exist ("No employees found.").
2. Web: an operator creates `XCROSS01`; the same user also signs in on the web.
3. Android: after reopening the app, the directory shows `XCROSS01` and its detail (screenshot `cross-android-sees-web-employee.png`).
4. Web: the operator deactivates the user. The user's existing web session is sent to sign-in with "Your session has ended".
5. Android: the app returns to sign-in with the same notice (screenshot `cross-android-session-ended.png`).

The Android part needs an emulator, so it is run by hand, not in `ci.sh`. The raw Maestro output contains the throwaway passphrase of that run, so only the screenshots are kept.

## 5. Flake review
Three consecutive `make e2e-web` runs: 11 of 11 each time (10.1 to 11.1 s). Five consecutive web unit runs: 20 of 20. Backend suite: three full runs during this milestone, all green. One race was found and fixed in my own tests (navigating before sign-in had finished). No test uses retries.

## 6. Test inventory against the testing strategy (section 2)
| Layer | Tests | Where |
|---|---|---|
| Unit | uuid7 13, config 26, skeleton 17, pagination 2, errors 7 | `backend/tests` |
| Integration and API | people 20, organization 20, audit 25, auth (accounts 20, web 18, mobile 12), authorization 33, authz API 18, system 4, logging 7 | `backend/tests` |
| Permission matrix | 285 (every route: anonymous, no permission, wrong scope, in scope with audit, deactivated, module disabled) | `test_authz_matrix.py` |
| Module availability | gates 19, module config 29, registry 17, routes 5 | `backend/tests` |
| Contract | script tests 8, plus the `contract` job | `test_check_contract_script.py`, `scripts/check_contract.sh` |
| Query counts (strategy section 10) | 11 list endpoints, count unchanged when data grows | `test_query_counts.py` (new) |
| Security tooling | audit policy 49; bandit, pip-audit, secret scan, lint rules | `security` job |
| Web component | 20 | `web/src/App.test.tsx` |
| Web E2E with axe | 11 journeys, 14 screens checked | `web/e2e/journeys.spec.ts` |
| Mobile unit and component | 51 | `mobile/__tests__` |
| Android E2E | 3 flows | `mobile/e2e` |
| Cross-client | 5 steps | `scripts/e2e-cross.sh` |
| Performance | 17 timed calls | `scripts/perf.sh` |
| Install, upgrade, backup and restore | not yet | P1-K |

Not covered, from the strategy: backend coverage target (85%) and the OWASP ZAP baseline. Coverage needs `pytest-cov`, a new dependency, so it is a **PO decision**. ZAP needs a deployed server and is a pre-release step (P1-K).

## 7. Defects found and fixed
Query-count tests found N+1 queries: the employee list ran one extra query per row for the linked user, the role list two per role (grants, holders), the role-assignment list one per assignment (targets). Fixed with one bulk query or a prefetch per page (`page()` gained a `prepare` hook); responses are unchanged and the schema is unchanged.

## 8. Open issues and decisions (PO)
1. Confirm starting P1-J before the G2 approvals of P1-H and P1-I (section 0).
2. DR-23: where CI runs. Until then `scripts/ci.sh` is the pipeline; a hosted workflow can call the same script.
3. Add `pytest-cov` for the 85% target (new dependency)?
4. Expo patch updates, organization-name exposure on `/system/info`, DR-43, the Ubuntu 24.04 VM for P1-K, the earlier branch-protection items; the 2027-01-11 review date is still "PROPOSED by Kiro, needs PO confirmation".
5. Next: P1-K (installation and operations validation), which needs the VM and DR-43.

## 9. Memory/docs updated
AGENTS.md commands; plan status table; this report and evidence; `.kiro/memory/`.

## 10. PO approval
(written by the PO only)
