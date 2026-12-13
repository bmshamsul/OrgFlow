import { employeesList } from "@orgflow/api-client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";

import { call } from "../api";
import { t } from "../strings";
import { Avatar, PersonCell } from "./Avatar";
import {
  ActivePill,
  Checkbox,
  EmptyState,
  ErrorBanner,
  Pager,
  SearchField,
  SkeletonRows,
  TableWrap,
  rowOpener,
} from "./ui";

const PAGE_SIZE = 20;

/** People of one department (optionally with its sub-departments) or one branch. */
export function PeopleTable({
  department,
  branch,
  label,
}: {
  department?: string;
  branch?: string;
  label: string;
}) {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [subs, setSubs] = useState(true);
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["employees", { department, branch, q, subs, page, table: true }],
    queryFn: () =>
      call(
        employeesList({
          query: {
            department,
            branch,
            include_sub_departments: department && subs ? true : undefined,
            q: q || undefined,
            page,
            page_size: PAGE_SIZE,
          },
        }),
      ),
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.results ?? [];
  return (
    <>
      <div className="toolbar" role="search">
        <SearchField
          label={t("search")}
          placeholder={t("searchEmployees")}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        {department ? (
          <Checkbox
            label={t("includeSubs")}
            checked={subs}
            onChange={(e) => {
              setSubs(e.target.checked);
              setPage(1);
            }}
          />
        ) : null}
        <p className="toolbar-count" role="status">
          {query.data ? t("peopleCount", { count: query.data.count }) : ""}
        </p>
      </div>
      <ErrorBanner error={query.error} />
      <TableWrap label={label}>
        <table className="data-table table-clickable">
          <thead>
            <tr>
              <th scope="col">{t("person")}</th>
              <th scope="col">{t("jobTitle")}</th>
              <th scope="col">{department ? t("department") : t("branch")}</th>
              <th scope="col">{t("manager")}</th>
              <th scope="col">{t("status")}</th>
            </tr>
          </thead>
          <tbody>
            {query.isPending ? <SkeletonRows columns={5} /> : null}
            {rows.map((e) => (
              <tr key={e.id} onClick={rowOpener(() => navigate(`/employees/${e.id}`))}>
                <td>
                  <PersonCell
                    name={e.full_name}
                    seed={e.id}
                    size={40}
                    secondary={e.work_email}
                    link={<Link to={`/employees/${e.id}`}>{e.full_name}</Link>}
                  />
                </td>
                <td>{e.job_title || <span className="muted">—</span>}</td>
                <td>{(department ? e.department?.name : e.branch?.name) ?? "—"}</td>
                <td>
                  {e.manager ? (
                    <span className="person person-inline">
                      <Avatar name={e.manager.full_name} seed={e.manager.id} size={24} />
                      {e.manager.full_name}
                    </span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td>
                  <ActivePill active={e.status === "active"} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!query.isPending && rows.length === 0 ? (
          <EmptyState icon={Users} title={t("noResults")} body={t("noPeopleHere")} />
        ) : null}
      </TableWrap>
      {rows.length > 0 ? (
        <Pager page={page} pageSize={PAGE_SIZE} count={query.data?.count ?? 0} onPage={setPage} />
      ) : null}
    </>
  );
}
