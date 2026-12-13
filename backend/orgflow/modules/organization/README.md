# `organization` core capability

Purpose: the organization profile and settings (ORG-01, ORG-02; DR-12), the department tree (ORG-03, BR-30) and branches (ORG-04, BR-31). No HTTP API yet (P1-F).

## Interface (`orgflow.modules.organization.interface`)
- Organization: `create_organization` (once; bootstrap), `update_organization`, `get_organization`, `organization()`. Settings: `country` (ISO 3166-1 alpha-2), `base_currency` (ISO 4217), `timezone` (IANA), `language` (`SUPPORTED_LANGUAGES`, English in Phase 1), `weekly_off_days` (weekday names). Nothing is hard-coded per client.
- Departments: `create_department`, `update_department` (name, code, description, `parent_id`, `head_id`), `deactivate_department`, `reactivate_department`, `departments()`, `department()`, `subtree_ids()` (department plus descendants, one query), `ancestor_ids()`.
- Branches: `create_branch`, `update_branch`, `deactivate_branch`, `reactivate_branch`, `branches()`, `branch()`.
All writes take `actor=` and write an audit entry in the same transaction. Selectors exclude inactive rows unless `include_inactive=True`.

## Rules and constraints
- One organization row: unique `singleton` column with a check constraint.
- Departments: no cycles (service check and trigger `trg_department_no_cycle` with an advisory lock); names unique case-insensitively among active siblings (roots included); codes unique; the head must be an active employee.
- Deactivation (BR-33): refused while active sub-departments or active employees remain (department), or active employees remain (branch). Nothing is hard-deleted.

## Events and permissions
No events. Permissions in the manifest; enforced from P1-F.
