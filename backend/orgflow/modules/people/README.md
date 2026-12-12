# `people` core capability

Purpose: the basic employee directory record (ORG-05) and reporting lines (ORG-06; DR-20 tree with one manager). Placement never grants access (authorization-model.md). Richer HR data is the optional `hr` module. No HTTP API yet (P1-F).

## Interface (`orgflow.modules.people.interface`)
- Commands: `create_employee`, `update_employee` (profile fields and `manager_id`), `transfer_employee` (primary department and/or branch; audited as `employee.transfer`), `deactivate_employee` (with `replacement_manager_id` when active direct reports exist), `reactivate_employee`.
- Queries: `employees()` (filters `q`, `department_id` with `include_sub_departments`, `branch_id`, `include_inactive`), `employee()`, `direct_reports()`, `reports_of()` (direct or transitive, one recursive query; DR-10e), `manager_chain()`.

## Rules and constraints
- `employee_code` unique case-insensitively; an active employee has a department and a branch (check constraint); dates ordered.
- Manager: active, not self, no cycle (service check and trigger `trg_employee_no_manager_cycle`).
- One primary department and branch (DR-21 option a); no additional assignments in Phase 1. User accounts link to employees from `accounts` (DR-11, P1-E).

## Development data
`manage.py seed_demo_data [--employees 500]` creates synthetic data on an empty development or test database only (refuses otherwise). Every record goes through the services, so it is audited.
