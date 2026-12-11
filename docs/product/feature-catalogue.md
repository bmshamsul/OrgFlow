# Feature Catalogue (initial release scope)

Status: DRAFT. Source: Product Owner Phase 0 master prompt, section 4 (the product requirements baseline).
"Phase" is the PROPOSED delivery phase (see [product-roadmap.md](product-roadmap.md)); the PO decides ordering.
"Module" is the module key from [../architecture/module-architecture.md](../architecture/module-architecture.md).
Kinds (see module-architecture.md section 0): "core" = core business capability, always on, permission-gated; "platform" = infrastructure service, always available as infrastructure, with execution and processing dependent on enabled consuming modules; otherwise the module is optional and configurable.

Legend for Clients: W = Web, M = Mobile (Android in Phase 1; iOS is deferred beyond Phase 1 and remains a future first-class client). Mobile scope per feature is a PROPOSAL (DR-29).

## 4.1 Organization Management (module: `organization`, core)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| ORG-01 | Organization profile and information | 1 | W, M(read) |
| ORG-02 | Organization settings (basic organization-level configuration) | 1 | W |
| ORG-03 | Department management | 1 | W, M(read) |
| ORG-04 | Branch and office location management | 1 | W, M(read) |
| ORG-05 | Employee directory (basic employee record, search, filters) | 1 | W, M |
| ORG-06 | Organizational hierarchy (reporting lines, department tree) | 1 | W, M(read) |

## 4.2 Module and Feature Management (module: `modules`, platform service; the configuration screen is permission-gated)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| MOD-01 | Enable/disable modules | 1 | W |
| MOD-02 | Enable/disable individual features where applicable | 1 | W |
| MOD-03 | Module dependency configuration (declared dependencies; admin sees why something cannot be enabled/disabled) | 1 | W |
| MOD-04 | Access restriction based on enabled modules/features (API, direct URL, background jobs) | 1 | all |
| MOD-05 | Separation of module activation from user permissions | 1 | all |
| MOD-06 | Disabling one module does not break unrelated modules | 1 | all |

## 4.3 User and Role Management (module: `accounts`, core)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| USR-01 | User account creation | 1 | W |
| USR-02 | Role management | 1 | W |
| USR-03 | Permission management (assign permissions to roles) | 1 | W |
| USR-04 | Department-based access | 1 | W, enforced on API |
| USR-05 | Branch-based access | 1 | W, enforced on API |
| USR-06 | User activation and deactivation | 1 | W |
| USR-07 | Basic user access history (login history) | 1 | W |
| USR-08 | Secure authentication and authorization | 1 | W, M |

## 4.4 Human Resources
### Employee Management (module: `hr`; basic record lives in core `people`)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| HR-01 | Employee profiles | 2 | W, M(own+team) |
| HR-02 | Personal and employment information | 2 | W, M |
| HR-03 | Employee documents | 2 | W, M(own) |
| HR-04 | Employment history | 2 | W |
| HR-05 | Basic onboarding checklist | 2 | W |

### Attendance (module: `attendance`)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| ATT-01 | Mobile check-in and check-out | 2 | M (W optional, DR-27) |
| ATT-02 | Attendance history | 2 | W, M |
| ATT-03 | Attendance correction requests (approval) | 2 | W, M |
| ATT-04 | Basic attendance reporting | 2 | W |
| ATT-05 | Basic shift management | 2 | W |

### Leave (module: `leave`)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| LEV-01 | Leave type configuration | 2 | W |
| LEV-02 | Leave applications | 2 | W, M |
| LEV-03 | Leave balances | 2 | W, M |
| LEV-04 | Leave approvals | 2 | W, M |
| LEV-05 | Leave history | 2 | W, M |

## 4.5 Payroll Management (module: `payroll`; must not depend on `attendance`)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| PAY-01 | Salary structures | 3 | W |
| PAY-02 | Basic salary | 3 | W |
| PAY-03 | Allowances | 3 | W |
| PAY-04 | Bonuses | 3 | W |
| PAY-05 | Deductions | 3 | W |
| PAY-06 | Monthly payroll processing | 3 | W |
| PAY-07 | Salary calculations | 3 | W |
| PAY-08 | Payroll history | 3 | W |
| PAY-09 | Payslips (view/download by employee) | 3 | W, M |
| PAY-10 | Payroll reports | 3 | W |
| PAY-11 | Attendance input source: OrgFlow Attendance module (only if enabled) | 3 | W |
| PAY-12 | Attendance input source: Excel import | 3 | W |
| PAY-13 | Attendance input source: CSV import | 3 | W |
| PAY-14 | Attendance input source: manual entry | 3 | W |
| PAY-15 | Import: column mapping | 3 | W |
| PAY-16 | Import: data validation | 3 | W |
| PAY-17 | Import: preview before importing | 3 | W |
| PAY-18 | Import: error reporting | 3 | W |
| PAY-19 | Import: import history | 3 | W |
| PAY-20 | Import: reusable import templates | 3 | W |
| PAY-21 | Organization may use one or several sources | 3 | W |

## 4.6 Requisitions and Approval Management (module: `requisitions`; engine is the platform service `approvals`)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| REQ-01 | Standard and custom requisition types (purchase, equipment, resource, department) | 4 | W |
| REQ-02 | Requisition creation | 4 | W, M |
| REQ-03 | Attachments | 4 | W, M |
| REQ-04 | Status tracking | 4 | W, M |
| REQ-05 | Configurable approval workflows (levels not hardcoded) | 2 (engine), 4 | W |
| REQ-06 | Multiple approval levels | 2 (engine) | W |
| REQ-07 | Department and manager approvals | 2 (engine) | W, M |
| REQ-08 | Approval comments | 2 (engine) | W, M |
| REQ-09 | Approval history | 2 (engine) | W, M |
| REQ-10 | Notifications on approval events | 2 | W, M |

## 4.7 Task and Project Management
### Tasks (module: `tasks`)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| TSK-01 | Task creation | 4 | W, M |
| TSK-02 | Task assignment | 4 | W, M |
| TSK-03 | Deadlines | 4 | W, M |
| TSK-04 | Priorities | 4 | W, M |
| TSK-05 | Status tracking | 4 | W, M |
| TSK-06 | Comments | 4 | W, M |
| TSK-07 | Attachments | 4 | W, M |
| TSK-08 | Personal task lists | 4 | W, M |

### Projects (module: `projects`, depends on `tasks`)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| PRJ-01 | Project creation | 4 | W |
| PRJ-02 | Project members | 4 | W |
| PRJ-03 | Task assignment within projects | 4 | W, M |
| PRJ-04 | Project deadlines | 4 | W |
| PRJ-05 | Progress tracking | 4 | W, M(read) |
| PRJ-06 | Basic reports | 4 | W |

## 4.8 Finance Management (module: `finance`; no full accounting)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| FIN-01 | Expense management | 5 | W, M |
| FIN-02 | Expense categories | 5 | W |
| FIN-03 | Expense attachments (receipt photos) | 5 | W, M |
| FIN-04 | Employee expense claims | 5 | W, M |
| FIN-05 | Expense approvals | 5 | W, M |
| FIN-06 | Expense history and reports | 5 | W |
| FIN-07 | Budget creation | 5 | W |
| FIN-08 | Department budgets | 5 | W |
| FIN-09 | Budget allocation and utilization | 5 | W |
| FIN-10 | Employee advances | 5 | W, M |
| FIN-11 | Reimbursements | 5 | W |

## 4.9 Sales and Business Records (module: `sales`)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| SAL-01 | Quotations: customer information | 6 | W |
| SAL-02 | Quotations: products and services | 6 | W |
| SAL-03 | Quotations: discounts and taxes | 6 | W |
| SAL-04 | Quotation PDF | 6 | W |
| SAL-05 | Quotation status and history | 6 | W |
| SAL-06 | Invoice creation | 6 | W |
| SAL-07 | Invoice payment information | 6 | W |
| SAL-08 | Invoice PDF | 6 | W |
| SAL-09 | Invoice history | 6 | W |
| SAL-10 | Customer and vendor basic profiles | 6 | W, M(read) |
| SAL-11 | Contact information | 6 | W, M(read) |
| SAL-12 | Related documents | 6 | W |
| SAL-13 | Related quotations and invoices | 6 | W |
| SAL-14 | Basic activity history | 6 | W |

## 4.10 Communication and Collaboration
| ID | Feature | Module | Phase | Clients |
|---|---|---|---|---|
| ANN-01 | Organization-wide announcements | `announcements` | 7 | W, M |
| ANN-02 | Department-specific announcements | `announcements` | 7 | W, M |
| ANN-03 | Targeted announcements | `announcements` | 7 | W, M |
| ANN-04 | Attachments | `announcements` | 7 | W, M |
| ANN-05 | Read status | `announcements` | 7 | W, M |
| MSG-01 | One-to-one messaging | `messaging` | 7 | W, M |
| MSG-02 | Group messaging | `messaging` | 7 | W, M |
| MSG-03 | File and image sharing | `messaging` | 7 | W, M |
| MSG-04 | Message notifications | `messaging` | 7 | W, M |
| MSG-05 | Message history | `messaging` | 7 | W, M |
| DOC-01 | File uploads | `documents` | 7 | W, M |
| DOC-02 | Folder organization | `documents` | 7 | W, M |
| DOC-03 | File sharing | `documents` | 7 | W, M |
| DOC-04 | Access permissions | `documents` | 7 | W |
| DOC-05 | Department-level access | `documents` | 7 | W |
| CAL-01 | Personal calendars | `calendar` | 7 | W, M |
| CAL-02 | Organization calendars | `calendar` | 7 | W, M |
| CAL-03 | Meetings and events | `calendar` | 7 | W, M |
| CAL-04 | Invitations | `calendar` | 7 | W, M |
| CAL-05 | Reminders | `calendar` | 7 | W, M |

## 4.11 Forms (module: `forms`)
| ID | Feature | Phase | Clients |
|---|---|---|---|
| FRM-01 | Custom form creation | 4 | W |
| FRM-02 | Text, number, date, selection fields | 4 | W, M(fill) |
| FRM-03 | Required fields | 4 | W, M |
| FRM-04 | Attachments | 4 | W, M |
| FRM-05 | Form submissions | 4 | W, M |
| FRM-06 | Submission history | 4 | W, M |
| FRM-07 | Basic approval integration | 4 | W, M |

## 4.12 Reports and Analytics
Reports ship inside the module that owns the data (see module-architecture.md section "Reports"). A thin
Reports hub in the clients lists reports from enabled modules the user may see.

| ID | Report | Owner module | Phase |
|---|---|---|---|
| RPT-01 | Employee reports | `hr` / `organization` | 2 (basic list in 1) |
| RPT-02 | Attendance reports | `attendance` | 2 |
| RPT-03 | Leave reports | `leave` | 2 |
| RPT-04 | Payroll reports | `payroll` | 3 |
| RPT-05 | Expense reports | `finance` | 5 |
| RPT-06 | Requisition reports | `requisitions` | 4 |
| RPT-07 | Task and project reports | `tasks`, `projects` | 4 |
| RPT-08 | Quotation reports | `sales` | 6 |
| RPT-09 | Invoice reports | `sales` | 6 |
| RPT-10 | Department reports | `organization` (aggregates only through module interfaces) | 8 |

## 4.13 Notifications (module: `notifications`, platform service; in-app fixed, push is the configurable feature `notifications.push`)
| ID | Feature | Phase |
|---|---|---|
| NTF-01 | In-app notifications | 2 |
| NTF-02 | Mobile push notifications | 2 |
| NTF-03 | Approval notifications | 2 |
| NTF-04 | Task notifications | 4 |
| NTF-05 | Leave notifications | 2 |
| NTF-06 | Announcement notifications | 7 |
| NTF-07 | Payroll notifications | 3 |

## 4.14 Security and Audit (modules: `accounts` core, `audit` platform: recording is always on, viewing is permission-gated)
| ID | Feature | Phase |
|---|---|---|
| SEC-01 | Role-based access control | 1 |
| SEC-02 | Department and branch restrictions | 1 |
| SEC-03 | Secure authentication | 1 |
| SEC-04 | Account activation and deactivation | 1 |
| SEC-05 | Permission enforcement | 1 |
| SEC-06 | Basic login history | 1 |
| SEC-07 | Audit logs for important create/update/delete operations | 1 (foundation), each module after |
| SEC-08 | Actor and timestamp tracking | 1 |
| SEC-09 | Approval and administrative action history | 1 (admin), 2 (approvals) |

## 4.15 Integration Foundation
| ID | Feature | Phase |
|---|---|---|
| INT-01 | Internal API structure (`/api/v1`) | 1 |
| INT-02 | Secure communication between modules (in-process service interfaces, no HTTP between modules) | 1 |
| INT-03 | File import and export (shared import/export framework used by Payroll first) | 3 (framework), 2 (basic CSV export) |
| INT-04 | Consistent API response and error handling | 1 |

## Features without enough detail (clarification needed)
- "Basic user access history" (USR-07): assumed to mean login history. Confirm whether per-page/per-action
  access logging is wanted (it would be a large volume). See DR-30.
- "Department reports" (RPT-10): content undefined.
- "Employee advances" and "Reimbursements" (FIN-10/11): repayment mechanics (salary deduction in Payroll?)
  not specified. Any Finance-to-Payroll link is a cross-module interface and optional. See DR-31.
- Leave and payroll: whether unpaid leave reduces salary is not stated. See DR-32.
