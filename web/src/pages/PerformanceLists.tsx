import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck } from "lucide-react";
import { Link } from "react-router";

import {
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  Segmented,
  SectionCard,
  StatusPill,
  TableWrap,
} from "../components/ui";
import { formatDate } from "../format";
import { can } from "../permissions";
import {
  MANAGE,
  VIEW_ALL,
  queryString,
  rapi,
  statusLabel,
  statusTone,
  usePerfOn,
  waitingLabel,
  type Page as PageOf,
  type ReviewRow,
} from "../performanceData";
import { useQueryPage, useQueryState } from "../queryState";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

export const StatusBadge = ({ status }: { status: string }) => (
  <StatusPill tone={statusTone(status)}>{statusLabel(status)}</StatusPill>
);

const STATUSES = ["self_review", "manager_review", "signoff", "ready", "released", "acknowledged"];

export const reviewPath = (row: { id: string }) => `/performance/reviews/${row.id}`;

/** One table of reviews; the first column is the person (team lists) or the cycle (own list). */
export function ReviewTable({
  rows,
  label,
  mine = false,
}: {
  rows: ReviewRow[];
  label: string;
  mine?: boolean;
}) {
  return (
    <TableWrap label={label}>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">{mine ? t("perfCycle") : t("perfEmployee")}</th>
            {mine ? null : <th scope="col">{t("perfCycle")}</th>}
            <th scope="col">{t("status")}</th>
            <th scope="col">{t("perfWaitingOn")}</th>
            <th scope="col">{t("perfDue")}</th>
            <th scope="col">{t("actions")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                {mine ? (
                  row.cycle.name
                ) : (
                  <>
                    {row.employee.name}
                    <div className="muted">
                      {[row.employee.job_title, row.employee.department]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </>
                )}
              </td>
              {mine ? null : <td>{row.cycle.name}</td>}
              <td>
                <StatusBadge status={row.status} />
              </td>
              <td>
                {row.waiting_on
                  ? (row.waiting_on.person?.name ?? waitingLabel(row.waiting_on.role))
                  : "—"}
              </td>
              <td>{formatDate(row.due)}</td>
              <td>
                <Link to={reviewPath(row)}>
                  {t("perfOpenReview")}
                  <span className="sr-only"> {mine ? row.cycle.name : row.employee.name}</span>
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

function useReviewList(
  path: string,
  params: Record<string, string | number | boolean>,
  on: boolean,
) {
  return useQuery({
    enabled: on,
    queryKey: ["performance", path, params],
    queryFn: () => rapi<PageOf<ReviewRow>>(`performance/${path}${queryString(params)}`),
  });
}

function Body({
  list,
  empty,
  title,
  mine,
  page,
  onPage,
}: {
  list: ReturnType<typeof useReviewList>;
  empty: string;
  title: string;
  mine?: boolean;
  page: number;
  onPage: (page: number) => void;
}) {
  return (
    <SectionCard flush>
      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorBanner error={list.error} />
      ) : list.data && list.data.results.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title={empty} />
      ) : (
        <ReviewTable rows={list.data?.results ?? []} label={title} mine={mine} />
      )}
      {list.data ? (
        <Pager page={page} pageSize={list.data.page_size} count={list.data.count} onPage={onPage} />
      ) : null}
    </SectionCard>
  );
}

const statusOptions = () => [
  { value: "", label: t("all") },
  ...STATUSES.map((value) => ({ value, label: statusLabel(value) })),
];

/** "My reviews": everyone with an employee record. */
export function MyReviews() {
  const on = usePerfOn();
  const [page, setPage] = useQueryPage();
  const [status, setStatus] = useQueryState("status", "");
  const list = useReviewList("reviews/mine", { page, status }, on);
  if (!on) return <NotFound />;
  return (
    <Page title={t("perfMineTitle")} description={t("perfMineDescription")}>
      <FilterSelect
        label={t("status")}
        value={status}
        onChange={(event) => {
          setStatus(event.target.value);
          setPage(1);
        }}
        options={statusOptions()}
      />
      <Body
        list={list}
        empty={t("perfNoMine")}
        title={t("perfMineTitle")}
        mine
        page={page}
        onPage={setPage}
      />
    </Page>
  );
}

/** "Team reviews": reviews assigned to me, and for HR every review in reach. */
export function TeamReviews() {
  const on = usePerfOn();
  const { me } = useSession();
  const [page, setPage] = useQueryPage();
  const [status, setStatus] = useQueryState("status", "");
  const [view, setView] = useQueryState("view", "assigned");
  const [waiting, setWaiting] = useQueryState("waiting", "");
  const hr = can(me, MANAGE) || can(me, VIEW_ALL);
  const everyone = hr && view === "all";
  const list = useReviewList(
    everyone ? "reviews" : "reviews/assigned",
    { page, status, ...(everyone ? {} : { waiting: waiting === "1" }) },
    on,
  );
  if (!on) return <NotFound />;
  return (
    <Page title={t("perfTeamTitle")} description={t("perfTeamDescription")}>
      {hr ? (
        <Segmented
          label={t("perfTeamTitle")}
          name="perf-view"
          value={everyone ? "all" : "assigned"}
          options={[
            { value: "assigned", label: t("perfViewAssigned") },
            { value: "all", label: t("perfViewAll") },
          ]}
          onChange={(value) => {
            setView(value === "all" ? "all" : "");
            setPage(1);
          }}
        />
      ) : null}
      <div className="toolbar">
        <FilterSelect
          label={t("status")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          options={statusOptions()}
        />
        {everyone ? null : (
          <FilterSelect
            label={t("perfWaitingForMe")}
            value={waiting}
            onChange={(event) => {
              setWaiting(event.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("all") },
              { value: "1", label: t("perfWaitingForMe") },
            ]}
          />
        )}
      </div>
      <Body
        list={list}
        empty={t("perfNoTeam")}
        title={t("perfTeamTitle")}
        page={page}
        onPage={setPage}
      />
    </Page>
  );
}
