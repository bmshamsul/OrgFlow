import { useQueryPage, useQueryState } from "../queryState";
import { tasksList, tasksReportSummary } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { FileBarChart, ListChecks } from "lucide-react";
import { useState } from "react";

import { call } from "../api";
import { Combobox } from "../components/Combobox";
import {
  BOARD_STATUSES,
  LayoutSwitch,
  TaskBoard,
  boardTotal,
  loadColumns,
  useLayoutMode,
} from "../components/TaskBoard";
import { TaskRow, useAssignable } from "../components/TaskBits";
import {
  Button,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SectionCard,
  TableWrap,
} from "../components/ui";
import { CsvButton } from "../components/WorkBits";
import { departmentOptions, useDepartments } from "../data";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { TASK_STATUSES, as, useOn, type Page as PageOf, type Task } from "../workData";
import { NotFound } from "./Status";

const PAGE_SIZE = 25;

/** Tasks of the people the signed-in person may see (``tasks.task.view``). */
export function TeamTasks() {
  const on = useOn("tasks", "tasks");
  const { me } = useSession();
  const [status, setStatus] = useQueryState("status", "");
  const [department, setDepartment] = useQueryState("department", "");
  const [assignee, setAssignee] = useState("");
  const [overdue, setOverdue] = useState(false);
  const [page, setPage] = useQueryPage();
  const departments = useDepartments();
  const people = useAssignable(on && can(me, "tasks.task.create"));
  const [mode, setMode] = useLayoutMode();
  const fetchTeam = (pageNo: number, size: number) =>
    call(
      tasksList({
        query: {
          page: pageNo,
          page_size: size,
          status: status || undefined,
          department: department || undefined,
          assignee: assignee || undefined,
          overdue: overdue || undefined,
        },
      }),
    ).then((r) => as<PageOf<Task>>(r));
  const boardStatuses = status === "cancelled" ? [...BOARD_STATUSES, "cancelled"] : BOARD_STATUSES;
  // A status filter leaves only its own column with cards.
  const fetchColumn = (column: string, pageNo: number, size: number) =>
    status && status !== column
      ? Promise.resolve({ results: [] as Task[], count: 0 })
      : call(
          tasksList({
            query: {
              page: pageNo,
              page_size: size,
              status: column,
              department: department || undefined,
              assignee: assignee || undefined,
              overdue: overdue || undefined,
            },
          }),
        ).then((r) => as<PageOf<Task>>(r));
  const boardKey = ["tasks", "team", "board", { status, department, assignee, overdue }];
  const board = useQuery({
    enabled: on && mode === "board",
    queryKey: boardKey,
    queryFn: () => loadColumns(boardStatuses, fetchColumn),
    retry: false,
  });
  const list = useQuery({
    enabled: on && mode === "list",
    queryKey: ["tasks", "team", { status, department, assignee, overdue, page }],
    queryFn: () => fetchTeam(page, PAGE_SIZE),
    retry: false,
  });
  const filtered = Boolean(status || department || assignee || overdue);
  if (!on || !can(me, "tasks.task.view")) return <NotFound />;
  const rows = list.data?.results ?? [];
  return (
    <Page title={t("tskTeam")} description={t("tskTeamDescription")}>
      <SectionCard>
        <div className="toolbar toolbar-fields">
          <FilterSelect
            label={t("tskStatus")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("reqAllStatuses") },
              ...TASK_STATUSES.map((s) => ({ value: s, label: t(`workStatus.${s}`) })),
            ]}
          />
          <Combobox
            label={t("department")}
            hideLabel
            className="toolbar-combo"
            options={departmentOptions(departments.data)}
            value={department}
            onChange={(value) => {
              setDepartment(value);
              setPage(1);
            }}
            placeholder={t("allDepartments")}
            clearable
          />
          <Combobox
            label={t("tskAssignee")}
            hideLabel
            className="toolbar-combo"
            options={(people.data ?? []).map((p) => ({ value: p.id, label: p.full_name }))}
            value={assignee}
            onChange={(value) => {
              setAssignee(value);
              setPage(1);
            }}
            placeholder={t("tskAnyone")}
            clearable
          />
          <label className="checkbox">
            <input
              type="checkbox"
              checked={overdue}
              onChange={(e) => {
                setOverdue(e.target.checked);
                setPage(1);
              }}
            />
            <span>{t("tskOnlyOverdue")}</span>
          </label>
          <Button
            kind="ghost"
            disabled={!filtered}
            onClick={() => {
              setStatus("");
              setDepartment("");
              setAssignee("");
              setOverdue(false);
              setPage(1);
            }}
          >
            {t("tskClearFilters")}
          </Button>
          <LayoutSwitch mode={mode} onChange={setMode} />
        </div>
        <ErrorBanner error={mode === "board" ? board.error : list.error} />
        {mode === "board" ? (
          board.isPending ? (
            <Loading />
          ) : (board.data ? boardTotal(board.data) : 0) === 0 ? (
            <EmptyState icon={ListChecks} title={t("tskNone")} body={t("tskTeamNoneBody")} />
          ) : (
            <TaskBoard
              queryKey={boardKey}
              data={board.data!}
              showCancelled={status === "cancelled"}
              fetchColumn={fetchColumn}
            />
          )
        ) : list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={ListChecks} title={t("tskNone")} body={t("tskTeamNoneBody")} />
        ) : (
          <ul className="task-list" aria-label={t("tskTeam")}>
            {rows.map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </ul>
        )}
        {mode === "list" ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={list.data?.count ?? 0} onPage={setPage} />
        ) : null}
      </SectionCard>
    </Page>
  );
}

const GROUPS = ["status", "assignee", "department", "priority"] as const;
type Report = {
  rows: {
    key: string;
    label: string;
    total: number;
    open: number;
    done: number;
    overdue: number;
  }[];
  totals: { total: number; open: number; done: number; overdue: number };
};

export function TaskReport() {
  const on = useOn("tasks", "reports");
  const { me } = useSession();
  const [group, setGroup] = useState<(typeof GROUPS)[number]>("status");
  const report = useQuery({
    enabled: on,
    queryKey: ["tasks", "report", group],
    queryFn: () => call(tasksReportSummary({ query: { group } })).then((r) => as<Report>(r)),
    retry: false,
  });
  if (!on || !can(me, "tasks.report.view")) return <NotFound />;
  const rows = report.data?.rows ?? [];
  const totals = report.data?.totals;
  return (
    <Page
      title={t("tskReport")}
      description={t("tskReportDescription")}
      actions={
        <CsvButton
          label={t("downloadCsv")}
          name="tasks-report.csv"
          path={`/api/v1/tasks/reports/summary/export?group=${group}`}
        />
      }
    >
      <SectionCard flush>
        <div className="toolbar">
          <FilterSelect
            label={t("reqGroupBy")}
            value={group}
            onChange={(e) => setGroup(e.target.value as (typeof GROUPS)[number])}
            options={GROUPS.map((g) => ({ value: g, label: t(`tskGroup.${g}`) }))}
          />
        </div>
        <ErrorBanner error={report.error} />
        {report.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={FileBarChart} title={t("noReportRows")} body={t("noReportRowsBody")} />
        ) : (
          <TableWrap label={t("tskReport")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t(`tskGroup.${group}`)}</th>
                  <th scope="col" className="cell-num">
                    {t("tskReportTotal")}
                  </th>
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
                {rows.map((r) => (
                  <tr key={r.key || r.label}>
                    <th scope="row">{r.label}</th>
                    <td className="cell-num">{r.total}</td>
                    <td className="cell-num">{r.open}</td>
                    <td className="cell-num">{r.done}</td>
                    <td className="cell-num">{r.overdue}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{t("total")}</th>
                  <td className="cell-num">{totals?.total}</td>
                  <td className="cell-num">{totals?.open}</td>
                  <td className="cell-num">{totals?.done}</td>
                  <td className="cell-num">{totals?.overdue}</td>
                </tr>
              </tfoot>
            </table>
          </TableWrap>
        )}
      </SectionCard>
    </Page>
  );
}
