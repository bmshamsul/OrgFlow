/** Projects on the phone: the list, a new project, one project (overview, board, tasks, members,
 * milestones) and the report. A project's tasks are ordinary tasks; the server decides who may see
 * and change what. */
import {
  projectsBoard,
  projectsCreate,
  projectsDelete,
  projectsMembersAdd,
  projectsMembersRemove,
  projectsMembersUpdate,
  projectsMilestonesCreate,
  projectsMilestonesDelete,
  projectsMilestonesUpdate,
  projectsReportExport,
  projectsTasksList,
  projectsTasksCreate,
  projectsUpdate,
} from "@orgflow/api-client";
import { FileBarChart, FolderKanban, Plus } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Share, StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad } from "../admin/api";
import { longDay } from "../format";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  CheckRow,
  ConfirmDialog,
  DateField,
  EmptyState,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  PageHeader,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  Skeleton,
  SkeletonRows,
  TabsBar,
  TextField,
  Txt,
} from "../ui";
import {
  PAGE_SIZE,
  loadProject,
  loadProjectPeople,
  loadProjectReport,
  loadProjects,
  wcall,
} from "./api";
import { WorkStatus, statusLabel, usePageFeed, useSettled } from "./Bits";
import { MEMBER_ROLES, PROJECT_STATUSES, type Person, type Project, type Task } from "./model";

const progressText = (p: Project): string =>
  t("prjProgressText", {
    percent: p.progress.percent,
    tasksDone: p.progress.tasks_done,
    tasks: p.progress.tasks_total,
    milestonesDone: p.progress.milestones_done,
    milestones: p.progress.milestones_total,
    overdue: p.progress.tasks_overdue,
  });

export function ProjectList({ canCreate }: { canCreate: boolean }) {
  const feed = usePageFeed<Project>((page) => loadProjects(page, ""), "all", PAGE_SIZE);
  return (
    <Screen
      testID="projects"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={
        canCreate ? (
          <Fab
            label={t("prjNew")}
            icon={Plus}
            onPress={() => router.push("/projects/new")}
            testID="project-new"
          />
        ) : undefined
      }
    >
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={FolderKanban} title={t("prjNone")} testID="projects-empty" />
        ) : (
          <>
            <ListGroup>
              {feed.rows.map((p) => (
                <ListRow
                  key={p.id}
                  icon={FolderKanban}
                  title={`${p.code} ${p.name}`}
                  subtitle={`${p.owner.full_name} · ${p.progress.percent}% · ${statusLabel(p.status)}`}
                  onPress={() => router.push({ pathname: "/project/[id]", params: { id: p.id } })}
                  testID={`project-${p.id}`}
                />
              ))}
            </ListGroup>
            {feed.hasMore ? (
              <View style={styles.pad}>
                <Button label={t("loadMore")} kind="outlined" onPress={feed.more} />
              </View>
            ) : null}
          </>
        )}
      </SectionCard>
    </Screen>
  );
}

export function ProjectCreate() {
  const people = useLoad(() => loadProjectPeople(), "people");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [owner, setOwner] = useState("");
  const [start, setStart] = useState("");
  const [due, setDue] = useState("");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function create() {
    setBusy(true);
    setError("");
    setErrors({});
    const result = await call(
      projectsCreate({
        body: {
          name,
          description,
          owner_id: owner || undefined,
          start_on: start || null,
          due_on: due || null,
        },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result));
      setError(errorText(result));
      return;
    }
    router.replace({
      pathname: "/project/[id]",
      params: { id: (result.data as unknown as { id: string }).id },
    });
  }

  return (
    <Screen testID="project-create">
      <TextField
        label={t("prjName")}
        value={name}
        maxLength={150}
        onChangeText={setName}
        error={errors.name}
        testID="project-name"
      />
      <TextField
        label={t("prjDescriptionField")}
        value={description}
        multiline
        textAlignVertical="top"
        onChangeText={setDescription}
        testID="project-description"
      />
      <PickerField
        label={t("prjOwner")}
        value={(people.data ?? []).find((p) => p.id === owner)?.full_name ?? t("prjOwnerMe")}
        error={errors.owner_id}
        onPress={() => setPicking(true)}
        testID="project-owner"
      />
      <Picker
        visible={picking}
        title={t("prjOwner")}
        options={(people.data ?? []).map((p) => ({ key: p.id, label: p.full_name }))}
        selected={owner || null}
        clearLabel={t("prjOwnerMe")}
        searchable
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          setOwner(key ?? "");
        }}
      />
      <DateField label={t("prjStart")} value={start} onChange={setStart} testID="project-start" />
      <DateField
        label={t("prjDueDate")}
        value={due}
        onChange={setDue}
        error={errors.due_on}
        testID="project-due"
      />
      {error ? <ErrorText testID="project-error">{error}</ErrorText> : null}
      <Button
        label={t("prjNew")}
        busy={busy}
        missing={!name.trim() ? t("missingName") : null}
        onPress={() => void create()}
        testID="project-create-button"
      />
    </Screen>
  );
}

export function ProjectDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad(() => loadProject(String(id)), String(id));
  const [tab, setTab] = useState("overview");
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [statusOpen, setStatusOpen] = useState(false);
  const p = loaded.data;
  if (!p)
    return (
      <Screen testID="project">
        {loaded.failed ? (
          <>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </>
        ) : (
          <Skeleton height={200} />
        )}
      </Screen>
    );
  return (
    <Screen
      testID="project"
      refreshing={false}
      onRefresh={loaded.reload}
      header={
        <TabsBar
          value={tab}
          onChange={setTab}
          tabs={[
            { key: "overview", label: t("prjTabOverview"), testID: "project-tab-overview" },
            { key: "board", label: t("prjTabBoard"), testID: "project-tab-board" },
            { key: "tasks", label: t("prjTabTasks"), testID: "project-tab-tasks" },
            { key: "members", label: t("prjTabMembers"), testID: "project-tab-members" },
            { key: "milestones", label: t("prjTabMilestones"), testID: "project-tab-milestones" },
          ]}
        />
      }
    >
      <PageHeader icon={FolderKanban} title={p.name} subtitle={`${p.code} · ${p.owner.full_name}`}>
        <WorkStatus status={p.status} />
      </PageHeader>
      {tab === "overview" ? (
        <>
          <SectionCard padded={false}>
            <ListGroup>
              <ListRow
                title={t("prjTabOverview")}
                value={progressText(p)}
                testID="project-progress"
              />
              {p.department ? (
                <ListRow title={t("prjDepartment")} value={p.department.name} />
              ) : null}
              {p.start_on ? <ListRow title={t("prjStart")} value={longDay(p.start_on)} /> : null}
              {p.due_on ? <ListRow title={t("prjDueDate")} value={longDay(p.due_on)} /> : null}
              {p.description ? (
                <ListRow title={t("prjDescriptionField")} value={p.description} />
              ) : null}
            </ListGroup>
          </SectionCard>
          {p.can_edit ? (
            <>
              <PickerField
                label={t("prjStatus")}
                value={statusLabel(p.status)}
                onPress={() => setStatusOpen(true)}
                testID="project-status"
              />
              <Picker
                visible={statusOpen}
                title={t("prjStatus")}
                options={PROJECT_STATUSES.map((key) => ({ key, label: statusLabel(key) }))}
                selected={p.status}
                onClose={() => setStatusOpen(false)}
                onSelect={(key) => {
                  setStatusOpen(false);
                  if (!key) return;
                  void call(
                    projectsUpdate({ path: { project_id: p.id }, body: { status: key } }),
                  ).then((r) => {
                    if (r.ok) loaded.reload();
                    else setError(errorText(r));
                  });
                }}
                testID="project-status-picker"
              />
            </>
          ) : null}
          {p.can_manage_members ? (
            <Button
              label={t("delete")}
              kind="danger"
              onPress={() => setConfirm(true)}
              testID="project-delete"
            />
          ) : null}
          {error ? <ErrorText>{error}</ErrorText> : null}
        </>
      ) : null}
      {tab === "board" ? <Board project={p} /> : null}
      {tab === "tasks" ? <ProjectTasks project={p} reload={loaded.reload} /> : null}
      {tab === "members" ? <Members project={p} reload={loaded.reload} /> : null}
      {tab === "milestones" ? <Milestones project={p} reload={loaded.reload} /> : null}
      <ConfirmDialog
        visible={confirm}
        title={t("prjDeleteTitle")}
        body={t("prjDeleteBody")}
        confirmLabel={t("delete")}
        danger
        error={error}
        onConfirm={() =>
          void call(projectsDelete({ path: { project_id: p.id } })).then((r) => {
            if (r.ok) router.back();
            else setError(errorText(r));
          })
        }
        onCancel={() => setConfirm(false)}
        testID="project-confirm"
      />
    </Screen>
  );
}

function Board({ project }: { project: Project }) {
  const board = useLoad(
    () =>
      wcall<{ columns: { status: string; label: string; tasks: Task[] }[] }>(
        projectsBoard({ path: { project_id: project.id } }),
      ),
    project.id,
  );
  if (board.loading) return <SkeletonRows count={3} />;
  return (
    <>
      {(board.data?.columns ?? []).map((column) => (
        <SectionCard
          key={column.status}
          title={`${statusLabel(column.status)} (${column.tasks.length})`}
          padded={false}
          testID={`board-${column.status}`}
        >
          <ListGroup>
            {column.tasks.length === 0 ? (
              <ListRow title={t("workNothingHere")} chevron={false} />
            ) : (
              column.tasks.map((task) => (
                <ListRow
                  key={task.id}
                  title={task.title}
                  subtitle={task.assignee?.full_name}
                  onPress={() => router.push({ pathname: "/task/[id]", params: { id: task.id } })}
                  testID={`board-task-${task.id}`}
                />
              ))
            )}
          </ListGroup>
        </SectionCard>
      ))}
    </>
  );
}

function ProjectTasks({ project, reload }: { project: Project; reload: () => void }) {
  const tasks = useLoad(
    () => wcall<{ tasks: Task[] }>(projectsTasksList({ path: { project_id: project.id } })),
    project.id,
  );
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState("");
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const members = (project.members ?? []).filter((m) => m.role !== "viewer").map((m) => m.employee);
  async function add() {
    setError("");
    const result = await call(
      projectsTasksCreate({
        path: { project_id: project.id },
        body: { title, assignee_id: assignee || null } as { title: string },
      }),
    );
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setTitle("");
    setAssignee("");
    tasks.reload();
    reload();
  }
  return (
    <>
      {project.can_add_tasks ? (
        <SectionCard>
          <TextField
            label={t("tskQuickAdd")}
            value={title}
            maxLength={200}
            onChangeText={setTitle}
            testID="project-task-title"
          />
          <PickerField
            label={t("tskAssignee")}
            value={members.find((m) => m.id === assignee)?.full_name ?? t("tskNobody")}
            onPress={() => setPicking(true)}
            testID="project-task-assignee"
          />
          <Picker
            visible={picking}
            title={t("tskAssignee")}
            options={members.map((m) => ({ key: m.id, label: m.full_name }))}
            selected={assignee || null}
            clearLabel={t("tskNobody")}
            onClose={() => setPicking(false)}
            onSelect={(key) => {
              setPicking(false);
              setAssignee(key ?? "");
            }}
          />
          {error ? <ErrorText testID="project-task-error">{error}</ErrorText> : null}
          <Button
            label={t("tskAdd")}
            missing={!title.trim() ? t("missingTitle") : null}
            onPress={() => void add()}
            testID="project-task-add"
          />
        </SectionCard>
      ) : null}
      <SectionCard padded={false}>
        <ListGroup>
          {(tasks.data?.tasks ?? []).length === 0 ? (
            <ListRow title={t("prjNoTasks")} chevron={false} />
          ) : (
            (tasks.data?.tasks ?? []).map((task) => (
              <ListRow
                key={task.id}
                title={task.title}
                subtitle={[task.assignee?.full_name, statusLabel(task.status)]
                  .filter(Boolean)
                  .join(" · ")}
                onPress={() => router.push({ pathname: "/task/[id]", params: { id: task.id } })}
                testID={`project-task-${task.id}`}
              />
            ))
          )}
        </ListGroup>
      </SectionCard>
    </>
  );
}

function Members({ project, reload }: { project: Project; reload: () => void }) {
  const people = useLoad(() => loadProjectPeople(), "people", project.can_manage_members);
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState<Person[]>([]);
  const q = useSettled(typed);
  const found = useLoad(
    () => loadProjectPeople(q),
    `people:${q}`,
    project.can_manage_members && q !== "",
  );
  const [pick, setPick] = useState("");
  const [role, setRole] = useState("member");
  const [picking, setPicking] = useState(false);
  const [rolePick, setRolePick] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const have = new Set((project.members ?? []).map((m) => m.employee.id));
  const pool: Person[] = q ? (found.data ?? []) : (people.data ?? []);
  const candidates: Person[] = pool.filter((p) => !have.has(p.id));
  const chosenName = [...candidates, ...picked].find((p) => p.id === pick)?.full_name ?? "";
  const roleOptions = MEMBER_ROLES.map((key) => ({
    key,
    label: t(`prjRole.${key}` as MessageKey),
  }));
  async function run(request: Promise<unknown>) {
    setError("");
    const result = await call(request as Promise<{ data?: unknown; response?: Response }>);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    reload();
  }
  return (
    <>
      <SectionCard padded={false}>
        <ListGroup>
          {(project.members ?? []).map((m) => (
            <ListRow
              key={m.employee.id}
              title={m.employee.full_name}
              value={t(`prjRole.${m.role}` as MessageKey)}
              onPress={
                project.can_manage_members && m.role !== "owner"
                  ? () => setEditing(m.employee.id)
                  : undefined
              }
              testID={`member-${m.employee.id}`}
            />
          ))}
        </ListGroup>
      </SectionCard>
      <Picker
        visible={editing !== null}
        title={t("prjRole")}
        options={roleOptions}
        selected={(project.members ?? []).find((m) => m.employee.id === editing)?.role ?? null}
        clearLabel={t("prjRemoveMember")}
        onClose={() => setEditing(null)}
        onSelect={(key) => {
          const target = editing;
          setEditing(null);
          if (!target) return;
          void run(
            key
              ? projectsMembersUpdate({
                  path: { project_id: project.id, employee_id: target },
                  body: { role: key as "manager" },
                })
              : projectsMembersRemove({ path: { project_id: project.id, employee_id: target } }),
          );
        }}
        testID="member-role-picker"
      />
      {project.can_manage_members ? (
        <SectionCard title={t("prjAddMember")}>
          <PickerField
            label={t("prjAddMember")}
            value={chosenName}
            onPress={() => setPicking(true)}
            testID="member-pick"
          />
          <Picker
            visible={picking}
            title={t("prjAddMember")}
            options={candidates.map((p) => ({ key: p.id, label: p.full_name }))}
            selected={pick || null}
            searchable
            onSearch={setTyped}
            loading={q !== "" && found.loading}
            onClose={() => setPicking(false)}
            onSelect={(key) => {
              setPicking(false);
              const chosen = candidates.find((p) => p.id === key);
              if (chosen) setPicked((all) => [...all, chosen]);
              setPick(key ?? "");
            }}
            testID="member-pick-picker"
          />
          <PickerField
            label={t("prjRole")}
            value={t(`prjRole.${role}` as MessageKey)}
            onPress={() => setRolePick(true)}
            testID="member-role"
          />
          <Picker
            visible={rolePick}
            title={t("prjRole")}
            options={roleOptions}
            selected={role}
            onClose={() => setRolePick(false)}
            onSelect={(key) => {
              setRolePick(false);
              if (key) setRole(key);
            }}
          />
          {error ? <ErrorText testID="member-error">{error}</ErrorText> : null}
          <Button
            label={t("prjAddMember")}
            missing={!pick ? t("missingPerson") : null}
            onPress={() => {
              void run(
                projectsMembersAdd({
                  path: { project_id: project.id },
                  body: { employee_id: pick, role: role as "manager" },
                }),
              );
              setPick("");
            }}
            testID="member-add"
          />
        </SectionCard>
      ) : null}
    </>
  );
}

function Milestones({ project, reload }: { project: Project; reload: () => void }) {
  const [name, setName] = useState("");
  const [due, setDue] = useState("");
  const [error, setError] = useState("");
  async function run(request: Promise<unknown>) {
    setError("");
    const result = await call(request as Promise<{ data?: unknown; response?: Response }>);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    reload();
  }
  return (
    <>
      <SectionCard padded={false}>
        <ListGroup>
          {(project.milestones ?? []).length === 0 ? (
            <ListRow title={t("prjNoMilestones")} chevron={false} />
          ) : null}
        </ListGroup>
        {(project.milestones ?? []).map((m) => (
          <View key={m.id}>
            <CheckRow
              label={`${m.name}${m.due_on ? ` · ${longDay(m.due_on)}` : ""}`}
              checked={m.done}
              disabled={!project.can_edit}
              onChange={(done) =>
                void run(
                  projectsMilestonesUpdate({
                    path: { project_id: project.id, milestone_id: m.id },
                    body: { done },
                  }),
                )
              }
              testID={`milestone-${m.id}`}
            />
            {project.can_edit ? (
              <Button
                label={`${t("delete")}: ${m.name}`}
                kind="text"
                onPress={() =>
                  void run(
                    projectsMilestonesDelete({
                      path: { project_id: project.id, milestone_id: m.id },
                    }),
                  )
                }
                testID={`milestone-${m.id}-delete`}
              />
            ) : null}
          </View>
        ))}
      </SectionCard>
      {project.can_edit ? (
        <SectionCard>
          <TextField
            label={t("prjMilestoneName")}
            value={name}
            maxLength={150}
            onChangeText={setName}
            testID="milestone-name"
          />
          <DateField label={t("tskDue")} value={due} onChange={setDue} testID="milestone-due" />
          {error ? <ErrorText testID="milestone-error">{error}</ErrorText> : null}
          <Button
            label={t("prjAddMilestone")}
            missing={!name.trim() ? t("missingName") : null}
            onPress={() => {
              void run(
                projectsMilestonesCreate({
                  path: { project_id: project.id },
                  body: { name, due_on: due || null },
                }),
              );
              setName("");
              setDue("");
            }}
            testID="milestone-add"
          />
        </SectionCard>
      ) : null}
    </>
  );
}

export function ProjectReport() {
  const report = useLoad(() => loadProjectReport(), "report");
  const [error, setError] = useState("");
  const data = report.data;
  async function share(kind: "projects" | "workload") {
    const result = await call(projectsReportExport({ query: { report: kind } }));
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    await Share.share({ message: result.data as unknown as string, title: `projects-${kind}.csv` });
  }
  return (
    <Screen testID="project-report" refreshing={false} onRefresh={report.reload}>
      {report.loading ? (
        <SkeletonRows count={3} />
      ) : !data || data.projects.length === 0 ? (
        <EmptyState icon={FileBarChart} title={t("workNothingHere")} />
      ) : (
        <>
          <SectionCard title={t("prjByStatus")} padded={false}>
            <ListGroup>
              {data.by_status.map((s) => (
                <ListRow
                  key={s.status}
                  title={statusLabel(s.status)}
                  value={String(s.count)}
                  chevron={false}
                />
              ))}
            </ListGroup>
          </SectionCard>
          <SectionCard title={t("prjTitle")} padded={false}>
            <ListGroup>
              {data.projects.map((p) => (
                <ListRow
                  key={p.id}
                  title={`${p.code} ${p.name}`}
                  subtitle={t("prjReportRow", {
                    done: p.tasks_done,
                    total: p.tasks_total,
                    overdue: p.tasks_overdue,
                    progress: p.progress,
                  })}
                  onPress={() => router.push({ pathname: "/project/[id]", params: { id: p.id } })}
                  testID={`report-project-${p.id}`}
                />
              ))}
            </ListGroup>
          </SectionCard>
          <SectionCard title={t("prjWorkload")} padded={false}>
            <ListGroup>
              {data.workload.map((w) => (
                <ListRow
                  key={w.employee_id ?? "none"}
                  title={w.name}
                  subtitle={t("prjWorkloadRow", { open: w.open, done: w.done, overdue: w.overdue })}
                  chevron={false}
                  testID={`report-workload-${w.employee_id ?? "none"}`}
                />
              ))}
            </ListGroup>
          </SectionCard>
        </>
      )}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button
        label={t("prjProjectsCsv")}
        kind="outlined"
        onPress={() => void share("projects")}
        testID="project-share-projects"
      />
      <Button
        label={t("prjWorkloadCsv")}
        kind="outlined"
        onPress={() => void share("workload")}
        testID="project-share-workload"
      />
      <Txt variant="secondary" tone="muted">
        {" "}
      </Txt>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
});
