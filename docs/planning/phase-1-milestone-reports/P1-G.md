# P1-G report: Module and feature configuration

Date: 2026-12-12. Branch: `feature/orgflow-phase1-p1g` (stacked on P1-F, PR #10; none merged). Gate: **G2** (PO sees toggling and the resulting API behavior; `scripts/demo-modules.sh`).

## 1. Scope delivered (against card P1-G)
| Card item | Result |
|---|---|
| `ModuleState`/`FeatureState` tables and DB state provider (test provider kept for tests) | Done, plus `StateVersion` (one row, version token). Migrations `modules.0002`, `0003` (data: creates the row). The runtime uses `DatabaseModuleStateProvider`; tests use the in-memory provider where they set state directly. |
| Enable/disable services with dependency validation (BR-14..BR-18) and reasons for the UI | `services.set_module` / `set_feature`; reasons in `module_blockers` / `feature_blockers`, returned in `GET /modules` and in 409 error details. Platform and core cannot change (BR-13); disabling keeps data and feature settings (BR-16); jobs and events of disabled modules are skipped (BR-17); every change audited (BR-18). |
| Versioned cache invalidation across workers | Snapshot per process revalidated against the token every `ORGFLOW_MODULE_STATE_TTL_SECONDS` (default 2 s, new validated setting); this process refreshes on commit. No Redis. |
| Consumer gate wired for platform services (demonstrated with `dummy_platform`) | Consumer gate reads the database state (test). |
| Admin API | `GET /modules`, `POST /modules/{key}/enable|disable`, `POST /features/{key}/enable|disable`, permission `modules.config.manage` (organization-only). |
| `/me` with enabled modules/features and effective permissions with scopes | Done, plus roles, organization basics (name, timezone, language, currency, weekly off days) and the minimum app version (api-standards.md 12). |
| Audit of every toggle | `module.enable/disable`, `feature.enable/disable`, severity `security`. |
| Production manifests carry the real module list as metadata; only Phase 1 modules have behavior | The 14 optional business modules (hr, attendance, leave, payroll, requisitions, tasks, projects, finance, sales, announcements, messaging, documents, calendar, forms) are registered with their hard and soft dependencies and features from module-architecture.md 2, **no permissions**, and `available=False`: listed, not enableable ("not available in this release"). Payroll requires only `people`; Attendance is one of its soft dependencies. |

Additional: in-process domain events (`publish`/`subscribe`, after commit; disabled subscribers skipped) so the event gate exists (module-architecture.md 4); registry rules for events and availability; dummy module `dummy_c` (requires `dummy_a`) and a soft dependency `dummy_b → dummy_a` for the rule tests.

**Defect found and fixed during the two-worker demonstration:** a toggle request handled by a worker whose snapshot was still within the TTL decided on that stale snapshot ("Dummy A is already disabled"). Toggle decisions now lock the version row and read the committed state. Regression test `test_toggle_decisions_ignore_a_stale_cached_snapshot` (fails without the fix, passes with it).

## 2. Verification (2026-12-12)
| Command | Result |
|---|---|
| `make test-all` | exit 0: ruff/prettier clean; mypy "no issues found in 195 source files"; import-linter 3 kept; `makemigrations --check` clean; **backend 652 passed**; web 3; mobile 4; contract check passed (schema and client regenerated); bandit, pip-audit, audit policy, secret scan clean; lockfiles reproduce |
| `make e2e-web` / `make pre-commit` | 1 passed / 5 of 5 |
| `scripts/demo-modules.sh orgflow_demo_p1g2` (gunicorn, **2 workers**, TTL 2 s) | below |

```
before enabling (dummy_a off):  12 403;
POST /modules/dummy_a/enable -> 200 enabled=True
POST /modules/dummy_c/enable -> 200 (dummy_c requires dummy_a, now on)
POST /modules/dummy_a/disable -> 409 DEPENDENCY_VIOLATION: Dummy C (dummy_c) requires it.
after the TTL (2s), dummy_a on:  12 200;
after disabling again:  12 403;
requests to /t/a/items were served by 2 distinct worker processes: <71726> <71727>
audit: [('module.enable', 'dummy_a'), ('module.enable', 'dummy_c'), ('module.disable', 'dummy_c'), ('module.disable', 'dummy_a')]
```
The demo uses the test settings that add the dummy modules, because no optional module has behavior in Phase 1.

## 3. Tests against testing-strategy.md section 4 (29 new in `test_module_config.py`; matrix extended)
| Item | Evidence |
|---|---|
| 1 meta-test | route meta-test and matrix (`test_matrix_covers_every_route`, now including the module routes); jobs and handlers declare their module by decorator |
| 2 per-module disabled: list, detail, create, update, action, download; feature disabled | `test_every_route_shape_is_blocked_...`, `test_disabled_feature_while_module_is_on` |
| 3 direct URL and API, administrator blocked | `test_session_and_csrf_clients_are_blocked_identically`, `test_administrator_is_blocked_like_everyone_else` |
| 4 background work, events | `test_job_and_service_gates_follow_database_state`, `test_event_handlers_of_a_disabled_module_are_skipped` |
| 5 isolation (each alone, all) | `test_isolation_each_module_disabled_alone_and_all` (5 cases) |
| 6 dependency rules, soft dependency (payroll-style toy) | `test_hard_dependency_rules`, `test_soft_dependency_never_blocks`, `test_feature_dependencies`, `test_core_platform_and_unavailable_modules_cannot_change` |
| 7 payroll without attendance | Not applicable in Phase 1 (payroll is Phase 3); the manifest test asserts payroll requires only `people` |
| 8 re-enable restores access | `test_disabling_keeps_state_and_reenabling_restores_access` (settings kept; no optional module has data in Phase 1) |
| 9 notifications for disabled modules | Not applicable (notifications are Phase 2); `notifications.push` toggle tested |
| 10 cache across processes within the TTL | `test_change_is_visible_to_another_process_within_the_ttl` (subprocess, TTL 1 s) and the two-worker demo |
| 11 consumer gate | `test_consumer_gate_follows_database_state`, `test_notifications_push_is_configurable_through_the_api` |
| 12 platform services available with all optional modules off | `test_application_works_with_every_optional_module_disabled` |
Security: availability and permission independent (`test_permission_without_availability_is_insufficient`, `test_availability_without_permission_is_insufficient`); only `modules.config.manage` may toggle (`test_only_modules_config_manage_can_toggle`); audit severity (`test_api_toggle_returns_reasons_and_audits`).

## 4. Exit criteria
| Criterion | Status |
|---|---|
| Acceptance criterion 6 of plan section 9 met with evidence | Met for everything that exists in Phase 1: toggling by the Organization Manager (Administrator holds `modules.config.manage`), dependency rules, `MODULE_DISABLED`/`FEATURE_DISABLED` for API and direct URL regardless of permissions, service/job/event/consumer gates proven with the dummy modules, enabling one module never enables another (isolation tests), re-enabling restores access |
| `makemigrations --check` clean | Met |

## 5. Open issues and decisions
1. **PO decision:** the 14 optional modules are listed but cannot be enabled in Phase 1 (`available=False`). The alternative is to let organizations pre-enable modules that have no behavior yet. Kiro recommends keeping them unavailable until each module is built.
2. Scratch databases from demos remain: `orgflow_demo_p1g`, `orgflow_demo_p1g2` (and the earlier ones listed in P1-F).
3. Next: P1-I (Android). DR-06 is approved (shared app with server URL); whether the organization display name may appear on `/system/info` is still open, so the connection screen shows the host name.

## 6. Memory/docs updated
`modules/README.md`; AGENTS.md commands; plan status; this report; `.kiro/memory/`.

## 7. PO approval
(written by the PO only)
