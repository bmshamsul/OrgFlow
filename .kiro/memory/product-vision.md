# Product Vision (memory summary)

Source of truth: docs/product/product-charter.md.

- **Product**: OrgFlow, a modular Business Management & Employee Collaboration Platform.
- **Deployment (confirmed by PO)**: single client per installation, self-hosted on the client's server/VPS. Own app, PostgreSQL DB, config, users, files, backups. No multi-tenancy/SaaS now. No Docker, no microservices.
- **Clients**: Web, Android, iOS (all in the initial roadmap), one REST API.
- **Principles**: build only what is needed; modular monolith; security enforced on the backend; module availability separate from permissions; payroll independent of attendance; do not invent requirements; PO approves major decisions.
- **Non-goals now**: everything in docs/product/product-roadmap.md "Future scope", full accounting, SaaS.
- **Success measures** (proposed, unconfirmed): see charter.
- Current phase: Phase 0 complete, awaiting PO review (2026-12-10).
