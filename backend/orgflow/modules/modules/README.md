# `modules` platform service

Purpose: the module registry, module/feature state and the four enforcement gates
(module-architecture.md sections 1 and 5; ADR-008 within its accepted scope; DR-09 order).

## Interface (`orgflow.modules.modules.interface`)
| Name | Use |
|---|---|
| `ModuleManifest`, `FeatureSpec`, `PermissionSpec` | Declare a module in `<module>/manifest.py` as `MANIFEST`. |
| `ModuleRegistry`, `RegistryError` | Validated set of manifests. Built at startup from `settings.ORGFLOW_MODULE_MANIFESTS`; an invalid registry stops the process. |
| `ModuleStateProvider`, `InMemoryModuleStateProvider` | Module/feature state. P1-B ships the in-memory provider (platform and core always on, optional modules off unless listed). The database provider and enable/disable services are P1-G (PO decision D-5). |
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

## Database
Migration `0001_app_role_privileges` grants the runtime role (`ORGFLOW_DB_APP_ROLE`, default
`orgflow_app`) DML on all tables and sequences, now and by default for tables created later by the
migrator role. The runtime role never receives DDL.

## Events and permissions
No events. Permission: `modules.config.manage` (used from P1-G).
