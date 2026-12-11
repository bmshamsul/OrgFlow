# Product Roadmap and Future Scope

Status: DRAFT. Phases are PROPOSED; the PO decides order and content.

## Delivery phases (initial release)
| Phase | Name | Contents |
|---|---|---|
| 0 | Discovery, architecture, planning | This documentation set. |
| 1 | Core Organization Platform | Repo/tooling, backend, web and **Android** mobile foundations (iOS deferred beyond Phase 1), authentication, organization profile, departments, branches, employee directory, users, roles and permissions, module/feature configuration, audit foundation. |
| 2 | HR and Workflow Foundations | File storage, notifications (in-app, push), approval engine, employee profiles/documents/history/onboarding, attendance (mobile check-in), leave. |
| 3 | Payroll | Salary structures, source-independent attendance inputs (Attendance module, Excel, CSV, manual), import framework, monthly processing, payslips, reports. |
| 4 | Requisitions, Tasks, Projects, Forms | Requisitions on the approval engine, tasks, projects, forms. |
| 5 | Finance | Expenses, budgets, advances, reimbursements. |
| 6 | Sales and Business Records | Quotations, invoices, customer/vendor records, PDFs. |
| 7 | Communication and Collaboration | Announcements, messaging, documents, calendar. |
| 8 | Reports consolidation and release hardening | Department reports, reports hub, performance and security hardening, installer/upgrade polish, client pilot. |

Mobile work is part of every phase for features marked M in the catalogue and is not deferred behind web. In Phase 1 mobile means **Android** (web and Android are both mandatory; Android has the higher implementation priority). **iOS is deferred beyond Phase 1, not removed**; it stays a future first-class client and the PO schedules it in a later plan revision.

Ordering rationale: approvals, files and notifications are prerequisites for leave, requisitions and expenses, so
they come first. Payroll is placed before the collaboration features because it is a core business value and has the
highest correctness risk. The PO may reorder (DR-33).

## Future scope (NOT part of the initial release; do not implement)

### Employee Lifecycle
Probation management; promotions and transfers; performance history; resignation and termination; exit clearance and handover.

### Advanced Attendance
Biometric device integration; attendance hardware integration; advanced shifts; overtime policies.

### Advanced Payroll
Incentives; tax and statutory complexity; multiple payroll policies; external payroll integrations.

### Full Accounting
Chart of accounts; general ledger; accounts payable and receivable; bank reconciliation; financial statements; cash flow; advanced financial reporting.

### Advanced Sales and CRM
Sales pipelines; forecasting; commissions; recurring billing; revenue analytics; customer ownership; interaction history; follow-up management; customer segmentation; service management; customer handover during employee departures.

### Workflow Automation
Visual workflow builder; conditional approval paths; automatic task creation; automated reminders; cross-module automation; configurable triggers and rules.

### Advanced Project Management
Gantt charts; task dependencies; resource planning; workload management; project budgets; portfolio management.

### Knowledge Base
Policies; SOPs; articles; version management; searchable knowledge base.

### Advanced Collaboration
Real-time collaborative documents; collaborative spreadsheets; advanced group chat; search and reactions; voice and video meetings; meeting recordings and summaries.

### Business Email
Organization email accounts; departmental inboxes; email directory; email integrations; email-to-task.

### Advanced Forms
Conditional fields; dynamic form logic; advanced validation; reusable templates; external forms.

### Advanced Analytics
Custom reports; cross-module analytics; KPIs; trends; predictive analytics.

### Advanced Security
MFA; device and session management; password policies; data retention policies; sensitive-data monitoring; security alerts.

### AI Enterprise Assistant
Permission-aware internal search; policy question answering; summaries; report assistance; pending approval summaries; document assistance.

### Smart Sheets
Configurable operational tables for assets, equipment, vendors, projects and other records. Views: table, board, calendar, dashboard.

### Advanced Integrations
Public API; webhooks; third-party applications; external attendance integrations; accounting integrations; email integrations; custom applications.

### Platform expansion
HarmonyOS may be considered later.

### Shared multi-tenant SaaS
Possible future conversion. See [architecture overview, "Future SaaS notes"](../architecture/architecture-overview.md).

## Design hooks kept for future scope (no implementation now)
These are cheap decisions that avoid rework. They are not features.
| Future item | Hook in the initial design |
|---|---|
| Workflow automation, conditional approvals | Approval workflow is data-driven (levels, approver rules); the engine has a single "resolve approvers" function that conditions could extend later. |
| MFA, session management | Opaque server-side session/token records already exist and are revocable; login flow is a service function with a clear extension point. |
| Public API, webhooks | Internal API is versioned and documented by OpenAPI; module events go through an in-process event interface that could feed webhooks later. |
| Smart Sheets, Advanced Forms | Forms store field definitions as data, not as code. |
| Advanced Attendance / external attendance | Payroll consumes attendance through an "attendance input source" interface, so new sources are added without changing Payroll. |
| SaaS | See architecture overview. |
