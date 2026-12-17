/** The Communication section of the Me tab: one row per area the person may open, with the unread
 * counts of messages and announcements and the invitations waiting for an answer. */
import { router } from "expo-router";
import { CalendarDays, Flag, FolderOpen, Megaphone, MessageSquare } from "lucide-react-native";

import { useSession } from "../SessionContext";
import { t } from "../strings";
import { ListGroup, ListRow, SectionCard, StatusPill } from "../ui";
import { commAccess } from "./access";
import { useCommSummary } from "./Summary";

export function CommunicationSection() {
  const { me } = useSession();
  const access = commAccess(me);
  const summary = useCommSummary();
  if (!access.any) return null;
  return (
    <SectionCard title={t("cmSection")} padded={false} testID="section-communication">
      <ListGroup>
        {access.announcements ? (
          <ListRow
            icon={Megaphone}
            title={t("cmMenuAnnouncements")}
            subtitle={t("cmMenuAnnouncementsHint")}
            trailing={
              summary.announcements > 0 ? (
                <StatusPill
                  label={t("cmUnreadBadge", { count: summary.announcements })}
                  tone="info"
                />
              ) : undefined
            }
            onPress={() => router.push("/announcements")}
            testID="open-announcements"
          />
        ) : null}
        {access.messages ? (
          <ListRow
            icon={MessageSquare}
            title={t("cmMenuMessages")}
            subtitle={t("cmMenuMessagesHint")}
            trailing={
              summary.messages > 0 ? (
                <StatusPill label={t("cmUnreadBadge", { count: summary.messages })} tone="info" />
              ) : undefined
            }
            onPress={() => router.push("/messages")}
            testID="open-messages"
          />
        ) : null}
        {access.moderate ? (
          <ListRow
            icon={Flag}
            title={t("cmMenuReports")}
            subtitle={t("cmMenuReportsHint")}
            onPress={() => router.push("/messages/reports")}
            testID="open-message-reports"
          />
        ) : null}
        {access.documents ? (
          <ListRow
            icon={FolderOpen}
            title={t("cmMenuDocuments")}
            subtitle={t("cmMenuDocumentsHint")}
            onPress={() => router.push("/documents")}
            testID="open-documents"
          />
        ) : null}
        {access.calendar ? (
          <ListRow
            icon={CalendarDays}
            title={t("cmMenuCalendar")}
            subtitle={t("cmMenuCalendarHint")}
            trailing={
              summary.invitations > 0 ? (
                <StatusPill
                  label={t("cmInvitationsBadge", { count: summary.invitations })}
                  tone="warning"
                />
              ) : undefined
            }
            onPress={() => router.push("/calendar")}
            testID="open-calendar"
          />
        ) : null}
      </ListGroup>
    </SectionCard>
  );
}
