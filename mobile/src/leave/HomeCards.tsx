/** Home cards: pending approvals, my leave and who is away today. Each shows only when its
 * feature is on and the user holds the permission, and loads itself (failures stay quiet: the
 * rest of Home still works). */
import { orgToday } from "../orgDate";
import { approvalsInbox, leaveCalendar, leaveMyBalances } from "@orgflow/api-client";
import { ClipboardCheck, Plus } from "lucide-react-native";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";
import { StyleSheet, View } from "react-native";

import { call, useLoad } from "../admin/api";
import { approvalsOn, leaveAccess } from "../features";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import { Button, ListGroup, ListRow, SectionCard, Skeleton, Txt } from "../ui";
import { BalanceRows } from "./Leave";
import { type Balance } from "./common";

function useRefocus(reload: () => void) {
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
}

export function PendingApprovalsCard() {
  const { me } = useSession();
  const on = approvalsOn(me);
  const loaded = useLoad(() => call(approvalsInbox({ query: { page_size: 1 } })), "inbox", on);
  useRefocus(loaded.reload);
  if (!on) return null;
  const count = loaded.data?.count ?? 0;
  return (
    <SectionCard title={t("pendingApprovals")} padded={false} testID="home-approvals">
      {loaded.data ? (
        <ListRow
          icon={ClipboardCheck}
          title={count > 0 ? t("pendingApprovalsCount", { count }) : t("pendingApprovalsNone")}
          subtitle={t("approvalOpen")}
          onPress={() => router.push("/approvals")}
          testID="home-approvals-open"
        />
      ) : (
        <View style={styles.pad}>
          <Skeleton height={40} />
        </View>
      )}
    </SectionCard>
  );
}

export function MyLeaveCard() {
  const { me } = useSession();
  const access = leaveAccess(me);
  const loaded = useLoad(() => call(leaveMyBalances()), "home-balances", access.balances);
  useRefocus(loaded.reload);
  if (!access.balances && !access.mine) return null;
  return (
    <SectionCard
      title={t("hmTimeOff")}
      padded={false}
      action={{
        label: t("leaveHome"),
        onPress: () => router.push("/leave"),
        testID: "home-leave-open",
      }}
      testID="home-leave"
    >
      {access.balances ? (
        loaded.data ? (
          <BalanceRows balances={loaded.data as unknown as Balance[]} />
        ) : (
          <View style={styles.pad}>
            <Skeleton height={48} />
          </View>
        )
      ) : null}
      {access.request ? (
        <View style={styles.pad}>
          <Button
            label={t("leaveRequest")}
            kind="tonal"
            icon={Plus}
            onPress={() => router.push("/leave/request")}
            testID="home-leave-request"
          />
        </View>
      ) : null}
    </SectionCard>
  );
}

export function AwayTodayCard() {
  const { me } = useSession();
  const access = leaveAccess(me);
  const today = orgToday(me);
  const loaded = useLoad(
    () => call(leaveCalendar({ query: { from: today, to: today } })),
    today,
    access.team,
  );
  useRefocus(loaded.reload);
  if (!access.team || !loaded.data) return null;
  const rows = loaded.data as unknown as {
    application_id: string;
    employee: { full_name: string };
    leave_type: { name: string };
    half_day: boolean;
  }[];
  return (
    <SectionCard title={t("awayToday")} padded={false} testID="home-away">
      {rows.length === 0 ? (
        <View style={styles.pad}>
          <Txt variant="body" tone="secondary" testID="home-away-none">
            {t("awayTodayNone")}
          </Txt>
        </View>
      ) : (
        <ListGroup>
          {rows.slice(0, 8).map((r) => (
            <ListRow
              key={r.application_id}
              title={r.employee.full_name}
              subtitle={[r.leave_type.name, r.half_day ? t("awayTodayHalf") : ""]
                .filter(Boolean)
                .join(" · ")}
              onPress={() =>
                router.push({
                  pathname: "/leave/application/[id]",
                  params: { id: r.application_id },
                })
              }
              testID={`away-${r.application_id}`}
            />
          ))}
        </ListGroup>
      )}
    </SectionCard>
  );
}

const styles = StyleSheet.create({ pad: { padding: space.lg, gap: space.md } });
