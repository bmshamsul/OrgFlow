import { announcementsList, calendarEventsList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { call } from "../api";
import { useOrgZone } from "../attendanceData";
import { byDay, timeText, zonedDate } from "../calendarData";
import {
  announcementsOn,
  as,
  calendarOn,
  useAnnouncementsSummary,
  type AnnouncementRow,
  type CalendarFeed,
  type Page,
} from "../commData";
import { useSession } from "../session";
import { t } from "../strings";
import { SectionCard } from "./ui";

function UnreadAnnouncements() {
  const summary = useAnnouncementsSummary(true);
  const unread = summary.data?.unread ?? 0;
  const pending = summary.data?.to_acknowledge ?? 0;
  const list = useQuery({
    enabled: unread > 0 || pending > 0,
    queryKey: ["announcements", "home", { unread, pending }],
    queryFn: () =>
      call(
        announcementsList({
          query: {
            unread: unread > 0 || undefined,
            pending: unread === 0 || undefined,
            page: 1,
            page_size: 3,
          },
        }),
      ).then((r) => as<Page<AnnouncementRow>>(r)),
    retry: false,
  });
  // The card exists only while something is unread or waits for an acknowledgement.
  if (unread === 0 && pending === 0) return null;
  return (
    <SectionCard title={t("cmHomeUnreadAnnouncements")}>
      <ul className="list">
        {(list.data?.results ?? []).map((a) => (
          <li key={a.id}>
            <Link to={`/announcements/${a.id}`}>{a.title}</Link>
            {a.requires_acknowledgement && !a.acknowledged ? (
              <span className="muted">{t("cmNeedsAck")}</span>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="card-footnote">
        <Link to="/announcements">{t("cmHomeAnnouncementsAll", { unread, pending })}</Link>
      </p>
    </SectionCard>
  );
}

function TodaysEvents() {
  const zone = useOrgZone();
  const today = zonedDate(new Date().toISOString(), zone);
  const feed = useQuery({
    queryKey: ["calendar", "feed", { from: today, to: today, sources: "events,holidays" }],
    queryFn: () =>
      call(
        calendarEventsList({ query: { from: today, to: today, sources: "events,holidays" } }),
      ).then((r) => as<CalendarFeed>(r)),
    retry: false,
  });
  const items = byDay(feed.data, zone).get(today);
  return (
    <SectionCard title={t("cmHomeTodaysEvents")}>
      {feed.isPending ? (
        <p className="muted">{t("loading")}</p>
      ) : !items || (items.events.length === 0 && items.holidays.length === 0) ? (
        <p className="muted">{t("cmHomeNoEvents")}</p>
      ) : (
        <ul className="list">
          {items.holidays.map((h) => (
            <li key={h}>
              <span>{t("cmHoliday", { name: h })}</span>
            </li>
          ))}
          {items.events.map((o) => (
            <li key={`${o.id}-${o.start}`}>
              <Link to={`/calendar/events/${o.id}`}>{o.title}</Link>
              <span className="muted">{o.all_day ? t("cmAllDay") : timeText(o, zone)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="card-footnote">
        <Link to="/calendar">{t("cmHomeOpenCalendar")}</Link>
      </p>
    </SectionCard>
  );
}

/** Home cards of Phase 7: announcements that wait for me and what is on today. */
export function CommHomeCards() {
  const { me } = useSession();
  const announcements = announcementsOn(me);
  const calendar = calendarOn(me);
  if (!announcements && !calendar) return null;
  return (
    <div className="grid-2 work-home">
      {announcements ? <UnreadAnnouncements /> : null}
      {calendar ? <TodaysEvents /> : null}
    </div>
  );
}
