# Product Charter

Status: DRAFT for Product Owner review.

## Vision
OrgFlow is a modular business management and employee collaboration platform. It lets an organization run
its people, structure, operations, finance, approvals, communication and internal collaboration from one
integrated system. It must suit organizations of different sizes and business types.

## Problem
Organizations typically split these functions across spreadsheets, chat apps and unrelated tools. Approvals
lose history, payroll inputs are re-keyed, and nobody has one place to see who is allowed to do what.
OrgFlow replaces that with one system whose parts the organization can switch on or off.

## Target users
| User | Needs |
|---|---|
| Organization Manager (installation admin) | Configure the organization, enable modules and features, manage roles. |
| HR / Payroll staff | Employees, attendance, leave, salary processing, payslips. |
| Department heads / managers | Approve requests, assign tasks, see team data. |
| Employees | Check in/out, apply for leave, claim expenses, view payslips, collaborate. |
| Sales / finance staff | Quotations, invoices, expenses, budgets. |

## Deployment model (confirmed)
Single-client, self-hosted. One independent installation per client on their own server or purchased VPS,
each with its own app deployment, PostgreSQL database, environment configuration, users, employees,
departments, branches, roles, module configuration, file storage and backup process.

Out of scope for now: shared multi-tenancy, `tenant_id`, tenant switching/provisioning, SaaS subscriptions,
cross-tenant authorization. A future SaaS conversion is a documentation concern only.

## Product principles
1. Build only what the initial product needs.
2. Prefer simple, maintainable solutions.
3. Modular architecture with logically independent modules.
4. Enforce security on the backend.
5. One consistent API for web and mobile.
6. No microservices, no Docker, minimal dependencies (without approval).
7. Do not invent requirements; record assumptions and open questions.
8. Obtain PO approval before major architecture decisions.

## Clients
Web (responsive), Android and iOS share one backend and one authorization model. Web and Android are the Phase 1 clients (Android has the higher implementation priority); iOS remains a future first-class client and is deferred beyond Phase 1 (decision register Part H, 2026-12-10).

## Goals (initial release)
- Everything listed in [feature-catalogue.md](feature-catalogue.md).
- A client can be installed and upgraded by a competent administrator following written steps.
- Module and feature availability is configurable per installation and enforced server-side.
- Sensitive data (employee, payroll) is protected by permission and scope checks, with an audit trail.

## Non-goals (initial release)
Everything in the future scope ([product-roadmap.md](product-roadmap.md)), full accounting, SaaS operation,
microservices, Docker-based deployment.

## Success measures (proposed, PO to confirm)
These are proposals, not requirements from the PO.
- A fresh installation on a clean Ubuntu LTS VPS completes by documented steps in under half a day.
- 100% of API routes declare a module/permission requirement (enforced by an automated test).
- Restore from backup is rehearsed successfully before each client go-live.
- Payroll run for the largest expected organization completes without manual database work.

## Scale assumption (needs confirmation, DR-26)
Up to about 500 employees and 200 concurrent users per installation. Architecture is chosen for this range.

## Key assumptions and open questions
Listed in [../planning/decision-register.md](../planning/decision-register.md). Highlights: currency/locale/
timezone, legal/payroll compliance rules, email availability for password reset, mobile app distribution
(shared vs per-client builds).
