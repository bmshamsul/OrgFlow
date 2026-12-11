# ADR-001: Backend technology

Status: PROPOSED
Date: 2026-12-10

## Context
OrgFlow is a data-heavy business application (HR, payroll, approvals, finance, sales) deployed per client on a
VPS, built by a small team, serving web and mobile through a REST API.

## Problem
Choose the backend language, framework, API layer and supporting libraries.

## Options considered
1. Python + Django + DRF (PO candidate).
2. Python + FastAPI + SQLAlchemy/Alembic.
3. Node.js/TypeScript + NestJS.
4. Java/Kotlin + Spring Boot, or Go.

See [technology evaluation](../architecture/technology-evaluation.md) section 4.

## Decision / recommendation
Option 1: **Python 3.12, Django, Django REST Framework, drf-spectacular, psycopg 3, Argon2 password hashing, gunicorn.**
- Django line: start on 6.1.x and move to 6.2 LTS (April 2027). Alternative: 5.2 LTS (DR-02).
- Python 3.12 pinned (Ubuntu 24.04 system interpreter, supported by Django 6.1). 3.13 is an acceptable alternative (DR-24).

## Consequences
- ORM, migrations, auth hooks and security middleware come built in; less code to own than option 2.
- Module boundaries inside Django need explicit tooling (import-linter) and conventions.
- Upgrade cadence: Django feature release about every 8 months until 2028, then yearly.
- Sync request handling is sufficient at target scale.

## Risks
| Risk | Mitigation |
|---|---|
| Cross-app imports erode modularity | Boundary rules and CI check (ADR-005). |
| Framework upgrade mid-project | Pin, upgrade at phase boundaries, 6.2 LTS plan. |
| DRF slowing | Keep DRF use thin (serializers, permissions, pagination); business logic in services so replacing the API layer is possible. |

## Related
ADR-004, ADR-005, ADR-007, ADR-010.

## Revision history
- 2026-12-10 (review): compatibility checked (technology-evaluation.md 2a). Django 6.1 needs Python >= 3.12 and PostgreSQL >= 15; DRF 3.18 declares Django 6.1; **drf-spectacular 0.30 declares Django only up to 6.0**, so schema generation on 6.1 is a P1-A spike item with Django 5.2 LTS as the fallback (DR-02). Status unchanged (PROPOSED).
- 2026-12-10: the PO approved DR-24 (Python 3.12) and DR-02 (Django 6.1, fallback 5.2 LTS if spike S1 fails) in the decision register. The ADR status is unchanged (PROPOSED); only the PO marks it ACCEPTED.
