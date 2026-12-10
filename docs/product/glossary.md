# Glossary

| Term | Meaning |
|---|---|
| Installation | One independent deployment of OrgFlow for one client organization: its own app, database, config, files and backups. |
| Organization | The single client organization served by an installation. Exactly one organization record exists. |
| Product Owner (PO) | Person who makes final product and architecture decisions. |
| Organization Manager | Installation-level administrator who configures the organization, enables modules/features and manages roles. A role with specific permissions, not a special code path. |
| Module | A deployable-together but logically independent business area (for example Payroll, Leave). Has a key, a manifest, dependencies, features and permissions. |
| Core module | A module that is always enabled and cannot be disabled (organization, accounts, people, modules, audit, approvals, notifications, files). |
| Feature | A switchable capability inside a module, identified as `<module>.<feature>`. |
| Module availability | Whether a module/feature is enabled in this installation. Controlled by the Organization Manager. |
| Permission | A right to perform an action on a resource type, named `<module>.<resource>.<action>`. |
| Role | A named set of permissions (each with a scope) assigned to users. |
| Scope | The data range a permission applies to: `own`, `reports` (direct and indirect reports), `department`, `branch`, `organization`. |
| Access check | The two-part check every request passes: (1) module/feature enabled, (2) user holds permission with a scope covering the target record. |
| User | A login account. May be linked to one Employee. |
| Employee | A person record in the employee directory. May exist without a User account. |
| Department | An organizational unit in a hierarchy (tree). |
| Branch | A physical office or location. Independent of department. |
| Reporting line | Employee to manager relationship forming the organizational hierarchy. |
| Approval workflow | Configured, ordered set of approval levels applied to a subject (leave, requisition, expense...). |
| Approval request | One running instance of a workflow for one subject. |
| Subject | The business record being approved. Owned by its module; the approval engine only holds a reference. |
| Attendance input source | A provider of attendance data to Payroll: OrgFlow Attendance, Excel import, CSV import, or manual entry. |
| Pay period | The month (or other period) for which payroll is processed. |
| Payroll run | One processing of a pay period, producing payslips. |
| Payslip | Employee-facing statement of one payroll run result. |
| Import template | Saved column mapping reused for later imports. |
| Requisition | A request for something (purchase, equipment, resource) routed through approval. |
| Audit log | Append-only record of important changes with actor and timestamp. |
| Login history | Record of authentication events (success, failure, logout) per user. |
| Storage interface | Application-level abstraction for storing files, so the backing store can change. |
| Job queue | Mechanism for running background work (imports, PDFs, notifications). |
| ADR | Architecture Decision Record in `docs/adr/`. |
| Decision register | `docs/planning/decision-register.md`; list of open decisions and assumptions. |
| DR-nn | Decision register item number. |
| BR-nn | Business rule number in business-rules.md. |
