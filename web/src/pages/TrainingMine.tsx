import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, BookOpen, CalendarClock, ClipboardList } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";

import { ConfirmDialog } from "../components/Dialog";
import { FileItem } from "../components/FileViewer";
import { Tabs } from "../components/Tabs";
import { useToast } from "../components/Toast";
import {
  CertBadge,
  EnrolmentBadge,
  ListCard,
  RequestDialog,
  SessionBadge,
  whereText,
} from "../components/TrainingBits";
import {
  Button,
  ErrorBanner,
  FilterSelect,
  Page,
  SearchField,
  StatusPill,
  TableWrap,
} from "../components/ui";
import { formatDate, formatDateTime } from "../format";
import { useQueryPage, useQuerySearch, useQueryState } from "../queryState";
import { t } from "../strings";
import {
  hoursText,
  modeLabel,
  outcomeLabel,
  attendanceLabel,
  queryString,
  rapi,
  requestStatusLabel,
  requestTone,
  useTrainOn,
  type Certificate,
  type Course,
  type Enrolment,
  type Page as PageOf,
  type TrainingRequest,
} from "../trainingData";
import { NotFound } from "./Status";

const moment = (row: Enrolment) => formatDateTime(row.session.starts_at);

/** Enrolments in a table: mine (upcoming or history) or my team's (a Person column, no scores). */
export function EnrolmentsTable({
  rows,
  label,
  view,
  onCancel,
}: {
  rows: Enrolment[];
  label: string;
  view: "upcoming" | "history" | "team";
  onCancel?: (row: Enrolment) => void;
}) {
  const history = view !== "upcoming";
  return (
    <TableWrap label={label}>
      <table className="data-table">
        <thead>
          <tr>
            {view === "team" ? <th scope="col">{t("trnPerson")}</th> : null}
            <th scope="col">{t("trnCourse")}</th>
            <th scope="col">{t("trnWhen")}</th>
            <th scope="col">{t("trnWhere")}</th>
            <th scope="col" className="cell-num">
              {t("trnHours")}
            </th>
            <th scope="col">{t("status")}</th>
            {history ? (
              <>
                <th scope="col">{t("trnAttendanceCol")}</th>
                <th scope="col">{t("trnOutcomeCol")}</th>
              </>
            ) : null}
            {view === "upcoming" ? <th scope="col">{t("actions")}</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const online = row.session.course.delivery_mode === "online";
            return (
              <tr key={row.id}>
                {view === "team" ? (
                  <td>
                    {row.employee?.name ?? "—"}
                    {row.employee?.department ? (
                      <div className="muted">{row.employee.department}</div>
                    ) : null}
                  </td>
                ) : null}
                <td>
                  <Link to={`/training/sessions/${row.session.id}`}>
                    {row.session.course.title}
                  </Link>
                </td>
                <td>{moment(row)}</td>
                <td>{whereText(row.session.venue, online)}</td>
                <td className="cell-num">{hoursText(row.session.hours)}</td>
                <td>
                  {row.session.status === "cancelled" ? (
                    <SessionBadge status="cancelled" />
                  ) : (
                    <EnrolmentBadge row={row} />
                  )}
                </td>
                {history ? (
                  <>
                    <td>{attendanceLabel(row.attendance)}</td>
                    <td>
                      {outcomeLabel(row.outcome)}
                      {view === "history" && row.score !== null && row.outcome ? (
                        <div className="muted">{t("trnScoreValue", { score: row.score })}</div>
                      ) : null}
                    </td>
                  </>
                ) : null}
                {view === "upcoming" ? (
                  <td className="cell-actions">
                    {onCancel && new Date(row.session.starts_at) > new Date() ? (
                      <Button onClick={() => onCancel(row)}>
                        {t("trnCancelEnrolment")}
                        <span className="sr-only"> {row.session.course.title}</span>
                      </Button>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableWrap>
  );
}

function Upcoming() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [page, setPage] = useQueryPage();
  const [cancelling, setCancelling] = useState<Enrolment | null>(null);
  const list = useQuery({
    queryKey: ["training", "enrolments", "mine", "upcoming", page],
    queryFn: () =>
      rapi<PageOf<Enrolment>>(
        `training/enrolments${queryString({ scope: "mine", when: "upcoming", page })}`,
      ),
  });
  const cancel = useMutation({
    mutationFn: (row: Enrolment) => rapi(`training/enrolments/${row.id}/cancel`, "POST"),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["training"] });
      setCancelling(null);
      toast(t("trnEnrolmentCancelled"));
    },
  });
  return (
    <>
      <ListCard
        list={list}
        empty={t("trnNoUpcoming")}
        icon={CalendarClock}
        page={page}
        onPage={setPage}
        render={(rows) => (
          <EnrolmentsTable
            rows={rows}
            label={t("trnTabUpcoming")}
            view="upcoming"
            onCancel={(row) => {
              cancel.reset();
              setCancelling(row);
            }}
          />
        )}
      />
      <ConfirmDialog
        open={cancelling !== null}
        title={t("trnCancelEnrolmentTitle")}
        body={
          cancelling
            ? t(
                cancelling.status === "waitlisted" ? "trnCancelWaitBody" : "trnCancelEnrolmentBody",
                {
                  course: cancelling.session.course.title,
                },
              )
            : undefined
        }
        confirmLabel={t("trnCancelEnrolment")}
        danger
        busy={cancel.isPending}
        error={<ErrorBanner error={cancel.error} />}
        onConfirm={() => cancelling && cancel.mutate(cancelling)}
        onCancel={() => setCancelling(null)}
      />
    </>
  );
}

function History() {
  const [page, setPage] = useQueryPage();
  const list = useQuery({
    queryKey: ["training", "enrolments", "mine", "history", page],
    queryFn: () =>
      rapi<PageOf<Enrolment>>(
        `training/enrolments${queryString({ scope: "mine", when: "history", page })}`,
      ),
  });
  return (
    <>
      <p className="muted">{t("trnYouOnly")}</p>
      <ListCard
        list={list}
        empty={t("trnNoHistory")}
        icon={CalendarClock}
        page={page}
        onPage={setPage}
        render={(rows) => <EnrolmentsTable rows={rows} label={t("trnTabHistory")} view="history" />}
      />
    </>
  );
}

function Certificates() {
  const [page, setPage] = useQueryPage();
  const [expiring, setExpiring] = useQueryState("expiring", "");
  const list = useQuery({
    queryKey: ["training", "certificates", "mine", { page, expiring }],
    queryFn: () =>
      rapi<PageOf<Certificate>>(
        `training/certificates${queryString({ scope: "mine", page, expiring: expiring === "1" })}`,
      ),
  });
  return (
    <>
      <FilterSelect
        label={t("trnCertificateStatus")}
        value={expiring}
        onChange={(event) => {
          setExpiring(event.target.value);
          setPage(1);
        }}
        options={[
          { value: "", label: t("all") },
          { value: "1", label: t("trnExpiringOnly") },
        ]}
      />
      <ListCard
        list={list}
        empty={t("trnNoCertificates")}
        icon={Award}
        page={page}
        onPage={setPage}
        render={(rows) => (
          <TableWrap label={t("trnTabCertificates")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("trnCourse")}</th>
                  <th scope="col">{t("trnIssued")}</th>
                  <th scope="col">{t("trnExpires")}</th>
                  <th scope="col">{t("status")}</th>
                  <th scope="col">{t("trnCertificateFiles")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.course.title}</td>
                    <td>{formatDate(row.issued_on)}</td>
                    <td>{row.expires_on ? formatDate(row.expires_on) : t("trnNoExpiry")}</td>
                    <td>
                      <CertBadge cert={row} />
                    </td>
                    <td>
                      {row.files.length === 0 ? (
                        <span className="muted">{t("trnNoFile")}</span>
                      ) : (
                        <ul className="attachment-list">
                          {row.files.map((file) => (
                            <li key={file.id}>
                              <FileItem file={file} />
                            </li>
                          ))}
                        </ul>
                      )}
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

function Catalogue() {
  const [page, setPage] = useQueryPage();
  const [q, setQ] = useQuerySearch("q");
  const [mode, setMode] = useQueryState("mode", "");
  const [asking, setAsking] = useState<Course | null>(null);
  const requestsOn = useTrainOn("requests");
  const list = useQuery({
    queryKey: ["training", "courses", { page, q: q.trim(), mode }],
    queryFn: () =>
      rapi<PageOf<Course>>(
        `training/courses${queryString({ page, q: q.trim(), delivery_mode: mode })}`,
      ),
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
          label={t("trnModeFilter")}
          value={mode}
          onChange={(event) => {
            setMode(event.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: t("all") },
            { value: "in_person", label: modeLabel("in_person") },
            { value: "online", label: modeLabel("online") },
          ]}
        />
      </div>
      <ListCard
        list={list}
        empty={t("trnNoCourses")}
        icon={BookOpen}
        page={page}
        onPage={setPage}
        render={(rows) => (
          <TableWrap label={t("trnTabCatalogue")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("trnCourse")}</th>
                  <th scope="col">{t("trnProvider")}</th>
                  <th scope="col">{t("trnDelivery")}</th>
                  <th scope="col" className="cell-num">
                    {t("trnDuration")}
                  </th>
                  <th scope="col">{t("actions")}</th>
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
                    <td className="cell-actions">
                      {requestsOn ? (
                        <Button onClick={() => setAsking(row)}>
                          {t("trnRequestThis")}
                          <span className="sr-only"> {row.title}</span>
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      />
      {asking ? <RequestDialog course={asking} onClose={() => setAsking(null)} /> : null}
    </>
  );
}

function Requests() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [page, setPage] = useQueryPage();
  const [withdrawing, setWithdrawing] = useState<TrainingRequest | null>(null);
  const list = useQuery({
    queryKey: ["training", "requests", "mine", page],
    queryFn: () =>
      rapi<PageOf<TrainingRequest>>(`training/requests${queryString({ scope: "mine", page })}`),
  });
  const withdraw = useMutation({
    mutationFn: (row: TrainingRequest) => rapi(`training/requests/${row.id}/cancel`, "POST"),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["training"] });
      setWithdrawing(null);
      toast(t("trnWithdrawn"));
    },
  });
  return (
    <>
      <p className="muted">{t("trnRequestsNote")}</p>
      <ListCard
        list={list}
        empty={t("trnNoRequests")}
        icon={ClipboardList}
        page={page}
        onPage={setPage}
        render={(rows) => (
          <TableWrap label={t("trnTabRequests")}>
            <table className="data-table">
              <thead>
                <tr>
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
                    <td>
                      {row.course.title}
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
                      {row.status === "approved" ? (
                        <div className="muted">
                          {row.enrolment_id
                            ? t("trnEnrolledViaRequest")
                            : t("trnApprovedNoSession")}
                        </div>
                      ) : null}
                    </td>
                    <td className="cell-actions">
                      {row.status === "submitted" ? (
                        <Button
                          onClick={() => {
                            withdraw.reset();
                            setWithdrawing(row);
                          }}
                        >
                          {t("trnWithdraw")}
                          <span className="sr-only"> {row.course.title}</span>
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      />
      <ConfirmDialog
        open={withdrawing !== null}
        title={t("trnWithdrawTitle")}
        body={t("trnWithdrawBody")}
        confirmLabel={t("trnWithdraw")}
        danger
        busy={withdraw.isPending}
        error={<ErrorBanner error={withdraw.error} />}
        onConfirm={() => withdrawing && withdraw.mutate(withdrawing)}
        onCancel={() => setWithdrawing(null)}
      />
    </>
  );
}

/** "My training": upcoming, history, certificates, the catalogue and my requests. */
export function MyTraining() {
  const on = useTrainOn();
  const certificatesOn = useTrainOn("certificates");
  const requestsOn = useTrainOn("requests");
  const [params, setParams] = useSearchParams();
  if (!on) return <NotFound />;
  const tab = params.get("tab") ?? "upcoming";
  const tabs = [
    { key: "upcoming", label: t("trnTabUpcoming"), panel: <Upcoming /> },
    { key: "history", label: t("trnTabHistory"), panel: <History /> },
    ...(certificatesOn
      ? [{ key: "certificates", label: t("trnTabCertificates"), panel: <Certificates /> }]
      : []),
    { key: "catalogue", label: t("trnTabCatalogue"), panel: <Catalogue /> },
    ...(requestsOn ? [{ key: "requests", label: t("trnTabRequests"), panel: <Requests /> }] : []),
  ];
  return (
    <Page title={t("trnMineTitle")} description={t("trnMineDescription")}>
      <Tabs
        label={t("trnTabsLabel")}
        active={tab}
        onChange={(key) => setParams(key === "upcoming" ? {} : { tab: key }, { replace: true })}
        tabs={tabs}
      />
    </Page>
  );
}
