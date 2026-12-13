# `modules` platform service

Purpose: the module registry, module/feature state and the four enforcement gates
(module-architecture.md sections 1 and 5; ADR-008 within its accepted scope; DR-09 order).

## Interface (`orgflow.modules.modules.interface`)
| Name | Use |
|---|---|
| `ModuleManifest`, `FeatureSpec`, `PermissionSpec` | Declare a module in `<module>/manifest.py` as `MANIFEST`. |
| `ModuleRegistry`, `RegistryError` | Validated set of manifests. Built at startup from `settings.ORGFLOW_MODULE_MANIFESTS`; an invalid registry stops the process. |
| `ModuleStateProvider`, `InMemoryModuleStateProvider`, `DatabaseModuleStateProvider` | Module/feature state. Production uses the database provider (P1-G): `ModuleState` and `FeatureState` rows plus a `StateVersion` token; each worker caches a snapshot and revalidates the token every `ORGFLOW_MODULE_STATE_TTL_SECONDS` (default 2, tests 0), so a change is visible to every worker within the TTL. Platform and core are always on; optional modules are on only when enabled; unavailable (metadata-only) modules are never on. Tests use the in-memory provider. |
| `DeclaredAPIView`, `PUBLIC`, `AUTHENTICATED`, `RequiresPermission`, `SYSTEM` | **API gate.** Every view sets `module` (or `SYSTEM` for module-independent infrastructure such as `/health`), optional `feature`, and `access`. `GatePermission` checks, in order: authentication (401 `NOT_AUTHENTICATED`), module (403 `MODULE_DISABLED`), feature (403 `FEATURE_DISABLED`), permission (403 `PERMISSION_DENIED`). |
| `enforce_route_declarations`, `RouteDeclarationError` | Called by `orgflow/urls.py`: an undeclared or invalid route stops URLconf loading (also a `manage.py check` error `orgflow.E001`). |
| `requires_module` | **Service gate** decorator for service functions callable from jobs and events. |
| `module_task`, `JobSkipped` | **Job gate**: a disabled module or feature skips the task, logs the reason and returns `JobSkipped`. |
| `check_consumer`, `Consumer`, `ConsumerNotDeclared` | **Consumer gate**: platform services call it first; the consumer must declare the service (and purpose) in `consumes`, and its module/feature must be enabled. |
| `override`, `current`, `PermissionChecker` | Runtime access; `override` is for tests. Until roles exist (P1-F) the permission checker denies everything, so permission-gated routes fail closed. |

## Registry rules
Unknown keys, dependency cycles, platform services in `requires`, core modules requiring optional
modules, undocumented optional-to-optional hard dependencies (only `projects -> tasks` is allowed),
duplicate or foreign purposes, duplicate or malformed features and permissions are all rejected,
every problem reported at once.

## Configuration (P1-G)
- `services.set_module(key, enabled, actor=...)` and `services.set_feature(full_key, enabled, actor=...)`: optional modules and configurable features only; BR-14 hard dependencies (enable needs them on; disable is blocked while an enabled module requires it), soft dependencies never block (BR-15), feature `requires_features` likewise; data and feature settings are kept when disabled (BR-16); every change is audited at security severity (BR-18), takes a row lock on `StateVersion`, decides on committed state (never on a cached snapshot), and replaces the version token. `module_blockers` / `feature_blockers` give the reasons shown in the UI.
- HTTP (permission `modules.config.manage`, organization-only): `GET /api/v1/modules`, `POST /api/v1/modules/{key}/enable|disable`, `POST /api/v1/features/{module.feature}/enable|disable`. `/api/v1/me` lists enabled modules and features and the caller's effective permissions with scopes.
- The 14 optional business modules are registered as metadata (`available=False`, no permissions); they are listed and cannot be enabled until built.
- `events.publish` / `subscribe`: in-process events after commit; handlers of disabled modules are skipped and logged.

## Database
Migration `0001_app_role_privileges` grants the runtime role (`ORGFLOW_DB_APP_ROLE`, default
`orgflow_app`) DML on all tables and sequences, now and by default for tables created later by the
migrator role. The runtime role never receives DDL.

## Events and permissions
No events. Permission: `modules.config.manage` (used from P1-G).
