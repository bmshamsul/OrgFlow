# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

Web (React + Vite SPA, `web/`) and Android (Expo SDK 58, React Native, `mobile/`). One brand and one design system across both; Android follows Material Design 3 structure and interaction with the brand themed through it. iOS is a future client, not in Phase 1.

## Users
- **Organization managers and HR staff** at small and mid-sized organizations (about 50 to 500 employees), mostly at a desk on the web: they keep the employee directory, departments, branches, users and roles in order.
- **Managers and department heads**: look up their people and reporting lines, on web and phone.
- **Employees**: find colleagues, see their own record and their place in the organization, mostly on Android phones.
- **The installation administrator**: sets up the installation, users, roles and modules. Holds no business-data access.

## Product Purpose
OrgFlow is a business management and employee collaboration platform installed per client organization (self-hosted, one installation per client). Phase 1 delivers the foundation: organization profile and settings, departments and branches, employee directory, users, roles with scoped permissions, module and feature configuration, audit log and login history. Later phases add HR, attendance, leave, payroll, approvals, finance, tasks and communication (see `docs/product/product-roadmap.md`).

Success: people can find and manage their organization's information quickly, on web and phone, and trust that access is exactly what their roles allow.

## Positioning
A usable, premium alternative to BambooHR and Deel that each organization runs on its own server, with access scoped precisely by department, branch and reporting line, and modules switched on only when needed.

## Operating Context
Office desktops and laptops for administration and HR work; Android phones for employees and managers, often on mobile data. English first; the organization's timezone, currency and working week are settings. Bangladesh is a likely first market (examples in docs use BDT and Asia/Dhaka) but nothing is hard-coded.

## Capabilities and Constraints
- Phase 1 capabilities only (plan section 1). No files, notifications, approvals, payroll or other optional modules yet; optional modules are listed as "not available in this release".
- Security is enforced on the server; client checks are usability only. The administrator role has no business-data access.
- No third-party analytics or remote assets: fonts and icons are bundled. The web build runs under a strict Content Security Policy (no inline styles or scripts, no external origins).

## Brand Commitments
- Name **OrgFlow**; tagline **Work • Manage • Grow**.
- Logo assets supplied by the PO in `logo/`: the mark (three people in a cloud with an orange swoosh), the wordmark ("Org" navy, "Flow" blue), and the combined lockup. Processed transparent versions: `web/src/assets/brand/`, `mobile/assets/brand/`.
- Brand colours from the logo: navy `#0F2A63`, blue `#0A6CF5` to sky `#0193F6`, orange `#FB6E07`, green `#3DA81A`, slate `#3D4750`.
- Craft references named by the PO: **BambooHR** and **Deel**. They set the quality bar, not the look.
- The PO's requirement: premium from day one; it must feel like a product people would choose, not a toy.

## Evidence on Hand
Synthetic demo data only (`seed_demo_data`). No real customers, testimonials or metrics exist; none may be invented.

## Product Principles
1. People first: every person appears with a face (avatar), a name and a role, never as an ID.
2. Calm confidence: dense information stays readable; nothing shouts.
3. Access is visible: users can see what they can do and why something is unavailable.
4. One product on two platforms: the same words, colours and hierarchy on web and Android, each following its platform's conventions.

## Accessibility & Inclusion
WCAG 2.1 AA (axe checks run in the browser journeys). Android: 48 dp touch targets, system font scaling, dark theme.
