/** Home cards of Phase 7: unread messages, announcements waiting for you and today's events. Each
 * exists only while it has something to show; failures stay quiet so the rest of Home works. */
import { router } from "expo-router";
import { CalendarDays, Megaphone, MessageSquare } from "lucide-react-native";

import { useLoad } from "../admin/api";
import { dateIn } from "../attendance/model";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { ListGroup, ListRow, SectionCard } from "../ui";
import { commAccess } from "./access";
import { loadAnnouncements, loadFeed } from "./api";
import { useRefreshOnFocus, useZone } from "./Bits";
import { timeText } from "./model";
import { useCommSummary } from "./Summary";
import { StatusPill } from "../ui";

export function UnreadMessagesCard() {
  const { me } = useSession();
  const on = commAccess(me).messages;
  const { messages } = useCommSummary();
  if (!on || messages === 0) return null;
  return (
    <SectionCard title={t("cmHomeUnreadMessages")} padded={false} testID="home-messages">
      <ListGroup>
        <ListRow
          icon={MessageSquare}
          title={t("cmHomeOpenMessages")}
          subtitle={t("cmHomeMessagesBody", { count: messages })}
          trailing={<StatusPill label={String(messages)} tone="info" />}
          onPress={() => router.push("/messages")}
          testID="home-messages-open"
        />
      </ListGroup>
    </SectionCard>
  );
}

export function AnnouncementsCard() {
  const { me } = useSession();
  const on = commAccess(me).announcements;
  const { announcements, toAcknowledge } = useCommSummary();
  const waiting = announcements > 0 || toAcknowledge > 0;
  const loaded = useLoad(
    () => loadAnnouncements(1, announcements > 0 ? "unread" : "pending"),
    `home-announcements:${announcements}:${toAcknowledge}`,
    on && waiting,
  );
  useRefreshOnFocus(loaded.reload);
  if (!on || !waiting) return null;
  const rows = (loaded.data?.results ?? []).slice(0, 3);
  return (
    <SectionCard
      title={t("cmHomeUnreadAnnouncements")}
      padded={false}
      action={{
        label: t("cmHomeAnnouncementsAll"),
        onPress: () => router.push("/announcements"),
        testID: "home-announcements-open",
      }}
      testID="home-announcements"
    >
      <ListGroup>
        {rows.map((a) => (
          <ListRow
            key={a.id}
            icon={Megaphone}
            title={a.title}
            subtitle={
              a.requires_acknowledgement && !a.acknowledged
                ? t("cmNeedsAck")
                : (a.author?.name ?? "")
            }
            onPress={() => router.push({ pathname: "/announcement/[id]", params: { id: a.id } })}
            testID={`home-announcement-${a.id}`}
          />
        ))}
      </ListGroup>
    </SectionCard>
  );
}

export function TodaysEventsCard() {
  const { me } = useSession();
  const on = commAccess(me).calendar;
  const zone = useZone();
  const today = dateIn(new Date().toISOString(), zone);
  const loaded = useLoad(() => loadFeed(today, today, "events"), `home-events:${today}`, on);
  const { invitations } = useCommSummary();
  useRefreshOnFocus(loaded.reload);
  const rows = loaded.data?.events ?? [];
  if (!on || (rows.length === 0 && invitations === 0)) return null;
  return (
    <SectionCard
      title={t("cmHomeTodaysEvents")}
      padded={false}
      action={{
        label: t("cmHomeOpenCalendar"),
        onPress: () => router.push("/calendar"),
        testID: "home-calendar-open",
      }}
      testID="home-events"
    >
      <ListGroup>
        {rows.slice(0, 4).map((e) => (
          <ListRow
            key={`${e.id}-${e.start}`}
            icon={CalendarDays}
            title={e.title}
            subtitle={e.all_day ? t("cmAllDay") : timeText(e, zone)}
            onPress={() => router.push({ pathname: "/calendar/event/[id]", params: { id: e.id } })}
            testID={`home-event-${e.id}`}
          />
        ))}
        {invitations > 0 ? (
          <ListRow
            icon={CalendarDays}
            title={t("cmHomeInvitations")}
            subtitle={t("cmInvitationsBadge", { count: invitations })}
            onPress={() => router.push("/calendar")}
            testID="home-invitations"
          />
        ) : null}
      </ListGroup>
    </SectionCard>
  );
}
