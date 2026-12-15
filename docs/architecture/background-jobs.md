# Background Job Architecture

Status: PROPOSED (refines ADR-005 sub-decision DR-03). **Implemented 2026-12-15 (P2-E) as fallback 1 of section 5, an in-house PostgreSQL table queue; see section 8.** The text below is the original evaluation and is kept as written. Phase 1 needs no queue; it implements only the module gate decorator and event gating (tested by calling task functions directly). The queue is introduced in Phase 2 after a spike that must pass the acceptance tests in section 7.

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
| **Idempotency** | Every task must be safe to run twice: keyed by domain ID, checks state before acting (`if run.status != queued: return`), uses unique constraints for side effects (for example one `Payslip` per run line; one notification per (event, recipient)), and external calls (push) are recorded per message (`PushDelivery`) so a retried job does not resend what was accepted; neither FCM nor Expo has a dedupe key, so delivery is at least once. Tested by running each task twice. | Mandatory rule. |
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


## 8. Implementation (P2-E, 2026-12-15)
Fallback 1 was built instead of adding Procrastinate, because the dependency rule forbids new packages without PO approval and the queue is about 300 lines. Code: `backend/orgflow/modules/jobs/`.
* **Tables:** `Job` (task, module, args JSON of IDs only, run_at, lock, status queued/running/succeeded/failed/skipped, attempts, max_attempts, last_error, heartbeat_at, started_at, finished_at, request_id) and `PeriodicRun` (when a periodic task was last put on the queue). A partial unique index allows one running job per non-empty `lock`.
* **Enqueue:** `jobs.interface.enqueue(task, args, module=..., run_at=None, lock=None)` is an insert in the caller's transaction, so it disappears on rollback (acceptance test 2: pattern 1 is transactional here; critical work still keeps its state in the domain row). It refuses unknown tasks, a task of another module, argument names that look like secrets, arguments over 4 KB, and a disabled module or feature.
* **Tasks:** `@task(name, module=, feature=, max_attempts=, backoff=)` in `orgflow/modules/<key>/jobs.py`, wrapped by the job gate (`module_task`): a disabled module or feature gives status `skipped` and the reason (`MODULE_DISABLED`, `FEATURE_DISABLED`) in `last_error`. `@periodic(every=timedelta)` above `@task` schedules it; the worker puts a due periodic task on the queue once, however long it was down (tasks compute what is due from data). A module that uses `jobs` declares it in `consumes`.
* **Worker:** `manage.py jobs_worker` (`--once` for checks). It claims with `SELECT ... FOR UPDATE SKIP LOCKED` in a short transaction, runs the task outside any transaction, and a heartbeat thread refreshes `heartbeat_at` every 15 s. Every 15 s it recovers jobs whose heartbeat is older than 2 minutes (queued again, or failed when attempts are used up) and schedules due periodic tasks. A late result of a recovered attempt is ignored (the write is keyed by the attempt number). SIGTERM finishes the running job, then exits.
* **Retries:** `TransientError`, connection and timeout errors and database operational errors retry with exponential backoff (base 30 s unless the task says otherwise, doubled per attempt, capped at one hour) up to `max_attempts`; a `TransientError(retry_after=seconds)` (an HTTP `Retry-After`) waits at least that long, up to the one-hour cap; every other exception, and `PermanentError`, fails the job at once.
* **Failed jobs:** `GET /api/v1/jobs/failed` (`jobs.failed.view`) and `POST /api/v1/jobs/failed/{id}/retry` (`jobs.failed.retry`, audited as `job.retry`), both organization-only and in the Administrator baseline. Web: Settings, Background jobs. Android: Administration, Background jobs. Finished jobs are pruned daily (succeeded and skipped after 14 days, failed after 90).
* **Periodic tasks now on the queue:** `approvals.reroute_unavailable` (hourly), `approvals.remind_waiting` (hourly), `attendance.auto_close` (hourly), `attendance.checkout_reminders` (15 min), `files.purge_unlinked` (daily), `hr.onboarding_reminders` (hourly), `hr.document_expiry_reminders` (6 h), `jobs.prune` (daily), `notifications.push_cleanup` (daily: switches off devices of ended sessions, then forgets old deliveries and devices). Queued on demand: `notifications.push_send` (one per new notification with push on and a live device of the configured provider; with FCM, one HTTP request per device, recorded as it is answered, so a retry carries on with the devices that are left; 401 renews the access token once and then fails the job; UNREGISTERED and sender-mismatch answers switch the device off, with a warning (status and error code only) and a `switched_off` count; a 404 without UNREGISTERED and any 403 fail the job without touching devices; any other refusal of one message is recorded as rejected and the next device still gets its message; 429 and 5xx retry with backoff and `Retry-After`; redirects are never followed) and, only with the Expo provider, `notifications.push_receipts` (per Expo batch, about 15 minutes later; FCM answers synchronously and has no receipt job). The systemd timers for the first three were removed; their management commands remain.
* **Tests:** `tests/test_jobs.py` covers acceptance tests 2 to 8 (rollback, two workers and 1,000 jobs exactly once, a killed worker recovered through a stale heartbeat, retry and backoff, periodic catch-up, a disabled module or feature, the failed list and its retry). Tests 1, 9 and 10 (production roles, dump and restore, memory) are covered by the rehearsal scripts and remain to be repeated on the VM.
