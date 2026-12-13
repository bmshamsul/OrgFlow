# P1-D report: Organization and people domain layer

Date: 2026-12-12. Branch: `feature/orgflow-phase1-p1d` (stacked on P1-C, PR #7, on P1-B, PR #6; none merged). Decisions: DR-12, DR-20, DR-21, DR-11 approved as recommended on 2026-12-12 (decision-register.md Part H).

## 1. Scope delivered (against card P1-D)
| Card item | Result | Where |
|---|---|---|
| `Organization` singleton with settings per DR-12 | Done. Unique `singleton` column plus check constraint. Profile (name, legal name, email, phone, address, website) and settings (country, base currency, IANA timezone, language, weekly off days), all organization-configurable; English is the only supported language in Phase 1. No client values are hard-coded. | `organization/models.py`, `services.py` |
| `Department` tree (acyclic, sibling-unique names, head) | Done. Service check plus a database trigger (with an advisory lock against concurrent moves); names unique case-insensitively among active siblings, roots included (`nulls_distinct=False`); head must be an active employee. | migrations `organization.0001`–`0003` |
| `Branch` | Done; names unique among active branches; codes unique. | |
| `Employee` (code, name, contact, primary department/branch, manager, status) | Done, plus job title and joined/left dates. Case-insensitive unique code; check constraint "active needs department and branch"; manager not self and acyclic (service plus trigger). | `people/models.py`, migrations `people.0001`–`0002` |
| Hierarchy queries (`reports_of`, transitive) | Done: `reports_of` (direct or transitive, one recursive query, inactive subtrees skipped unless asked), `manager_chain`, `direct_reports`; department `subtree_ids` and `ancestor_ids`. | `people/selectors.py`, `organization/selectors.py` |
| Deactivation rules (BR-33) | Done: employee with active direct reports refused unless a replacement manager is given (each move audited); department with active employees or active sub-departments refused; branch with active employees refused. Reactivation for all three. | services |
| `EmployeeAssignment` only if DR-21 approves | Not built (DR-21 option a). | |
| Seed/synthetic data command | `seed_demo_data` (development/test only, empty database only, deterministic). | `people/management/commands/seed_demo_data.py` |
| Transfer | `transfer_employee` changes primary department/branch, audited with before and after. Placement changes only through it. | |

Choices made within the approved decisions (no scope change): reactivation services (the card names deactivation only; reactivation is needed to undo it without editing data); action codes `organization.create`, `department.reactivate`, `branch.reactivate`, `employee.reactivate` added to the catalogue; error codes `STATE_INVALID` and `DEPENDENCY_VIOLATION` (from api-standards.md 9) added as domain exceptions; unknown fields (for example `tenant_id`) are rejected by the services.

## 2. Verification commands run (2026-12-12)
| Command | Result |
|---|---|
| `make test-all` | exit 0: ruff/prettier clean; mypy "no issues found in 106 source files"; import-linter 3 contracts kept (people and organization use each other only through `interface`); `makemigrations --check` clean; **backend 231 passed**; web 3; mobile 4; contract check passed; bandit, pip-audit, audit policy, secret scan clean; lockfiles reproduce |
| `make migrate` (orgflow_dev) | `organization.0001_organization_structure`, `people.0001_employee`, `organization.0002_department_head`, `organization.0003_department_cycle_trigger`, `people.0002_manager_cycle_trigger` applied |
| `seed_demo_data` on the throwaway test database `orgflow_p1d_seed` (`ORGFLOW_ENV=test`) | "Created 14 departments, 4 branches, 500 employees." in 0.84 s; 519 audit entries |
| `EXPLAIN (ANALYZE, BUFFERS)` of the transitive `reports_of` query for the top manager on the seeded set | 499 rows; index scan on `idx_employee_manager` for the anchor, hash join per level; **Execution Time: 2.088 ms**, shared hits 50 |

**Documented performance target:** transitive reports of any employee in a 500-employee installation under 50 ms on the development machine. Measured 2.1 ms, met.

## 3. Automated tests (40 new: `test_organization.py` 15, `test_people.py` 25)
Singleton enforced at the database (second insert and `singleton = false` both rejected) and by the service; settings validation; department cycles rejected by the service (self, child, grandchild) and by the database (raw SQL); sibling-unique names and codes; deactivation and reactivation rules for departments, branches and employees; department head rules; unique employee code (case-insensitive); profile validation; active placement required (service and check constraint); manager cycles rejected by service and database; manager must be active; transfer changes placement and audits exact before/after; deactivation with reports requires a valid replacement (cycle-safe) and audits each reassignment; selectors exclude inactive rows unless asked; directory search and filters including sub-departments; **500-employee fixture** via the seed command with hierarchy assertions (direct 6, transitive 499, chain to the top, leaf has none, inactive skipped) and **query-count assertions** (`reports_of`, `manager_chain`: 1 query; directory page of 100 with department, branch and manager: 1 query); seed refuses in production and on a non-empty database; audit entry per write (checked in the tests above).

## 4. Security requirements
| Requirement | Evidence |
|---|---|
| No FK from optional modules (none exist) | Only core-to-core FKs: people → organization, organization → people (head) |
| Audit on every write | Every service writes an audit entry; tests assert actions and changes |
| Constraints at DB level | Singleton, check and unique constraints, two cycle triggers; raw-SQL tests |
| No `tenant_id` | `grep -R tenant_id backend` finds only the test that the services reject it |

## 5. Exit criteria
| Criterion | Status |
|---|---|
| Constraint and service tests pass | Met |
| Hierarchy query performance noted against a documented target | Met: 2.1 ms vs 50 ms target |
| Domain exposed only through `interface.py` | Met: `module-interfaces` import contract kept |

## 6. Open issues
1. Deactivating an employee who is the head of an active department leaves the head reference in place (the documents give no rule). Proposed handling for P1-F: show it in the department view and require a new head on the next department edit; not implemented without a PO rule.
2. The throwaway database `orgflow_p1d_seed` remains on the development machine (Kiro does not drop databases without confirmation); remove it with `dropdb orgflow_p1d_seed` if wanted.
3. Next: P1-E (accounts and authentication); its decisions DR-05 and DR-18 are approved.

## 7. Memory/docs updated
Module READMEs (`organization`, `people`); AGENTS.md commands; plan status; this report; `.kiro/memory/`.

## 8. PO approval
(written by the PO only)
