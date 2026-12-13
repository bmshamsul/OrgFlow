# OrgFlow modules

Each module is a package `orgflow.modules.<key>` (module-architecture.md section 8). In P1-B the
platform services (`modules`, `audit`, `files`, `notifications`, `approvals`, `jobs`) and core
capabilities (`organization`, `accounts`, `people`) exist as **manifests only**; their behavior arrives
in later milestones. The production registry is listed in `settings.ORGFLOW_MODULE_MANIFESTS`.

Boundary rule (enforced by `make check-boundaries`, contract `module-interfaces`): code outside a
module imports only `orgflow.modules.<key>.interface`.
