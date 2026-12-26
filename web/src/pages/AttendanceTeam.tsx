import {
  attendanceBoard,
  attendanceCorrectionsList,
  attendanceExplanationsList,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, ChevronLeft, ChevronRight, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";

import { call } from "../api";
import { CorrectionRow, DayStatus, WithdrawDialog } from "../components/AttendanceBits";
import { PersonCell } from "../components/Avatar";
import { StatTile } from "../components/charts";
import { Combobox } from "../components/Combobox";
import { Tabs } from "../components/Tabs";
import {
  Button,
  Chip,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SearchField,
  SectionCard,
  SkeletonRows,
  StatusPill,
  TableWrap,
  TextField,
} from "../components/ui";
import {
  CLASS_PROBLEMS,
  STATUS_ORDER,
  addDays,
  as,
  classLabel,
  clockTime,
  dayTitle,
  explanationStatusLabel,
  kindLabel,
  minutesText,
  outcomeLabel,
  statusLabel,
  useAttendanceOn,
  useOrgZone,
  type AttBoardRow,
  type AttBoardSummary,
  type AttCorrection,
  type AttExplanation,
} from "../attendanceData";
import { departmentOptions, useBranches, useDepartments } from "../data";
import { approvalsAvailable } from "../leaveData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";
import { useQueryPage } from "../queryState";

const PAGE_SIZE = 20;

function Board() {
  const { me } = useSession();
  const zone = useOrgZone();
  const [date, setDate] = useState("");
  const [status, setStatus] = useState("");
  const [department, setDepartment] = useState("");
  const [branch, setBranch] = useState("");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useQueryPage("board.");
  const departments = useDepartments();
  const branches = useBranches();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      // Only a changed search goes back to page 1; the page of a shared link stays (M10).
      if (text.trim() !== q) {
        setQ(text.trim());
        setPage(1);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [text, q, setPage]);
  const board = useQuery({
    queryKey: ["attendance", "board", { date, status, department, branch, q, page }],
    queryFn: () =>
      call(
        attendanceBoard({
          query: {
            date: date || undefined,
            status: status || undefined,
            department: department || undefined,
            branch: branch || undefined,
            q: q || undefined,
            page,
            page_size: PAGE_SIZE,
          },
        }),
      ),
    placeholderData: (previous) => previous,
    refetchOnWindowFocus: "always",
  });
  const shownDate = board.data?.date ?? date;
  // The first answer without a chosen day tells which day "today" is in the organization's zone.
  const [todayDate, setTodayDate] = useState("");
  if (!date && board.data?.date && board.data.date !== todayDate) setTodayDate(board.data.date);
  const summary = as<AttBoardSummary>(board.data?.summary ?? {});
  const rows = as<AttBoardRow[]>(board.data?.results ?? []);
  const mayOpenProfile = can(me, "people.employee.view");
  const reset = (apply: () => void) => {
    apply();
    setPage(1);
  };
  const count = (key: string) => summary[key] ?? 0;
  return (
    <div className="tab-stack">
      <div className="stat-row att-stat-row" role="group" aria-label={t("attSummary")}>
        <StatTile label={t("attPresentCount")} value={count("present") + count("late")} />
        <StatTile label={t("attDaysLate")} value={count("late")} />
        <StatTile label={t("attDaysIncomplete")} value={count("incomplete")} />
        <StatTile label={t("attDaysAbsent")} value={count("absent")} />
        <StatTile label={t("attDaysOnLeave")} value={count("on_leave")} />
      </div>
      <SectionCard
        title={shownDate ? t("attBoardFor", { date: dayTitle(shownDate, true) }) : t("attBoard")}
        description={board.data ? t("attBoardTotal", { count: summary.total ?? 0 }) : undefined}
        flush
      >
        <div className="toolbar toolbar-fields att-toolbar">
          <div className="att-day-switch" role="group" aria-label={t("attBoardDay")}>
            <Button
              icon={ChevronLeft}
              aria-label={t("attPreviousDay")}
              disabled={!shownDate}
              onClick={() => reset(() => setDate(addDays(shownDate, -1)))}
            />
            <TextField
              label={t("attBoardDay")}
              type="date"
              value={shownDate}
              max={todayDate || undefined}
              onChange={(event) => reset(() => setDate(event.target.value))}
            />
            <Button
              icon={ChevronRight}
              aria-label={t("attNextDayButton")}
              disabled={!date || !todayDate || shownDate >= todayDate}
              onClick={() => reset(() => setDate(addDays(shownDate, 1)))}
            />
            <Button disabled={!date} onClick={() => reset(() => setDate(""))}>
              {t("attGoToday")}
            </Button>
          </div>
          <FilterSelect
            label={t("attFilterStatus")}
            value={status}
            onChange={(event) => reset(() => setStatus(event.target.value))}
            options={[
              { value: "", label: t("attAllStatuses") },
              ...STATUS_ORDER.map((s) => ({ value: s, label: statusLabel(s) })),
            ]}
          />
          <Combobox
            label={t("department")}
            hideLabel
            className="toolbar-combo"
            options={departmentOptions(departments.data)}
            value={department}
            onChange={(value) => reset(() => setDepartment(value))}
            placeholder={t("allDepartments")}
            clearable
          />
          <Combobox
            label={t("branch")}
            hideLabel
            className="toolbar-combo"
            options={(branches.data ?? [])
              .filter((b) => b.is_active)
              .map((b) => ({ value: b.id, label: b.name }))}
            value={branch}
            onChange={(value) => reset(() => setBranch(value))}
            placeholder={t("allBranches")}
            clearable
          />
          <SearchField
            label={t("attSearchPeople")}
            placeholder={t("attSearchPeople")}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <ErrorBanner error={board.error} />
        {board.error && !board.data ? null : !board.isPending && rows.length === 0 ? (
          <EmptyState
            icon={UsersRound}
            title={t("attNoBoardRows")}
            body={t("attNoBoardRowsBody")}
          />
        ) : (
          <TableWrap label={t("attBoard")}>
            <table className="data-table" aria-busy={board.isFetching || undefined}>
              <thead>
                <tr>
                  <th scope="col">{t("attColEmployee")}</th>
                  <th scope="col">{t("attColStatus")}</th>
                  <th scope="col">{t("attColIn")}</th>
                  <th scope="col">{t("attColOut")}</th>
                  <th scope="col" className="cell-num">
                    {t("attColWorked")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {board.isPending ? <SkeletonRows columns={5} /> : null}
                {rows.map((row) => {
                  const still =
                    Boolean(row.check_in_at) && !row.check_out_at && row.status !== "incomplete";
                  return (
                    <tr key={row.employee.id}>
                      <td>
                        <PersonCell
                          name={row.employee.full_name}
                          seed={row.employee.id}
                          secondary={[row.employee.department?.name, row.employee.branch?.name]
                            .filter(Boolean)
                            .join(" · ")}
                          link={
                            mayOpenProfile ? (
                              <Link to={`/employees/${row.employee.id}?tab=attendance`}>
                                {row.employee.full_name}
                              </Link>
                            ) : undefined
                          }
                        />
                      </td>
                      <td>
                        <div className="att-status-cell">
                          <DayStatus status={row.status} />
                          {row.flagged ? <Chip tone="warning">{t("attFlagged")}</Chip> : null}
                          {CLASS_PROBLEMS.includes(row.classification) ? (
                            <Chip tone="warning">{classLabel(row.classification)}</Chip>
                          ) : null}
                          {row.outcome &&
                          row.outcome !== "normal" &&
                          row.outcome !== "late" &&
                          CLASS_PROBLEMS.includes(row.classification) &&
                          row.classification !== "absent_unapproved" ? (
                            <StatusPill tone={row.outcome === "pending" ? "warning" : "danger"}>
                              {outcomeLabel(row.outcome)}
                            </StatusPill>
                          ) : null}
                        </div>
                      </td>
                      <td>{clockTime(row.check_in_at, zone)}</td>
                      <td>
                        {row.check_out_at
                          ? clockTime(row.check_out_at, zone)
                          : still
                            ? t("attInNow")
                            : "—"}
                      </td>
                      <td className="cell-num">
                        {row.worked_minutes > 0 ? minutesText(row.worked_minutes) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
        {board.data && board.data.count > PAGE_SIZE ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={board.data.count} onPage={setPage} />
        ) : null}
      </SectionCard>
    </div>
  );
}

function TeamCorrections() {
  const zone = useOrgZone();
  const { me } = useSession();
  const [status, setStatus] = useState("pending");
  const [page, setPage] = useQueryPage("corr.");
  const [withdrawing, setWithdrawing] = useState<AttCorrection | null>(null);
  const list = useQuery({
    queryKey: ["attendance", "team-corrections", { status, page }],
    queryFn: () =>
      call(
        attendanceCorrectionsList({
          query: { status: status || undefined, page, page_size: PAGE_SIZE },
        }),
      ),
    placeholderData: (previous) => previous,
  });
  const rows = as<AttCorrection[]>(list.data?.results ?? []);
  return (
    <SectionCard
      title={t("attTeamCorrections")}
      actions={
        <FilterSelect
          label={t("attFilterStatus")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: t("attAllRequests") },
            { value: "pending", label: t("attCorrectionStatus.pending") },
            { value: "approved", label: t("attCorrectionStatus.approved") },
            { value: "rejected", label: t("attCorrectionStatus.rejected") },
            { value: "cancelled", label: t("attCorrectionStatus.cancelled") },
          ]}
        />
      }
    >
      <ErrorBanner error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title={t("attNoTeamCorrections")}
          body={t("attNoTeamCorrectionsBody")}
        />
      ) : (
        <ul className="att-corrections">
          {rows.map((row) => (
            <CorrectionRow
              key={row.id}
              correction={row}
              zone={zone}
              showEmployee
              onWithdraw={can(me, "attendance.record.manage") ? setWithdrawing : undefined}
            />
          ))}
        </ul>
      )}
      {list.data && list.data.count > PAGE_SIZE ? (
        <Pager page={page} pageSize={PAGE_SIZE} count={list.data.count} onPage={setPage} />
      ) : null}
      <WithdrawDialog correction={withdrawing} asManager onClose={() => setWithdrawing(null)} />
    </SectionCard>
  );
}

function TeamExplanations() {
  const { me } = useSession();
  const approvals = approvalsAvailable(me);
  const [status, setStatus] = useState("pending");
  const [page, setPage] = useQueryPage("expl.");
  const list = useQuery({
    queryKey: ["attendance", "team-explanations", { status, page }],
    queryFn: () =>
      call(
        attendanceExplanationsList({
          query: { status: status || undefined, page, page_size: PAGE_SIZE },
        }),
      ),
    placeholderData: (previous) => previous,
  });
  const rows = as<AttExplanation[]>(list.data?.results ?? []);
  return (
    <SectionCard
      title={t("attExplanations")}
      description={t("attExplanationsDescription")}
      actions={
        <FilterSelect
          label={t("attFilterStatus")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: t("attAllStatuses") },
            ...["pending", "accepted", "rejected", "expired"].map((s) => ({
              value: s,
              label: explanationStatusLabel(s),
            })),
          ]}
        />
      }
    >
      <ErrorBanner error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title={t("attNoExplanations")}
          body={t("attNoExplanationsBody")}
        />
      ) : (
        <ul className="att-corrections">
          {rows.map((row) => (
            <li key={row.id} className="att-correction">
              <div>
                <p>
                  <strong>{row.employee?.full_name}</strong> · {dayTitle(row.work_date)} ·{" "}
                  {kindLabel(row.kind)}
                </p>
                <p className="muted">{row.reason}</p>
                {row.status === "rejected" && row.note ? (
                  <p className="muted">“{row.note}”</p>
                ) : null}
              </div>
              <div className="att-status-cell">
                <StatusPill
                  tone={
                    row.status === "accepted"
                      ? "success"
                      : row.status === "pending"
                        ? "warning"
                        : "danger"
                  }
                >
                  {explanationStatusLabel(row.status)}
                </StatusPill>
                {row.approval_request_id && approvals ? (
                  <Link to={`/approvals/${row.approval_request_id}`}>
                    {t("attOpenExplanation")}
                  </Link>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.data && list.data.count > PAGE_SIZE ? (
        <Pager page={page} pageSize={PAGE_SIZE} count={list.data.count} onPage={setPage} />
      ) : null}
    </SectionCard>
  );
}

export function TeamAttendance() {
  const { me } = useSession();
  const on = useAttendanceOn("checkin");
  const correctionsOn = useAttendanceOn("corrections");
  const explanationsOn = useAttendanceOn("explanations");
  const [params, setParams] = useSearchParams();
  if (!on || !can(me, "attendance.record.view")) return <NotFound />;
  const tabs = [
    { key: "board", label: t("attBoard"), panel: <Board /> },
    ...(correctionsOn
      ? [{ key: "corrections", label: t("attTeamCorrections"), panel: <TeamCorrections /> }]
      : []),
    ...(explanationsOn
      ? [{ key: "explanations", label: t("attExplanations"), panel: <TeamExplanations /> }]
      : []),
  ];
  return (
    <Page title={t("attBoardTitle")} description={t("attBoardDescription")}>
      <Tabs
        label={t("attBoardTitle")}
        tabs={tabs}
        active={params.get("tab") ?? "board"}
        onChange={(key) => setParams(key === "board" ? {} : { tab: key }, { replace: true })}
      />
    </Page>
  );
}
