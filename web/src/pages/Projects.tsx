import { useQueryPage, useQueryState } from "../queryState";
import {
  projectsBoard,
  projectsCreate,
  projectsDelete,
  projectsGet,
  projectsList,
  projectsMembersAdd,
  projectsMembersRemove,
  projectsMembersUpdate,
  projectsMilestonesCreate,
  projectsMilestonesDelete,
  projectsMilestonesUpdate,
  projectsPeople,
  projectsReportSummary,
  projectsTasksCreate,
  projectsTasksList,
  projectsUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileBarChart, FolderKanban, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { call } from "../api";
import { Combobox } from "../components/Combobox";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { TextArea } from "../components/LeaveBits";
import {
  PersonCombo,
  PersonSearch,
  TaskRow,
  statusOptions,
  useSetStatus,
} from "../components/TaskBits";
import { Tabs } from "../components/Tabs";
import { useToast } from "../components/Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { CsvButton, WorkStatus } from "../components/WorkBits";
import { departmentOptions, useDepartments } from "../data";
import { formatDate } from "../format";
import { can } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import {
  MEMBER_ROLES,
  PROJECT_STATUSES,
  as,
  useOn,
  type Page as PageOf,
  type Person,
  type Project,
  type Task,
} from "../workData";
import { NotFound } from "./Status";
import { FormProblem, useFormGuard } from "../components/formFocus";

const PAGE_SIZE = 20;

export function ProgressBar({ project }: { project: Project }) {
  const p = project.progress;
  return (
    <div className="progress" role="img" aria-label={t("prjProgressLabel", { percent: p.percent })}>
      <div className="progress-track">
        <div className="progress-bar" style={{ width: `${p.percent}%` }} />
      </div>
      <span className="progress-text">{p.percent}%</span>
    </div>
  );
}

export function useProjectPeople(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["projects", "people"],
    queryFn: () => call(projectsPeople({})).then((r) => as<Person[]>(r)),
  });
}

/** Projects I belong to or may see, and a way to start one. */
export function ProjectsPage() {
  const on = useOn("projects", "projects");
  const { me } = useSession();
  const departments = useDepartments();
  const people = useProjectPeople(on && can(me, "projects.project.create"));
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [status, setStatus] = useQueryState("status", "");
  const [page, setPage] = useQueryPage();
  const [form, setForm] = useState<{
    name: string;
    description: string;
    owner: string;
    department: string;
    start: string;
    due: string;
  } | null>(null);
  const list = useQuery({
    enabled: on,
    queryKey: ["projects", "list", { status, page }],
    queryFn: () =>
      call(
        projectsList({ query: { status: status || undefined, page, page_size: PAGE_SIZE } }),
      ).then((r) => as<PageOf<Project>>(r)),
    retry: false,
  });
  const create = useMutation({
    mutationFn: (f: NonNullable<typeof form>) =>
      call(
        projectsCreate({
          body: {
            name: f.name,
            description: f.description,
            owner_id: f.owner || undefined,
            department_id: f.department || null,
            start_on: f.start || null,
            due_on: f.due || null,
          },
        }),
      ),
    onSuccess: (made) => {
      toast(t("prjCreated"));
      setForm(null);
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      navigate(`/projects/${as<{ id: string }>(made).id}`);
    },
  });
  if (!on) return <NotFound />;
  const rows = list.data?.results ?? [];
  return (
    <Page
      title={t("prjTitle")}
      description={t("prjDescription")}
      actions={
        can(me, "projects.project.create") ? (
          <Button
            kind="primary"
            icon={Plus}
            onClick={() => {
              create.reset();
              setForm({ name: "", description: "", owner: "", department: "", start: "", due: "" });
            }}
          >
            {t("prjNew")}
          </Button>
        ) : null
      }
    >
      <SectionCard flush>
        <div className="toolbar">
          <FilterSelect
            label={t("prjStatus")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("reqAllStatuses") },
              ...PROJECT_STATUSES.map((s) => ({ value: s, label: t(`workStatus.${s}`) })),
            ]}
          />
        </div>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={FolderKanban} title={t("prjNone")} body={t("prjNoneBody")} />
        ) : (
          <>
            <TableWrap label={t("prjTitle")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("prjCode")}</th>
                    <th scope="col">{t("prjName")}</th>
                    <th scope="col">{t("prjOwner")}</th>
                    <th scope="col">{t("prjDue")}</th>
                    <th scope="col">{t("prjProgress")}</th>
                    <th scope="col">{t("prjStatus")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id}>
                      <td>{p.code}</td>
                      <th scope="row">
                        <Link to={`/projects/${p.id}`}>{p.name}</Link>
                      </th>
                      <td>{p.owner.full_name}</td>
                      <td>{p.due_on ? formatDate(p.due_on) : ""}</td>
                      <td>
                        <ProgressBar project={p} />
                      </td>
                      <td>
                        <WorkStatus status={p.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              count={list.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
      <Modal open={form !== null} title={t("prjNew")} onClose={() => setForm(null)}>
        {form ? (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate(form);
            }}
            noValidate
          >
            <TextField
              label={t("prjName")}
              value={form.name}
              maxLength={150}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              error={fieldError(create.error, "name")}
            />
            <TextArea
              label={t("prjDescriptionField")}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
            <PersonSearch
              label={t("prjOwner")}
              value={form.owner}
              source="projects"
              known={people.data ?? []}
              onChange={(owner) => setForm({ ...form, owner })}
              placeholder={t("prjOwnerMe")}
            />
            <Combobox
              label={t("department")}
              options={departmentOptions(departments.data)}
              value={form.department}
              onChange={(department) => setForm({ ...form, department })}
              placeholder={t("choose")}
              clearable
            />
            <div className="field-row">
              <TextField
                label={t("prjStart")}
                type="date"
                value={form.start}
                onChange={(e) => setForm({ ...form, start: e.target.value })}
              />
              <TextField
                label={t("prjDueDate")}
                type="date"
                value={form.due}
                onChange={(e) => setForm({ ...form, due: e.target.value })}
                error={fieldError(create.error, "due_on")}
              />
            </div>
            <ErrorBanner error={create.error} />
            <div className="dialog-actions">
              <Button onClick={() => setForm(null)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit" busy={create.isPending}>
                {t("create")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
    </Page>
  );
}

/** One project: overview, board, tasks, members and milestones. */
export function ProjectPage() {
  const { id = "" } = useParams();
  const on = useOn("projects", "projects");
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState("overview");
  const detail = useQuery({
    enabled: on,
    queryKey: ["projects", "one", id],
    queryFn: () => call(projectsGet({ path: { project_id: id } })).then((r) => as<Project>(r)),
    retry: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["projects"] });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      call(projectsUpdate({ path: { project_id: id }, body })),
    onSuccess: () => {
      toast(t("prjSaved"));
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => call(projectsDelete({ path: { project_id: id } })),
    onSuccess: () => {
      navigate("/projects");
      void refresh();
    },
  });
  if (!on) return <NotFound />;
  if (detail.isPending) return <Loading />;
  const project = detail.data;
  if (detail.error || !project) return <NotFound />;
  return (
    <Page
      title={project.name}
      description={`${project.code} · ${project.owner.full_name}`}
      back={{ to: "/projects", label: t("prjBack") }}
      actions={
        project.can_manage_members ? (
          <Button kind="danger" icon={Trash2} onClick={() => setConfirmDelete(true)}>
            {t("delete")}
          </Button>
        ) : null
      }
    >
      <ErrorBanner error={patch.error} />
      <Tabs
        label={t("prjTitle")}
        active={tab}
        onChange={setTab}
        tabs={[
          {
            key: "overview",
            label: t("prjTabOverview"),
            panel: <Overview project={project} onPatch={patch.mutate} />,
          },
          {
            key: "board",
            label: t("prjTabBoard"),
            panel: tab === "board" ? <Board project={project} /> : null,
          },
          {
            key: "tasks",
            label: t("prjTabTasks"),
            panel: tab === "tasks" ? <ProjectTasks project={project} /> : null,
          },
          { key: "members", label: t("prjTabMembers"), panel: <Members project={project} /> },
          {
            key: "milestones",
            label: t("prjTabMilestones"),
            panel: <Milestones project={project} />,
          },
        ]}
      />
      <ConfirmDialog
        open={confirmDelete}
        title={t("prjDeleteTitle")}
        body={t("prjDeleteBody")}
        confirmLabel={t("delete")}
        danger
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onConfirm={() => remove.mutate()}
        onCancel={() => {
          remove.reset();
          setConfirmDelete(false);
        }}
      />
    </Page>
  );
}

function Overview({
  project,
  onPatch,
}: {
  project: Project;
  onPatch: (body: Record<string, unknown>) => void;
}) {
  const p = project.progress;
  return (
    <SectionCard title={t("prjTabOverview")}>
      <ProgressBar project={project} />
      <p>
        {t("prjProgressDetail", {
          tasksDone: p.tasks_done,
          tasks: p.tasks_total,
          milestonesDone: p.milestones_done,
          milestones: p.milestones_total,
          overdue: p.tasks_overdue,
        })}
      </p>
      <dl className="detail-list">
        <div className="detail-row">
          <dt>{t("prjStatus")}</dt>
          <dd>
            {project.can_edit ? (
              <SelectField
                label={t("prjStatus")}
                value={project.status}
                onChange={(e) => onPatch({ status: e.target.value })}
                options={PROJECT_STATUSES.map((s) => ({ value: s, label: t(`workStatus.${s}`) }))}
              />
            ) : (
              <WorkStatus status={project.status} />
            )}
          </dd>
        </div>
        <div className="detail-row">
          <dt>{t("prjOwner")}</dt>
          <dd>{project.owner.full_name}</dd>
        </div>
        <div className="detail-row">
          <dt>{t("department")}</dt>
          <dd>{project.department?.name ?? "—"}</dd>
        </div>
        <div className="detail-row">
          <dt>{t("prjStart")}</dt>
          <dd>{project.start_on ? formatDate(project.start_on) : "—"}</dd>
        </div>
        <div className="detail-row">
          <dt>{t("prjDueDate")}</dt>
          <dd>{project.due_on ? formatDate(project.due_on) : "—"}</dd>
        </div>
      </dl>
      {project.description ? <p>{project.description}</p> : null}
    </SectionCard>
  );
}

function Board({ project }: { project: Project }) {
  const set = useSetStatus();
  const board = useQuery({
    queryKey: ["projects", "board", project.id],
    queryFn: () =>
      call(projectsBoard({ path: { project_id: project.id } })).then((r) =>
        as<{ columns: { status: string; label: string; tasks: Task[] }[] }>(r),
      ),
  });
  if (board.isPending) return <Loading />;
  return (
    <div className="board" role="group" aria-label={t("prjTabBoard")}>
      {(board.data?.columns ?? []).map((column) => (
        <section
          key={column.status}
          className="board-column"
          aria-label={t(`workStatus.${column.status}` as MessageKey)}
        >
          <h3>
            {t(`workStatus.${column.status}` as MessageKey)}{" "}
            <span className="muted">({column.tasks.length})</span>
          </h3>
          <ul>
            {column.tasks.map((task) => (
              <li key={task.id} className="board-card">
                <Link to={`/tasks/${task.id}`}>{task.title}</Link>
                {task.assignee ? <span className="muted">{task.assignee.full_name}</span> : null}
                {task.can_progress ? (
                  <FilterSelect
                    label={t("prjMoveTask", { title: task.title })}
                    value={task.status}
                    onChange={(e) => set.mutate({ id: task.id, status: e.target.value })}
                    options={statusOptions()}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ProjectTasks({ project }: { project: Project }) {
  const formGuard = useFormGuard();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState("");
  const [due, setDue] = useState("");
  const tasks = useQuery({
    queryKey: ["projects", "tasks", project.id],
    queryFn: () =>
      call(projectsTasksList({ path: { project_id: project.id } })).then(
        (r) => as<{ tasks: Task[] }>(r).tasks,
      ),
  });
  const add = useMutation({
    mutationFn: () =>
      call(
        projectsTasksCreate({
          path: { project_id: project.id },
          body: { title, assignee_id: assignee || null, due_on: due || null } as { title: string },
        }),
      ),
    onSuccess: () => {
      setTitle("");
      setAssignee("");
      setDue("");
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
  const members = (project.members ?? []).filter((m) => m.role !== "viewer").map((m) => m.employee);
  return (
    <SectionCard title={t("prjTabTasks")}>
      {project.can_add_tasks ? (
        <form
          className="task-quick"
          onSubmit={(e) => {
            e.preventDefault();
            if (!formGuard.check([[!!title.trim(), t("needTitle")]])) return;
            if (title.trim()) add.mutate();
          }}
        >
          <TextField
            label={t("tskQuickAdd")}
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
          <PersonCombo
            label={t("tskAssignee")}
            value={assignee}
            people={members}
            onChange={setAssignee}
          />
          <TextField
            label={t("tskDue")}
            type="date"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
          <FormProblem problem={formGuard.problem} />
          <Button kind="primary" type="submit" icon={Plus} busy={add.isPending}>
            {t("tskAdd")}
          </Button>
        </form>
      ) : null}
      <ErrorBanner error={add.error} />
      {tasks.isPending ? (
        <Loading />
      ) : (tasks.data ?? []).length === 0 ? (
        <p className="muted">{t("prjNoTasks")}</p>
      ) : (
        <ul className="task-list">
          {(tasks.data ?? []).map((task) => (
            <TaskRow key={task.id} task={task} />
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function Members({ project }: { project: Project }) {
  const formGuard = useFormGuard();
  const queryClient = useQueryClient();
  const people = useProjectPeople(project.can_manage_members);
  const [pick, setPick] = useState("");
  const [role, setRole] = useState("member");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["projects"] });
  const add = useMutation({
    mutationFn: () =>
      call(
        projectsMembersAdd({
          path: { project_id: project.id },
          body: { employee_id: pick, role: role as "manager" },
        }),
      ),
    onSuccess: () => {
      setPick("");
      void refresh();
    },
  });
  const change = useMutation({
    mutationFn: ({ id, value }: { id: string; value: string }) =>
      call(
        projectsMembersUpdate({
          path: { project_id: project.id, employee_id: id },
          body: { role: value as "manager" },
        }),
      ),
    onSuccess: () => void refresh(),
  });
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) =>
      call(projectsMembersRemove({ path: { project_id: project.id, employee_id: id } })),
    onSuccess: () => {
      setRemoving(null);
      void refresh();
    },
  });
  const have = new Set((project.members ?? []).map((m) => m.employee.id));
  return (
    <SectionCard title={t("prjTabMembers")}>
      <ConfirmDialog
        open={removing !== null}
        title={t("cfmRemoveMemberTitle", { name: removing?.name ?? "" })}
        body={t("cfmRemoveMemberBody")}
        confirmLabel={t("prjRemoveMember")}
        danger
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onConfirm={() => removing && remove.mutate(removing.id)}
        onCancel={() => {
          remove.reset();
          setRemoving(null);
        }}
      />
      <ErrorBanner error={change.error ?? remove.error} />
      <ul className="member-list">
        {(project.members ?? []).map((m) => (
          <li key={m.employee.id}>
            <span>{m.employee.full_name}</span>
            {m.role === "owner" || !project.can_manage_members ? (
              <span className="chip chip-quiet">{t(`prjRole.${m.role}` as "prjRole.owner")}</span>
            ) : (
              <>
                <FilterSelect
                  label={t("prjRoleOf", { name: m.employee.full_name })}
                  value={m.role}
                  onChange={(e) => change.mutate({ id: m.employee.id, value: e.target.value })}
                  options={MEMBER_ROLES.map((r) => ({
                    value: r,
                    label: t(`prjRole.${r}` as "prjRole.owner"),
                  }))}
                />
                <Button
                  kind="ghost"
                  onClick={() => setRemoving({ id: m.employee.id, name: m.employee.full_name })}
                >
                  {t("prjRemoveMember")}
                  <span className="sr-only"> {m.employee.full_name}</span>
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      {project.can_manage_members ? (
        <form
          className="task-quick"
          onSubmit={(e) => {
            e.preventDefault();
            if (!formGuard.check([[!!pick, t("needPerson")]])) return;
            if (pick) add.mutate();
          }}
        >
          <PersonSearch
            label={t("prjAddMember")}
            value={pick}
            source="projects"
            known={people.data ?? []}
            exclude={have}
            onChange={setPick}
          />
          <SelectField
            label={t("prjRole")}
            value={role}
            onChange={(e) => setRole(e.target.value)}
            options={MEMBER_ROLES.map((r) => ({
              value: r,
              label: t(`prjRole.${r}` as "prjRole.owner"),
            }))}
          />
          <FormProblem problem={formGuard.problem} />
          <Button kind="primary" type="submit" icon={Plus} busy={add.isPending}>
            {t("prjAddMemberButton")}
          </Button>
        </form>
      ) : null}
      <ErrorBanner error={add.error} />
    </SectionCard>
  );
}

function Milestones({ project }: { project: Project }) {
  const formGuard = useFormGuard();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [due, setDue] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["projects"] });
  const add = useMutation({
    mutationFn: () =>
      call(
        projectsMilestonesCreate({
          path: { project_id: project.id },
          body: { name, due_on: due || null },
        }),
      ),
    onSuccess: () => {
      setName("");
      setDue("");
      void refresh();
    },
  });
  const tick = useMutation({
    mutationFn: ({ id, done }: { id: string; done: boolean }) =>
      call(
        projectsMilestonesUpdate({
          path: { project_id: project.id, milestone_id: id },
          body: { done },
        }),
      ),
    onSuccess: () => void refresh(),
  });
  const drop = useMutation({
    mutationFn: (id: string) =>
      call(projectsMilestonesDelete({ path: { project_id: project.id, milestone_id: id } })),
    onSuccess: () => void refresh(),
  });
  return (
    <SectionCard title={t("prjTabMilestones")}>
      <ErrorBanner error={tick.error ?? drop.error} />
      {(project.milestones ?? []).length === 0 ? (
        <p className="muted">{t("prjNoMilestones")}</p>
      ) : null}
      <ul className="milestone-list">
        {(project.milestones ?? []).map((m) => (
          <li key={m.id}>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={m.done}
                disabled={!project.can_edit}
                onChange={(e) => tick.mutate({ id: m.id, done: e.target.checked })}
              />
              <span>
                {m.name}
                {m.due_on ? ` · ${formatDate(m.due_on)}` : ""}
              </span>
            </label>
            {project.can_edit ? (
              <Button kind="ghost" onClick={() => drop.mutate(m.id)}>
                {t("delete")}
                <span className="sr-only"> {m.name}</span>
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {project.can_edit ? (
        <form
          className="task-quick"
          onSubmit={(e) => {
            e.preventDefault();
            if (!formGuard.check([[!!name.trim(), t("needName")]])) return;
            if (name.trim()) add.mutate();
          }}
        >
          <TextField
            label={t("prjMilestoneName")}
            value={name}
            maxLength={150}
            onChange={(e) => setName(e.target.value)}
          />
          <TextField
            label={t("tskDue")}
            type="date"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
          <FormProblem problem={formGuard.problem} />
          <Button kind="primary" type="submit" icon={Plus} busy={add.isPending}>
            {t("prjAddMilestone")}
          </Button>
        </form>
      ) : null}
      <ErrorBanner error={add.error} />
    </SectionCard>
  );
}

type Report = {
  by_status: { status: string; count: number }[];
  projects: {
    id: string;
    code: string;
    name: string;
    status: string;
    owner: string;
    due_on: string | null;
    tasks_total: number;
    tasks_done: number;
    tasks_overdue: number;
    progress: number;
  }[];
  workload: {
    employee_id: string | null;
    name: string;
    open: number;
    done: number;
    overdue: number;
  }[];
};

export function ProjectReport() {
  const on = useOn("projects", "reports");
  const { me } = useSession();
  const report = useQuery({
    enabled: on,
    queryKey: ["projects", "report"],
    queryFn: () => call(projectsReportSummary({})).then((r) => as<Report>(r)),
    retry: false,
  });
  if (!on || !can(me, "projects.report.view")) return <NotFound />;
  const data = report.data;
  return (
    <Page
      title={t("prjReport")}
      description={t("prjReportDescription")}
      actions={
        <>
          <CsvButton
            label={t("prjCsvProjects")}
            name="projects-projects.csv"
            path="/api/v1/projects/reports/summary/export?report=projects"
          />
          <CsvButton
            label={t("prjCsvWorkload")}
            name="projects-workload.csv"
            path="/api/v1/projects/reports/summary/export?report=workload"
          />
        </>
      }
    >
      <ErrorBanner error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : !data || data.projects.length === 0 ? (
        <EmptyState icon={FileBarChart} title={t("noReportRows")} body={t("noReportRowsBody")} />
      ) : (
        <>
          <SectionCard title={t("prjByStatus")}>
            <ul className="stat-strip">
              {data.by_status.map((s) => (
                <li key={s.status}>
                  <strong>{s.count}</strong> {t(`workStatus.${s.status}` as MessageKey)}
                </li>
              ))}
            </ul>
          </SectionCard>
          <SectionCard title={t("prjTitle")} flush>
            <TableWrap label={t("prjTitle")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("prjName")}</th>
                    <th scope="col">{t("prjOwner")}</th>
                    <th scope="col">{t("prjStatus")}</th>
                    <th scope="col" className="cell-num">
                      {t("prjTasksCol")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("tskOverdue")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("prjProgress")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.projects.map((p) => (
                    <tr key={p.id}>
                      <th scope="row">
                        <Link to={`/projects/${p.id}`}>
                          {p.code} {p.name}
                        </Link>
                      </th>
                      <td>{p.owner}</td>
                      <td>
                        <WorkStatus status={p.status} />
                      </td>
                      <td className="cell-num">
                        {p.tasks_done}/{p.tasks_total}
                      </td>
                      <td className="cell-num">{p.tasks_overdue}</td>
                      <td className="cell-num">{p.progress}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </SectionCard>
          <SectionCard title={t("prjWorkload")} flush>
            <TableWrap label={t("prjWorkload")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("prjPerson")}</th>
                    <th scope="col" className="cell-num">
                      {t("tskReportOpen")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("tskReportDone")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("tskOverdue")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.workload.map((w) => (
                    <tr key={w.employee_id ?? "none"}>
                      <th scope="row">{w.name}</th>
                      <td className="cell-num">{w.open}</td>
                      <td className="cell-num">{w.done}</td>
                      <td className="cell-num">{w.overdue}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </SectionCard>
        </>
      )}
    </Page>
  );
}
