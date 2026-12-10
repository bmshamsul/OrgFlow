# Glossary (memory summary)

Full glossary: docs/product/glossary.md.

- **Installation**: one client's independent deployment.
- **Module / feature**: switchable business area / capability inside it (`module.feature`). Core modules cannot be disabled.
- **Module availability** vs **permission**: separate checks; both must pass.
- **Scope**: `own`, `reports`, `department`, `branch`, `organization`.
- **Permission code**: `<module>.<resource>.<action>`.
- **Attendance input source**: Attendance module, Excel, CSV or manual, feeding Payroll.
- **Approval engine**: Core service used by leave, requisitions, expenses, forms, attendance corrections.
- **DR-nn / BR-nn / ADR-nnn**: decision register item / business rule / architecture decision record.
- **PO**: Product Owner, final decision authority.

## Update 2026-12-10 (supersedes "Core modules" wording above)
- **Platform service**: infrastructure (modules, audit, files, notifications, approvals, jobs); always running; consumer-gated.
- **Core business capability**: organization, people, accounts (always on, permission-gated).
- **Access target**: department/branch attached to one role assignment. **Organizational assignment**: where someone works; never grants access.
