import { useToday } from "../financeData";
import { approvalsInbox, leaveCalendar } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { call } from "../api";
import { RequestStatus, TypeLabel } from "./LeaveBits";
import { SectionCard } from "./ui";
import { as, useApprovalsAvailable, useLeaveOn, type TypeRef } from "../leaveData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";

function AwayToday() {
  const today = useToday();
  const away = useQuery({
    queryKey: ["leave", "away-today", today],
    queryFn: () => call(leaveCalendar({ query: { from: today, to: today } })),
    retry: false,
  });
  const rows = as<
    {
      application_id: string;
      employee: { full_name: string };
      leave_type: TypeRef;
      half_day: boolean;
      status: string;
    }[]
  >(away.data ?? []);
  return (
    <SectionCard title={t("awayToday")}>
      {away.isPending ? (
        <p className="muted">{t("loading")}</p>
      ) : rows.length === 0 ? (
        <p className="muted">{t("nobodyAwayToday")}</p>
      ) : (
        <ul className="list">
          {rows.slice(0, 8).map((row) => (
            <li key={row.application_id}>
              <span>
                <strong>{row.employee.full_name}</strong>
                <span className="muted">
                  {" "}
                  · <TypeLabel type={row.leave_type} />
                  {row.half_day ? ` (${t("halfDay")})` : ""}
                </span>
              </span>
              {row.status === "pending" ? <RequestStatus status="pending" /> : null}
            </li>
          ))}
        </ul>
      )}
      {rows.length > 8 ? (
        <p className="muted">{t("andMoreAway", { count: rows.length - 8 })}</p>
      ) : null}
      <p className="card-footnote">
        <Link to="/leave/team">{t("openTeamCalendar")}</Link>
      </p>
    </SectionCard>
  );
}

function PendingApprovals() {
  const inbox = useQuery({
    queryKey: ["approvals", "home-inbox"],
    queryFn: () => call(approvalsInbox({ query: { page_size: 5 } })),
    retry: false,
  });
  const rows = inbox.data?.results ?? [];
  if (!inbox.data || inbox.data.count === 0) return null;
  return (
    <SectionCard title={t("pendingApprovals")}>
      <ul className="list">
        {rows.map((request) => (
          <li key={request.id}>
            <Link to={`/approvals/${request.id}`}>{request.title}</Link>
            <span className="list-meta">{request.summary}</span>
          </li>
        ))}
      </ul>
      <p className="card-footnote">
        <Link to="/approvals">{t("seeAllApprovals", { count: inbox.data.count })}</Link>
      </p>
    </SectionCard>
  );
}

/** Home cards that exist only while Leave is on, for the people who may see them. */
export function LeaveHomeCards() {
  const { me } = useSession();
  const on = useLeaveOn();
  const approvals = useApprovalsAvailable();
  const showAway = on && can(me, "leave.application.view");
  if (!on && !approvals) return null;
  if (!showAway && !approvals) return null;
  return (
    <div className="grid-2 leave-home">
      {showAway ? <AwayToday /> : null}
      {approvals ? <PendingApprovals /> : null}
    </div>
  );
}
