import { useQuery } from "@tanstack/react-query";
import { BookOpen, CalendarClock, ClipboardList, Plus } from "lucide-react";
import { Link, useSearchParams } from "react-router";

import { Tabs } from "../components/Tabs";
import { ListCard, SessionsTable } from "../components/TrainingBits";
import {
  ActivePill,
  ButtonLink,
  FilterSelect,
  Notice,
  Page,
  SearchField,
  StatusPill,
  TableWrap,
} from "../components/ui";
import { formatDate, formatDateTime } from "../format";
import { can } from "../permissions";
import { useQueryPage, useQuerySearch, useQueryState } from "../queryState";
import { useSession } from "../session";
import { t } from "../strings";
import {
  CATALOGUE_MANAGE,
  ENROL,
  hoursText,
  modeLabel,
  queryString,
  rapi,
  requestStatusLabel,
  requestTone,
  sessionStatusLabel,
  useTrainOn,
  type Course,
  type Page as PageOf,
  type Session,
  type TrainingRequest,
} from "../trainingData";
import { Forbidden, NotFound } from "./Status";

function Courses() {
  const [page, setPage] = useQueryPage();
  const [q, setQ] = useQuerySearch("q");
  const [active, setActive] = useQueryState("active", "");
  const list = useQuery({
    queryKey: ["training", "courses", "admin", { page, q: q.trim(), active }],
    queryFn: () =>
      rapi<PageOf<Course>>(`training/courses${queryString({ page, q: q.trim(), active })}`),
  });
  return (
    <>
      <div className="toolbar">
        <SearchField
          label={t("trnSearch")}
          placeholder={t("trnSearchPlaceholder")}
          value={q}
          onChange={(event) => {
            setQ(event.target.value);
            setPage(1);
          }}
        />
        <FilterSelect
          label={t("trnActive")}
          value={active}
          onChange={(event) => {
            setActive(event.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: t("trnAllCourses") },
            { value: "true", label: t("trnOnlyActive") },
            { value: "false", label: t("trnOnlyInactive") },
          ]}
        />
      </div>
      <ListCard
        list={list}
        empty={t("trnNoCoursesAdmin")}
        icon={BookOpen}
        page={page}
        onPage={setPage}
        render={(rows) => (
          <TableWrap label={t("trnTabCourses")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("trnCourse")}</th>
                  <th scope="col">{t("trnProvider")}</th>
                  <th scope="col">{t("trnDelivery")}</th>
                  <th scope="col" className="cell-num">
                    {t("trnDuration")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("trnCost")}
                  </th>
                  <th scope="col">{t("status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link to={`/training/courses/${row.id}`}>{row.title}</Link>
                    </td>
                    <td>{row.provider || "—"}</td>
                    <td>{modeLabel(row.delivery_mode)}</td>
                    <td className="cell-num">{hoursText(row.duration_hours)}</td>
                    <td className="cell-num">
                      {row.cost !== null ? `${row.currency} ${row.cost}`.trim() : "—"}
                    </td>
                    <td>
                      <ActivePill active={row.is_active} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      />
    </>
  );
}

function Sessions() {
  const [page, setPage] = useQueryPage();
  const [status, setStatus] = useQueryState("status", "");
  const list = useQuery({
    queryKey: ["training", "sessions", "admin", { page, status }],
    queryFn: () => rapi<PageOf<Session>>(`training/sessions${queryString({ page, status })}`),
  });
  return (
    <>
      <FilterSelect
        label={t("trnFilterStatus")}
        value={status}
        onChange={(event) => {
          setStatus(event.target.value);
          setPage(1);
        }}
        options={[
          { value: "", label: t("all") },
          ...["scheduled", "completed", "cancelled"].map((value) => ({
            value,
            label: sessionStatusLabel(value),
          })),
        ]}
      />
      <ListCard
        list={list}
        empty={t("trnNoSessionsFound")}
        icon={CalendarClock}
        page={page}
        onPage={setPage}
        render={(rows) => <SessionsTable rows={rows} label={t("trnTabSessions")} showCourse />}
      />
    </>
  );
}

function AdminRequests() {
  const [page, setPage] = useQueryPage();
  const [status, setStatus] = useQueryState("status", "");
  const list = useQuery({
    queryKey: ["training", "requests", "all", { page, status }],
    queryFn: () =>
      rapi<PageOf<TrainingRequest>>(
        `training/requests${queryString({ scope: "all", status, page })}`,
      ),
  });
  return (
    <>
      <Notice>{t("trnRequestsHrNote")}</Notice>
      <FilterSelect
        label={t("trnFilterStatus")}
        value={status}
        onChange={(event) => {
          setStatus(event.target.value);
          setPage(1);
        }}
        options={[
          { value: "", label: t("all") },
          ...["submitted", "approved", "rejected", "cancelled"].map((value) => ({
            value,
            label: requestStatusLabel(value),
          })),
        ]}
      />
      <ListCard
        list={list}
        empty={t("trnNoRequestsFound")}
        icon={ClipboardList}
        page={page}
        onPage={setPage}
        render={(rows) => (
          <TableWrap label={t("trnTabAdminRequests")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("trnPerson")}</th>
                  <th scope="col">{t("trnRequestCourse")}</th>
                  <th scope="col">{t("trnRequestSession")}</th>
                  <th scope="col">{t("trnRequestedOn")}</th>
                  <th scope="col">{t("status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.employee?.name ?? "—"}</td>
                    <td>
                      <Link to={`/training/courses/${row.course.id}`}>{row.course.title}</Link>
                      <div className="muted">{row.reason}</div>
                    </td>
                    <td>
                      {row.session ? (
                        <Link to={`/training/sessions/${row.session.id}`}>
                          {formatDateTime(row.session.starts_at)}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{formatDate(row.created_at)}</td>
                    <td>
                      <StatusPill tone={requestTone(row.status)}>
                        {requestStatusLabel(row.status)}
                      </StatusPill>
                      {row.status === "approved" && !row.enrolment_id ? (
                        <div className="muted">{t("trnNeedsSession")}</div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      />
    </>
  );
}

/** "Training admin": courses, sessions and every request in reach (HR). */
export function TrainingAdmin() {
  const on = useTrainOn();
  const requestsOn = useTrainOn("requests");
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  const manage = can(me, CATALOGUE_MANAGE);
  const enrol = can(me, ENROL);
  if (!on) return <NotFound />;
  if (!manage && !enrol) return <Forbidden />;
  const tab = params.get("tab") ?? "courses";
  return (
    <Page
      title={t("trnAdminTitle")}
      description={t("trnAdminDescription")}
      actions={
        manage ? (
          <ButtonLink kind="primary" icon={Plus} to="/training/courses/new">
            {t("trnNewCourse")}
          </ButtonLink>
        ) : null
      }
    >
      <Tabs
        label={t("trnAdminTabs")}
        active={tab}
        onChange={(key) => setParams(key === "courses" ? {} : { tab: key }, { replace: true })}
        tabs={[
          { key: "courses", label: t("trnTabCourses"), panel: <Courses /> },
          { key: "sessions", label: t("trnTabSessions"), panel: <Sessions /> },
          ...(requestsOn && enrol
            ? [{ key: "requests", label: t("trnTabAdminRequests"), panel: <AdminRequests /> }]
            : []),
        ]}
      />
    </Page>
  );
}
