import { useQuery } from "@tanstack/react-query";
import { CalendarClock, ClipboardList } from "lucide-react";
import { Link, useSearchParams } from "react-router";

import { Tabs } from "../components/Tabs";
import { ListCard } from "../components/TrainingBits";
import { FilterSelect, Notice, Page, Segmented, StatusPill, TableWrap } from "../components/ui";
import { formatDate, formatDateTime } from "../format";
import { useApprovalsAvailable } from "../leaveData";
import { useQueryPage, useQueryState } from "../queryState";
import { t } from "../strings";
import {
  queryString,
  rapi,
  requestStatusLabel,
  requestTone,
  useTrainOn,
  type Enrolment,
  type Page as PageOf,
  type TrainingRequest,
} from "../trainingData";
import { NotFound } from "./Status";
import { EnrolmentsTable } from "./TrainingMine";

function TeamEnrolments() {
  const [page, setPage] = useQueryPage();
  const [view, setView] = useQueryState("view", "upcoming");
  const when = view === "history" ? "history" : "upcoming";
  const list = useQuery({
    queryKey: ["training", "enrolments", "team", when, page],
    queryFn: () =>
      rapi<PageOf<Enrolment>>(`training/enrolments${queryString({ scope: "team", when, page })}`),
  });
  return (
    <>
      <Segmented
        label={t("trnViewMode")}
        name="trn-team-view"
        value={when}
        options={[
          { value: "upcoming", label: t("trnViewUpcoming") },
          { value: "history", label: t("trnViewHistory") },
        ]}
        onChange={(value) => {
          setView(value === "history" ? "history" : "");
          setPage(1);
        }}
      />
      <ListCard
        list={list}
        empty={t("trnNoTeamEnrolments")}
        icon={CalendarClock}
        page={page}
        onPage={setPage}
        render={(rows) => (
          <EnrolmentsTable rows={rows} label={t("trnTabTeamEnrolments")} view="team" />
        )}
      />
    </>
  );
}

const STATUSES = ["submitted", "approved", "rejected", "cancelled"];

function TeamRequests() {
  const approvals = useApprovalsAvailable();
  const [page, setPage] = useQueryPage();
  const [status, setStatus] = useQueryState("status", "");
  const list = useQuery({
    queryKey: ["training", "requests", "team", { page, status }],
    queryFn: () =>
      rapi<PageOf<TrainingRequest>>(
        `training/requests${queryString({ scope: "team", status, page })}`,
      ),
  });
  return (
    <>
      <FilterSelect
        label={t("status")}
        value={status}
        onChange={(event) => {
          setStatus(event.target.value);
          setPage(1);
        }}
        options={[
          { value: "", label: t("all") },
          ...STATUSES.map((value) => ({ value, label: requestStatusLabel(value) })),
        ]}
      />
      <ListCard
        list={list}
        empty={t("trnNoTeamRequests")}
        icon={ClipboardList}
        page={page}
        onPage={setPage}
        render={(rows) => (
          <TableWrap label={t("trnTabTeamRequests")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("trnPerson")}</th>
                  <th scope="col">{t("trnRequestCourse")}</th>
                  <th scope="col">{t("trnRequestSession")}</th>
                  <th scope="col">{t("trnRequestedOn")}</th>
                  <th scope="col">{t("status")}</th>
                  <th scope="col">{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.employee?.name ?? "—"}</td>
                    <td>
                      {row.course.title}
                      <div className="muted">{row.reason}</div>
                    </td>
                    <td>{row.session ? formatDateTime(row.session.starts_at) : "—"}</td>
                    <td>{formatDate(row.created_at)}</td>
                    <td>
                      <StatusPill tone={requestTone(row.status)}>
                        {requestStatusLabel(row.status)}
                      </StatusPill>
                    </td>
                    <td className="cell-actions">
                      {row.status === "submitted" && row.approval_request_id && approvals ? (
                        <Link to={`/approvals/${row.approval_request_id}`}>
                          {t("trnOpenApproval")}
                          <span className="sr-only">
                            {" "}
                            {row.employee?.name} {row.course.title}
                          </span>
                        </Link>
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

/** "Team training": what the people who report to me are enrolled in and have asked for. */
export function TeamTraining() {
  const on = useTrainOn();
  const requestsOn = useTrainOn("requests");
  const [params, setParams] = useSearchParams();
  if (!on) return <NotFound />;
  const tab = params.get("tab") ?? "enrolments";
  return (
    <Page title={t("trnTeamTitle")} description={t("trnTeamDescription")}>
      <Notice>{t("trnTeamPrivacy")}</Notice>
      <Tabs
        label={t("trnTeamTabs")}
        active={tab}
        onChange={(key) => setParams(key === "enrolments" ? {} : { tab: key }, { replace: true })}
        tabs={[
          { key: "enrolments", label: t("trnTabTeamEnrolments"), panel: <TeamEnrolments /> },
          ...(requestsOn
            ? [{ key: "requests", label: t("trnTabTeamRequests"), panel: <TeamRequests /> }]
            : []),
        ]}
      />
    </Page>
  );
}
