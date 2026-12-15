import { hrDocumentsExpiring } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { call } from "../api";
import { formatDate } from "../format";
import { as, hrAllowed, type HrDocumentRow } from "../hrData";
import { useSession } from "../session";
import { t } from "../strings";
import { SectionCard } from "./ui";

type ExpiringRow = HrDocumentRow & { employee: { id: string; full_name: string } };

/** Documents that expire within 30 days or already have (for people who may view documents). */
function ExpiringDocuments() {
  const list = useQuery({
    queryKey: ["hr", "expiring-documents"],
    queryFn: () => call(hrDocumentsExpiring({ query: { days: 30, page_size: 6 } })),
    retry: false,
  });
  const rows = as<ExpiringRow[]>(list.data?.results ?? []);
  if (list.isPending || !list.data || list.data.count === 0) return null;
  return (
    <SectionCard title={t("hrExpiringDocuments")}>
      <ul className="list">
        {rows.map((row) => (
          <li key={row.id}>
            <Link to={`/employees/${row.employee.id}?tab=documents`}>{row.employee.full_name}</Link>
            <span className="list-meta">
              {row.title} ·{" "}
              {row.expired
                ? t("hrExpiredDate", { date: formatDate(row.expires_on) })
                : t("hrExpiresDate", { date: formatDate(row.expires_on) })}
            </span>
          </li>
        ))}
      </ul>
      {list.data.count > rows.length ? (
        <p className="card-footnote muted">
          {t("hrExpiringMore", { count: list.data.count - rows.length })}
        </p>
      ) : null}
    </SectionCard>
  );
}

/** Home cards of the HR module, shown only to people who may see them. */
export function HrHomeCards() {
  const { me } = useSession();
  if (!hrAllowed(me, "documents", "hr.document.view")) return null;
  return (
    <div className="grid-2 hr-home">
      <ExpiringDocuments />
    </div>
  );
}
