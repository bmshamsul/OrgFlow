import { attendanceBoard } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { call } from "../api";
import { as, useAttendanceOn, type AttBoardSummary } from "../attendanceData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { SectionCard } from "./ui";

/** "Present today" and "Not checked in" for people who may see the team board. */
export function AttendanceHomeCards() {
  const { me } = useSession();
  const on = useAttendanceOn("checkin");
  const allowed = on && can(me, "attendance.record.view");
  const board = useQuery({
    enabled: allowed,
    queryKey: ["attendance", "home-board"],
    queryFn: () => call(attendanceBoard({ query: { page_size: 1 } })),
    refetchInterval: 120_000,
    retry: false,
  });
  if (!allowed || !board.data) return null;
  const summary = as<AttBoardSummary>(board.data.summary);
  const count = (key: string) => summary[key] ?? 0;
  const present = count("present") + count("late") + count("incomplete");
  const missing = count("absent") + count("not_yet");
  const total = summary.total ?? 0;
  return (
    <div className="grid-2 att-home">
      <SectionCard title={t("attHomePresent")}>
        <p className="att-home-number" data-testid="att-home-present">
          {present}
        </p>
        <p className="muted">{t("attHomeOf", { total })}</p>
        <p className="card-footnote">
          <Link to="/attendance/team">{t("attHomeOpenBoard")}</Link>
        </p>
      </SectionCard>
      <SectionCard title={t("attHomeNotIn")}>
        <p className="att-home-number" data-testid="att-home-missing">
          {missing}
        </p>
        <p className="muted">
          {count("not_yet") > 0
            ? t("attHomeNotInNote", { count: count("not_yet") })
            : t("attHomeOf", { total })}
        </p>
        <p className="card-footnote">
          <Link to="/attendance/team">{t("attHomeOpenBoard")}</Link>
        </p>
      </SectionCard>
    </div>
  );
}
