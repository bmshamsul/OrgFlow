# Background Job Architecture

Status: PROPOSED (refines ADR-005 sub-decision DR-03). No job code exists. Phase 1 needs no queue; it implements only the module gate decorator and event gating (tested by calling task functions directly). The queue is introduced in Phase 2 after a spike that must pass the acceptance tests in section 7.

## 1. Workload (assumption, DR-26)
| Job | Expected size | Frequency |
|---|---|---|
| Payroll run | up to ~500 employees x ~20 components | monthly, minutes at most |
| Import validation/commit | up to ~10,000 rows per file | a few per month |
| Payslip/quotation/invoice PDF | ~500 PDFs per payroll run; singles otherwise | monthly bursts + ad hoc |
| Notification delivery (push/email) | hundreds per day, bursts of ~500 for announcements | continuous |
| Reminders, leave accrual, cleanup, backup trigger, health checks | few | scheduled |
Peak: tens of jobs per minute. One worker process with a small thread/async pool is enough. A second worker is for resilience.

## 2. Mechanism under evaluation: Procrastinate (PostgreSQL queue)
Facts confirmed from its documentation and PyPI (2026-12-10): version 3.12.0; Python >= 3.11; PostgreSQL 15+ (README); official
Django integration that uses Django migrations and `DATABASES` settings; `manage.py procrastinate worker`; periodic tasks with cron expressions;
per-task retry strategies; `lock` and `queueing_lock` options; worker heartbeats (every 10 s by default) and `get_stalled_jobs()` with a recommended periodic
task that retries jobs left in `doing` by a killed worker; finished-job deletion; healthcheck command.
**Not yet verified (spike items):** compatibility with Django 6.1 and psycopg 3.3, and the exact transactional behaviour of `defer` from inside a Django transaction.

## 3. Requirement-by-requirement evaluation
| Requirement | Design | Verdict |
|---|---|---|
| **Transactional job creation** | Rule: never rely on "enqueue then commit". Two supported patterns. (1) Non-critical jobs (notifications, PDFs): enqueue in `transaction.on_commit`. A crash between commit and enqueue loses the job. (2) **Critical jobs** (payroll run, import commit, approval side effects): the domain row carries the state (`status=queued`) written in the same transaction as the business change; the job carries only the row ID; a **reconciler** (scheduled every few minutes) re-enqueues rows stuck in `queued` longer than a threshold. This works with any queue library and is independent of how `defer` handles transactions. If the spike shows Procrastinate can enqueue on the same connection and transaction, pattern (1) becomes transactional and the reconciler stays as a safety net. | Adequate. |
| **Concurrent workers** | Workers claim jobs with row locking in PostgreSQL; multiple workers do not run the same job. Concurrency inside one worker is a setting. Start with 1 worker unit, concurrency 2-4. | Adequate (verify in spike with a concurrent-claim test). |
| **Locking per resource** | Use task `lock` (for example `payroll-run:<id>`) so two payroll operations on one run never overlap; `queueing_lock` to avoid duplicate pending reconciler jobs. Additionally, the domain service takes `SELECT ... FOR UPDATE` on the run row and checks status. Locks in the queue are a convenience, not the correctness mechanism. | Adequate. |
| **Retry policy** | Declared per task: transient failures (network, gateway 5xx) retry with exponential backoff and a maximum attempts; validation/business errors are permanent (no retry). Defaults: notification delivery 5 attempts over ~1 h; PDF 2; import/payroll 0 automatic retries (user-visible failure and manual retry). | Adequate. |
| **Idempotency** | Every task must be safe to run twice: keyed by domain ID, checks state before acting (`if run.status != queued: return`), uses unique constraints for side effects (for example one `Payslip` per run line; one notification per (event, recipient)), and external calls (push) carry a dedupe key where supported. Tested by running each task twice. | Mandatory rule. |
| **Failed job handling** | A failed job stays in the queue table with its error. The domain row is moved to `failed` with a user-safe message. An admin view lists failed jobs (Core platform area, permission `jobs.failed.view`), allows retry or discard, and failures older than N days are pruned. Alert: count of failed jobs shown in the health report. | Adequate (UI small; Phase 2). |
| **Scheduled jobs** | Periodic tasks defined per module (`@module_periodic`). The scheduler runs inside the worker. Schedules are code, not user data, in the initial release. Missed runs while the worker is down: Procrastinate runs the periodic task on its next tick but does not backfill each missed slot; our tasks must compute "what is due" from data (for example accrue leave for all unprocessed periods) instead of assuming one call per period. systemd timers remain for OS-level work (backup trigger, health report). | Adequate with the "compute from data" rule. |
| **Module-disable behaviour** | Three layers: (1) `defer` refuses to enqueue for a disabled module (`requires_module`). (2) At execution start the `module_task` wrapper re-checks; if disabled, the task returns "skipped", recorded in a structured log and an audit-lite record (`job.skipped_module_disabled`), and does not retry. (3) Periodic tasks of a disabled module do nothing when they fire. On re-enable, nothing is replayed automatically: reconciler rows (`queued`) are processed normally, other skipped work is not resurrected (documented). | Adequate. |
| **Worker recovery after unexpected termination** | systemd `Restart=always`. Killed workers leave `doing` jobs; heartbeat-based stalled-job detection plus the periodic retry task re-queues them (interval ~10 min, stall timeout ~60 s, tuned in the spike). Because tasks are idempotent and critical state lives in the domain row, a re-run is safe. Graceful stop (SIGTERM) waits for running jobs up to a configured timeout. systemd `TimeoutStopSec` must exceed it. | Adequate. |
| **Database load** | The queue shares the application database. At the workload above the overhead is negligible. Long-running tasks must not hold transactions open; worker uses its own connections (document pool sizing for gunicorn workers + worker). | Adequate. |
| **Backup/restore** | Jobs are in the same database dump. After restore, the reconciler re-enqueues `queued` rows; unfinished `doing` jobs are retried by stall detection. Jobs for deleted/changed data are no-ops by the idempotency rule. | Good. |
| **Observability** | Structured logs with job ID and request ID of the origin; counts of todo/doing/failed in the health report; admin failed-jobs view. | Adequate. |

## 4. Sufficiency conclusion
For the stated workload (single server, up to ~500 employees, tens of jobs per minute peak), a PostgreSQL-backed queue is **sufficient**. No demonstrated
requirement justifies Redis or Celery. Triggers that would reopen the decision: sustained throughput above a few hundred jobs per second (not expected), a need for
low-latency real-time fan-out (messaging, DR-16), multiple servers per installation, or a failed spike (section 7).

## 5. Fallbacks if the spike fails
1. Replace Procrastinate with another PostgreSQL-backed library, or a ~200-line in-house table queue using `FOR UPDATE SKIP LOCKED` (documented as a viable option because the `JobQueue` interface already isolates it). Cost: owning retry/heartbeat code.
2. Celery + Redis (adds two services per client; requires an ADR and PO approval).
The interface (`enqueue(task, args, run_at, lock, module)`, `run_worker()`, `periodic registry`) is deliberately small so these swaps do not touch business code.

## 6. Rules for developers
1. Tasks take IDs, not objects. 2. Tasks are idempotent and re-check state. 3. Every task declares a module. 4. Critical work follows the state-in-domain-row + reconciler pattern. 5. No task holds a DB transaction across network calls. 6. No secrets in task arguments (arguments are stored in plaintext in the table). 7. Large payloads are stored as files, not arguments.

## 7. Spike acceptance tests (Phase 2, before adopting the library)
1. Install on Django 6.1 / psycopg 3.3 / PostgreSQL 18 and run migrations as the migrator role with the app role having only DML rights.
2. Defer inside a transaction that rolls back: observe whether a job exists. Document the result; adopt pattern (1) or (2) accordingly.
3. Two workers, 1,000 jobs: each runs exactly once; no deadlocks.
4. `kill -9` a worker mid-job: the job is retried automatically within the configured window, and a second execution is harmless.
5. Retry strategy: transient exception retries with backoff and stops at the maximum; permanent exception does not retry.
6. Periodic task fires on schedule; after stopping the worker for an hour and restarting, the "compute from data" task catches up.
7. Disabled module: defer refused, queued job skipped with a record, periodic job inert; re-enabling works.
8. Failed job appears in the admin list with error text and can be retried.
9. `pg_dump`/restore round trip leaves a consistent queue.
10. Memory/connection use of web + worker fits the 2 vCPU / 4 GB sizing.
If tests 2-4 fail irreparably, use fallback 1 or 2 and record a superseding ADR.
