# Phase 4 Implementation Plan: Requisitions, Tasks, Projects, Forms

Status: WORKING PLAN (written by Kiro, 2026-12-16). Branch `feature/orgflow-phase4-work`, stacked on
`feature/orgflow-phase3-payroll`. Nothing merges into `main` without the PO's approval. Items marked **OPEN**
are not decided by the PO; the working assumption stays reversible.

## 1. Scope (feature-catalogue.md REQ-01 to REQ-04, TSK-01 to TSK-08, PRJ-01 to PRJ-06, FRM-01 to FRM-07, RPT-06, RPT-07, NTF-04)
| Module | Catalogue items | Features (`module.feature`) |
|---|---|---|
| `requisitions` | REQ-01 to REQ-04, RPT-06 | `types`, `requests`, `reports` |
| `tasks` | TSK-01 to TSK-08, NTF-04 | `tasks`, `personal-lists`, `reports` |
| `projects` (requires `tasks`) | PRJ-01 to PRJ-06, RPT-07 | `projects`, `reports` |
| `forms` | FRM-01 to FRM-07 | `forms`, `submissions` |

Out of scope: recurring tasks, dependencies between tasks, time tracking, a per-type approval workflow, form
conditional logic, public (signed-out) forms, iOS.

Clients: backend, web and Android (same features; Android has the administration of requisition types and forms).
Approvals follow the engine's chain of command, escalation and superiors (BR-61, BR-63 to BR-66).

## 2. Requisitions
- **Workflow (decision of this plan)**: one subject type `requisitions.request`, so one approval workflow serves every type
  (Administration > Approval workflows). The engine keys a workflow by subject type and snapshots it per request; a workflow
  per requisition type would need an engine change. The optional "amount threshold adds the department head" is **not built**
  (OPEN: the PO may prefer a second subject type for large amounts, or a per-type workflow in the engine).
- Type: name, category (`purchase`, `equipment`, `resource`, `department`, `custom`), description, active, `amount_required`,
  and its own fields (`orgflow/common/fieldvalues.py`: text, long text, whole and decimal number, date, one choice, yes/no; a
  required flag; choices carry `retired`). A field or choice of a type that has requisitions is retired, never removed, and a
  field keeps its type (BR-05). A type with requisitions is made inactive, not deleted.
- Requisition: `REQ-YYYY-NNNNN`, sequential per year, assigned **when it is submitted** (a draft has no number) under an advisory
  lock and a counter row (gap-free: a failed submission rolls the number back). The department and branch of the requester are
  stored at submit time. Amount and currency (the organization currency), needed-by date, values (JSON validated by the type),
  status history, comments, files (purpose `requisitions.attachment`, allowed while draft or waiting).
- Flow: draft (only the requester sees it) > submit (approval engine; required fields and amount checked then) > approved /
  rejected / cancelled > fulfilled. The requester withdraws a draft or a waiting requisition (the approval request is closed).
  After a rejection the requester applies again: a new requisition linked to the old one, sent at once (BR-65), once per rejection.
- Fulfilment: holders of `requisitions.request.fulfil` whose scope reaches the requester; not the requester's own. They are told
  when a requisition is approved. The requester is told when it is fulfilled.
- Visibility: the requester (needs `requisitions.request.create`), holders of `view` or `fulfil` whose scope reaches the
  requester, and the people asked to decide it (engine). Out of scope is "not found". Drafts are never in the scoped list.
- Approvers named by person or access level need `requisitions.request.approve`; organizational rules (line manager, department
  head, branch head) need none. Top-management notice is not used (the handler has no `on_notice`).
- Report: count and estimated amount by type, department, status or month for submitted requisitions in a period (at most two
  years); CSV is formula-safe (`csv_cell`).

## 3. Tasks
- Task: title, description, assignee (an employee, optional), creator (user and the creator's employee), watchers (employees,
  at most 20), due date and optional time, priority, status (`todo`, `in_progress`, `blocked`, `done`, `cancelled`),
  `completed_at`, checklist (at most 50 items), comments, files (`tasks.attachment`), and `context_type`/`context_id` strings.
- Tasks does not depend on Projects. A module that owns a bigger record registers a `TaskContext` (`tasks.interface`) and
  calls `create_in_context`, `tasks_in_context`, `context_stats`, `context_workload`, `unassign_open_in_context`. The handlers are
  asked only while the owning module is enabled, so with Projects off a project task is an ordinary task (visible to its
  creator, assignee and watchers and to scope holders).
- Visibility: creator, assignee, watcher, a holder of `tasks.task.view` reaching the person the task belongs to (the assignee,
  else the creator while nobody is assigned), and whoever the context lets see it. Anyone else gets "not found".
- Assignment: yourself always; anyone else needs `tasks.task.assign` reaching them (or the context's rule). The same rule
  applies to watchers. `GET /tasks/assignable` lists who the caller may choose.
- Change: the creator, a holder of `tasks.task.manage` reaching the person, and the context's managers edit and delete. The
  assignee changes status and checklist ticks (and may comment and attach files). Watchers and viewers only read and comment.
- Done sets `completed_at`; reopening clears it. Deleting retires the task's files.
- Notifications (consumer-gated): assigned (`tasks.assigned`), comment (to assignee, creator and watchers, not the author),
  due tomorrow and overdue (job `tasks.reminders`, hourly). A task is reminded at most once per day; "due tomorrow" once per
  due date; "overdue" daily, three times at most; changing the due date or the assignee starts again. Unassigned tasks remind
  their creator. Nothing is sent for a finished or cancelled task.
- My tasks views: today, upcoming (after today, and without a date), overdue (all three: assigned to me, still open), all,
  assigned by me, watching, and one personal list. Personal lists (`tasks.personal-lists`): up to 30 per person, private to
  their owner, ordered; a list holds tasks the person may see; deleting a list keeps the tasks.
- Report: tasks by status, person, department or priority with total, open, done and overdue; scope `tasks.report.view`; CSV.

## 4. Projects
- Project: code (automatic `PRJ-NNNN` or typed, unique), name, description, owner (employee), department (optional), start and
  due date, status (`planned`, `active`, `on_hold`, `completed`, `cancelled`). Members: owner, manager, member, viewer. The owner
  is a member with role owner; handing over moves the role (the old owner becomes manager).
- Create: `projects.project.create`; the owner is the creator unless the create scope reaches someone else (then the creator
  becomes a manager). Visible to members and to holders of `view` or `manage` reaching the owner. Owner and managers (and `manage`
  holders reaching the owner) edit the project, its milestones and every task; only the owner (and `manage` holders) manage
  members; members add tasks; viewers read. A completed or cancelled project takes no new tasks.
- Tasks of a project are tasks with the project as context; they can be given only to non-viewer members (and the creator's own
  assignment rule is replaced by the project's). Removing a member un-assigns their open tasks in the project.
- Progress = (done tasks + done milestones) / (tasks + milestones); cancelled tasks are left out; shown with overdue tasks.
- Board: the project's tasks in columns to do / in progress / blocked / done (cancelled hidden).
- Delete: only a project that never had a task; otherwise cancel it.
- People picker (`GET /projects/people`): the caller, and people in the caller's `projects.project.create`, `manage`, `view` or
  `people.employee.view` scopes. **OPEN**: members may be any active employee in the PO's mind; this keeps the directory
  scoped.
- Report: projects by status with progress and overdue tasks, workload per person (open, done, overdue) for projects that are not
  completed or cancelled; CSV of either part.

## 5. Forms
- Form: name, description, audience (`everyone`, `departments` with their sub-departments, `branches`, `access_levels`), active,
  accepts submissions, requires approval, and fields (text, long text, whole and decimal number, date, yes/no, one choice, several
  choices, email, phone, file; required; help text; order). Answers are validated like requisition values; a phone is stored in
  E.164; a file field holds an uploaded file (`forms.attachment`) attached once.
- Fields of a form with submissions keep their type; a field and a choice that were used are retired, never removed. A form with
  submissions is closed or made inactive, not deleted.
- Filling needs `forms.submission.create` **and** the audience (the form is "not found" otherwise). A form with approval needs the
  submitter to be linked to an employee; it goes to the approval engine (subject `forms.submission`, default level: line manager,
  chain of command applies). The submitter withdraws a submission that waits. Submissions are never edited or deleted.
- Reading: the submitter, holders of `forms.submission.view` reaching the submitter, and the people asked to decide it. Managing a
  form (`forms.form.manage`) does not show the answers. CSV export of one form (formula-safe), audited.
- `GET /forms/access-levels` gives form managers the access levels an audience may name (the Administrator is not listed).

## 6. Permissions
None is in the Administrator baseline (no business-data permission is; the Administrator manages workflows only).
| Code | Scope | Notes |
|---|---|---|
| `requisitions.type.manage` | organization | |
| `requisitions.request.create` | own | the whole "my requisitions" area |
| `requisitions.request.view` | scoped | submitted requisitions of people in scope |
| `requisitions.request.fulfil` | scoped | |
| `requisitions.request.approve` | scoped | named approvers (person or access level) |
| `requisitions.report.view` | scoped | |
| `tasks.task.create` | own | the whole "my tasks" area and personal lists |
| `tasks.task.assign` | scoped | give tasks and add watchers |
| `tasks.task.view` | scoped | |
| `tasks.task.manage` | scoped | edit and delete other people's tasks |
| `tasks.report.view` | scoped | |
| `projects.project.create` | scoped | who may be the owner of a new project |
| `projects.project.view` | scoped | projects owned by people in scope (non-members) |
| `projects.project.manage` | scoped | |
| `projects.report.view` | scoped | |
| `forms.form.manage` | organization | |
| `forms.submission.create` | own | fill forms in the audience |
| `forms.submission.view` | scoped | |
| `forms.submission.approve` | scoped | named approvers |

`requisitions.type.manage` and `forms.form.manage` are organization-only (a grant at a narrower scope is refused), like
`hr.field.manage`: the types and forms are lists of the whole organization.

## 7. API (all under `/api/v1/`)
Requisitions: `requisitions/types` (GET authenticated, POST), `requisitions/types/<id>` (GET, PATCH, DELETE),
`requisitions/me` (GET, POST with `submit`), `requisitions/me/<id>` (GET, PATCH, DELETE), `.../submit`, `.../cancel`,
`.../resubmit`, `.../attachments`, `.../comments`, `requisitions` (scoped list), `requisitions/<id>` (GET), `.../comments`,
`.../fulfil`, `requisitions/reports/summary` and `.../export`.
Tasks: `tasks` (scoped list, POST), `tasks/me`, `tasks/assignable`, `tasks/lists` (GET, POST, PUT order),
`tasks/lists/<id>` (PATCH, DELETE), `.../items` (POST, PUT order), `.../items/<task>` (DELETE), `tasks/<id>` (GET, PATCH, DELETE),
`tasks/<id>/comments`, `tasks/<id>/attachments`, `tasks/reports/summary` and `.../export`.
Projects: `projects` (GET, POST), `projects/people`, `projects/<id>` (GET, PATCH, DELETE), `.../members`, `.../members/<employee>`
(PATCH, DELETE), `.../milestones`, `.../milestones/<id>` (PATCH, DELETE), `.../tasks` (GET, POST), `.../board`,
`projects/reports/summary` and `.../export?report=projects|workload`.
Forms: `forms` (GET, POST), `forms/access-levels`, `forms/<id>` (GET, PATCH, DELETE), `forms/open`, `forms/open/<id>` (GET, POST),
`forms/me/submissions` (GET), `.../<id>` (GET), `.../cancel`, `forms/submissions` (scoped list), `forms/submissions/<id>`,
`forms/submissions/export?form=`.
Audit codes: `requisition_type.*`, `requisition.*`, `task.*`, `task_list.*`, `project.*`, `project_member.*`,
`project_milestone.*`, `form.*`, `form_submission.*` (see `orgflow/modules/audit/actions.py`).

## 8. Demo data (development and test only; modules stay off until enabled)
`seed_demo_requisitions` (Purchase with an amount, Equipment, Training request), `seed_demo_tasks` (26 tasks across the hierarchy,
some overdue or due tomorrow), `seed_demo_projects` (one per branch: the branch head owns it, four members, five tasks, a
milestone), `seed_demo_forms` (IT support request with approval, Feedback without). All are called by `seed_demo_company`.
Grants added to the demo access levels:
| Access level | Added grants |
|---|---|
| Employee | create own requisitions, create own tasks (and personal lists), fill forms |
| Line Manager | requisitions view and approve (reports), tasks view and assign (reports), projects create and view (reports), form submissions approve (reports) |
| Department Head | the Line Manager set at department scope, plus requisitions fulfil, tasks manage, projects manage and the three reports (department) |
| Branch Manager | the same at branch scope |
| HR Manager | `forms.form.manage`, `requisitions.type.manage` (organization) |
| Management | `requisitions.report.view`, `tasks.report.view`, `projects.report.view` (organization) |
The Administrator and the Payroll Officer level hold none of them.

## 9. Open for the PO
1. One approval workflow for all requisition types (section 2); an amount threshold or per-type workflow needs a decision.
2. Who may be a project member (section 4, the people picker).
3. Whether anyone below organization level may manage types or forms (today: no, section 6).
4. Fulfilment is held by Department Heads and Branch Managers in the demo; the PO may prefer a purchasing role.
5. Reminders are in-app only (push follows the in-app item through the existing notifications path; the push text never names the
   task, BR-99).

## 10. Review fixes (2026-12-16)

- A personal task list shows and counts only tasks the person may still see (`access.visible`), so removal as watcher, reassignment, leaving a project or a narrower scope takes the task off the list.
- A task of an active context (a project) can be given, or have a watcher added, only as the context allows (non-viewer members); the caller's own `tasks.task.assign` reach does not widen that.
- Saving a task checks only a changed assignee and newly added watchers; the assignee's checklist edit accepts only ticks on the existing items (anything else is 403); reminder memory restarts only when the due date really changes.
- Requisition comments and history carry `author_name` and `by_name`; task comment authors are named for every author. A requisition is numbered with the organization's year. "Approved, waits to be fulfilled" goes only to holders of both fulfil and view (the detail route and screens need view).
- A typed project code never stops the automatic series (used codes are skipped); a typed code does not use up a number. The web keeps the draft it made when sending fails and updates it on the next press.
- Not changed (non-blocking, noted in the review): N1 and N2 query counts of open forms and task pages with many projects, N3 reports in SQL, N4 member add scope, N5 Administrator level as a form audience, N6 attachments of a deleted draft, N7 submissions without an employee, N8 requester comment notice, N9 reminder digest, N10 Android Home card and watcher list, N11 report department.
