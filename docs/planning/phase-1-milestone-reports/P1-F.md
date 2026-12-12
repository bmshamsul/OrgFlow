# P1-F report: Roles, permissions, authorization engine and HTTP APIs

Date: 2026-12-12. Branch: `feature/orgflow-phase1-p1f` (stacked on P1-E, PR #9; none merged). Decisions: DR-10 a to f and DR-36 approved as recommended on 2026-12-12 (decision-register.md Part H). Sub-gates: **F.1** committed as `5fa4005` before any HTTP work; **F.2** in the following commit. Both gates are **G2** (PO review with example roles).

## 1. Scope delivered
### F.1 Authorization engine
| Card item | Result |
|---|---|
| Permission registry sync from manifests | `sync_permissions` on every migrate: creates or updates rows, retires rows of removed permissions, **creates no grant**. |
| `Role`, `RolePermission` (scope), `UserRole`, `RoleAssignmentTarget` | Done with constraints (unique role name case-insensitive, unique grant, scope check, target kind check, unique targets). |
| Scope resolver (authorization-model.md 2 to 4) | `authorization.resolve` returns a `ScopeSet`; union (10a), sub-departments in implicit and target ranges (10b), targets bound to their assignment and replacing the implicit range (10c), transitive reports (10e); module gate first; inactive roles, removed assignments, deactivated users, inactive target departments give nothing; per-request cache. |
| Scope-aware selector helpers and DRF permission class | `ScopeSet.employee_q()` / `user_q()` / `contains_*`; `ScopePermissionChecker` installed into the API gate at startup (replaces the P1-B deny-all checker). |
| Administrator limited to the installation-management baseline | `baseline.py` (27 permissions, 6a.2, f1 approved, f2: `accounts.role.grant_sensitive` included); re-seeded exactly on migrate; cannot be edited, renamed, deactivated or deleted. |
| `category` and `sensitive`, management-list check | Manifests mark the 27 baseline permissions `management`; startup fails if a `management` permission is not on the reviewed list or is also sensitive. |
| No-self-assignment, last-administrator and sensitive-grant rules | Done (see section 5); plus organization-only permissions cannot be granted at narrower scopes, and privileged permissions can be granted only by their holders. |
| Audit events (section 7) | `role.create/update/deactivate/reactivate/delete`, `role_assignment.add/remove`, `role_assignment_target.add/remove`, `user.activate/deactivate/link_employee`, `session.revoke_all`; role edits record grants added/removed and affected users; security severity for sensitive grants, the Administrator role, administrator deactivation and denied self-assignment. |
| Effective-access preview service | `GET /users/{id}/effective-access?permission=` returns the same `ScopeSet` the enforcement computes. |
| Default seed roles (names agreed with the PO using real examples) | **Not created.** Only the Administrator system role exists. The PO's G2 review at F.1 is where example roles are agreed; until then no role is invented. |

### F.2 HTTP exposure (61 operations, all declared; `manage.py show_authorization_matrix`)
Organization profile and settings; departments and branches (list, create, detail, update, deactivate, reactivate); employees (list with search, filters and ordering; create; detail; update; transfer; deactivate; reactivate); users (list, create with one-time password, detail, update, deactivate, activate, reset-password, link-employee, revoke-sessions, effective-access); permissions; roles (CRUD, deactivate, reactivate); role assignments and targets; `GET /sensitive-access`; audit log and login history as cursor feeds; **bootstrap command** `bootstrap_organization` (DR-36, f3: Administrator role only).
Supporting changes: per-method access declarations (`access = {"GET": ..., "PATCH": ...}`) in the route framework; unknown query parameters return `400 INVALID_FILTER`; the root URLconf may include module `urls` (boundary contract updated); `organization.deactivate_department` asks for confirmation while access targets point at the department (authorization-model.md 6).

Scope choices made within the approved model, for PO review at G2:
1. Department and branch **structure** (names, tree) is visible to every signed-in user, with inactive ones visible only to managers. Directory data about people is permission- and scope-filtered.
2. The organization profile needs `organization.profile.view`; changing settings fields also needs `organization.settings.manage`.
3. Narrower-scope holders of `accounts.user.create` must link the new account to an employee in their range.
4. The linked `user_id` appears in employee responses only for holders of `accounts.user.view` at organization scope (audience-specific field).
5. Audit log and login history are organization-scope permissions (on the organization-only list).

## 2. Verification commands run (2026-12-12)
| Command | Result |
|---|---|
| `make test-all` | exit 0: ruff/prettier clean; mypy "no issues found in 152 source files"; import-linter 3 contracts kept; `makemigrations --check` clean; **backend 598 passed**; web 3; mobile 4; contract check passed (schema and client regenerated, zero warnings); bandit, pip-audit, audit policy, secret scan clean; lockfiles reproduce (no dependency change) |
| `manage.py show_authorization_matrix` | 61 route × method lines with module, feature and access (listed in the PR) |
| `scripts/demo-admin.sh orgflow_demo_p1f2` (scratch database; output below) | as expected |

```
Organization 'Demo Org' created. ; second run: CommandError: The installation is not empty; nothing was changed.
admin-token -> 200 ; blocked-before-change -> 403 PASSWORD_CHANGE_REQUIRED ; change-password -> 200
dept-sales/dept-ops/branch-hq/emp-lead/emp-ops/user-sara -> 201
role -> 201 ; assign -> 201 ; self-assign -> 403 PERMISSION_DENIED
sara sees: ['S1'] ; sara-sees-omar -> 404 NOT_FOUND ; sara-users -> 403 PERMISSION_DENIED
effective scope (counts): {'all': False, 'own_account': False, 'employee_ids': 0, 'department_ids': 1, 'branch_ids': 0}
security entries: [('role_assignment.add', 'denied'), ('role_assignment.add', 'ok')]
admin-role-edit -> 403 PERMISSION_DENIED ; deactivate-last-admin -> 409 DEPENDENCY_VIOLATION
```
Scratch databases left on the development machine (Kiro does not drop databases without confirmation): `orgflow_demo_p1f`, `orgflow_demo_p1f2`, and `orgflow_p1d_seed` from P1-D.

## 3. Automated tests (309 new: `test_authorization` 33, `test_authz_api` 16, `test_authz_matrix` 260)
| authorization-model.md section 9 | Where |
|---|---|
| 1 single role per scope | `test_own_scope`, `test_reports_scope_...`, `test_department_scope_*`, `test_branch_scope`, `test_organization_scope` |
| 2 union, order independence (all permutations) | `test_union_example_2_and_order_independence` |
| 3 targets bind to their assignment | `test_targets_bind_to_their_own_assignment` |
| 4 no scope leak | `test_different_permissions_never_leak` |
| 5 user without employee | `test_user_without_employee_...` |
| 6 immediate effect | `test_deactivated_user_inactive_role_removed_assignment_...`, `test_role_removal_takes_effect_on_the_next_request` |
| 7 module disabled | `test_module_disabled_empties_every_scope`; matrix `test_module_disabled` (every gated route) |
| 8 transfer changes the implicit range | `test_transfer_changes_the_implicit_range` |
| 9 list/detail/search/count parity | `test_list_detail_search_and_count_parity` |
| 10 write references | `test_write_references_must_be_in_scope`, `test_user_link_to_out_of_scope_employee_is_rejected`, matrix wrong-scope rows |
| 11 escalation incl. concurrent last-admin | `test_cannot_edit_own_...`, `test_assigning_administrator_...`, `test_last_administrator_...`, `test_concurrent_last_administrator_removal` (two threads, one blocked) |
| 12 Administrator baseline equals the allowlist, no business or sensitive | `test_administrator_role_equals_the_baseline_exactly`, `test_administrator_has_no_business_access` |
| 13 audit per event, none on rollback | `test_each_role_event_audits_once_and_rolled_back_changes_none`; matrix asserts an audit entry by the actor for every write route |
| 14 authorization matrix incl. Administrator denied on business routes | `test_authz_matrix.py` (every route: anonymous, no permission, wrong scope, in scope, deactivated, module disabled; the meta-test fails if a route is missing); `test_administrator_is_denied_on_business_routes` |
| 15 preview uses the enforcement path | `test_effective_access_endpoint_uses_the_enforcement_resolver` |
| 16 new permissions change no grant (snapshot) | `test_new_module_permissions_change_no_grant` |
| 17 bootstrap administrator has no business access; idempotent refusal | `test_bootstrap_creates_...`, `test_bootstrap_refuses_on_a_non_empty_installation` |
| 18 sensitive grant control | `test_sensitive_grants_need_grant_sensitive` |
| 19 no self-assignment, audited | `test_cannot_edit_own_...`, `test_self_assignment_is_refused_and_audited_through_the_api` |
| 20 union with a business role | `test_second_admin_assigns_business_role_union_and_removal` |
| 21 baseline edit protection | `test_system_role_cannot_be_edited_...`, `test_system_role_is_protected_through_the_api` |
| 22 sensitive-access report | `test_users_holding_sensitive_permissions`, `test_sensitive_access_report` |
| 23 management-list registry check | `test_management_permission_must_be_on_the_reviewed_list`, `test_startup_fails_with_a_bad_management_permission` |
P1-E deferrals now covered: role removal takes effect immediately; deactivation of the last administrator blocked (service, API and concurrency).
Sensitive-field omission by role: the only audience-specific field so far is the linked `user_id` (`test_linked_user_field_is_only_shown_to_account_managers`); sensitive HR and payroll fields arrive with their modules.

## 4. Security requirements
| Requirement | Evidence |
|---|---|
| Out-of-scope returns 404 | matrix `test_wrong_scope` (every record route), parity test |
| Serializers list writable fields | services reject unknown fields (`UNKNOWN_FIELD`); views pass only the request body to services that whitelist fields |
| Role administration organization-scope only | `require_org` in every role command; organization-only permission list; test |
| Administrator baseline immutable, installation management only | baseline tests; API protection test |
| Sensitive permissions never granted automatically; sensitive grants audited at security severity | snapshot test; sensitive grant test |
| Denied sensitive access logged to the security log with rate limiting | `authorization.log_sensitive_denial` (once a minute per user and permission) |

## 5. Exit criteria
| Criterion | Status |
|---|---|
| F.1: resolver and rule tests pass before any HTTP work | Met (`5fa4005`, 322 tests, before F.2) |
| F.2: matrix test green and complete (meta-test fails on a missing route) | Met (`test_matrix_covers_every_route`) |
| No route without permission declaration | Met (route enforcement plus matrix) |
| Audit entries verified for every administrative operation | Met (matrix in-scope rows assert actor-attributed entries for every write) |

## 6. Open issues and decisions for the PO (G2)
1. **Example roles**: the card asks for default seed roles named with the PO using real examples. Proposal for review (not created): *Employee* (`people.employee.view: own`), *Line Manager* (`people.employee.view: reports`), *Department Head* (`people.employee.view: department`), *HR Officer* (directory view, create, update, transfer at organization scope). Please confirm, rename or replace.
2. The five scope choices in section 1 (structure visible to all signed-in users, and so on).
3. A department head whose employee is deactivated stays as `head_id` (carried over from P1-D).

## 7. Memory/docs updated
`accounts/README.md` (authorization, endpoints, bootstrap); AGENTS.md commands; plan status; this report; `.kiro/memory/`.

## 8. PO approval
(written by the PO only)
