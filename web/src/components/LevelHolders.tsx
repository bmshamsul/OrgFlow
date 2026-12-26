import { rolesHolders } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { formatDate } from "../format";
import { t } from "../strings";
import { Avatar } from "./Avatar";
import { EmptyState, ErrorBanner, Loading, Pager, SectionCard, StatusPill, TableWrap } from "./ui";

const PAGE_SIZE = 20;

/** "People with this level": who holds it, with the limit each one was given. */
export function LevelHolders({ roleId }: { roleId: string }) {
  const [page, setPage] = useState(1);
  const holders = useQuery({
    queryKey: ["role-holders", roleId, page],
    queryFn: () =>
      call(rolesHolders({ path: { role_id: roleId }, query: { page, page_size: PAGE_SIZE } })),
  });
  const rows = holders.data?.results ?? [];
  return (
    <SectionCard title={t("acxTabPeople")}>
      <ErrorBanner error={holders.error} />
      {holders.isPending ? <Loading /> : null}
      {holders.data && rows.length === 0 ? (
        <EmptyState icon={Users} title={t("acxHoldersEmpty")} />
      ) : null}
      {rows.length > 0 ? (
        <TableWrap label={t("acxTabPeople")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("acxHolderName")}</th>
                <th scope="col">{t("acxHolderOffice")}</th>
                <th scope="col">{t("acxHolderLimits")}</th>
                <th scope="col">{t("acxHolderWhen")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const name = r.employee?.full_name || r.display_name || r.email;
                return (
                  <tr key={r.assignment_id}>
                    <td>
                      <span className="person-cell">
                        <Avatar name={name} seed={r.user_id} size={32} />
                        <span>
                          {r.employee ? (
                            <Link to={`/employees/${r.employee.id}?tab=access`}>{name}</Link>
                          ) : (
                            <Link
                              to={`/users/${r.user_id}`}
                              aria-label={t("acxHolderOpen", { name })}
                            >
                              {name}
                            </Link>
                          )}
                          <span className="muted block">
                            {r.employee ? `${r.employee.employee_code} · ` : ""}
                            {r.email}
                          </span>
                          {!r.is_active ? (
                            <StatusPill tone="neutral">{t("acxHolderInactive")}</StatusPill>
                          ) : null}
                        </span>
                      </span>
                    </td>
                    <td>
                      {r.employee
                        ? [r.employee.branch, r.employee.department].filter(Boolean).join(" · ") ||
                          "—"
                        : "—"}
                    </td>
                    <td>
                      {r.limits.length
                        ? t("acxHolderLimit", { names: r.limits.map((l) => l.name).join(", ") })
                        : t("acxHolderNoLimit")}
                    </td>
                    <td>
                      {r.assigned_by
                        ? t("acxHolderGivenBy", {
                            date: formatDate(r.assigned_at),
                            name: r.assigned_by,
                          })
                        : t("acxHolderGiven", { date: formatDate(r.assigned_at) })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      ) : null}
      {holders.data && holders.data.count > PAGE_SIZE ? (
        <Pager page={page} pageSize={PAGE_SIZE} count={holders.data.count} onPage={setPage} />
      ) : null}
    </SectionCard>
  );
}
