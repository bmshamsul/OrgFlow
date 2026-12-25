/** The Exit tab of an employee: when and how employment ends, the private notes (only when the
 * server sends them), the settlement status and the offboarding checklist. HR starts an exit on
 * the web. */
import { LogOut } from "lucide-react-native";
import { StyleSheet, View } from "react-native";

import { useLoad } from "../admin/api";
import { EmployeeOnboarding } from "../hr/Onboarding";
import { longDay } from "../format";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  SectionCard,
  SkeletonRows,
  StatusPill,
} from "../ui";
import { loadExit } from "./api";

const rehire = (value: boolean | null): string =>
  t(value === true ? "exitRehireYes" : value === false ? "exitRehireNo" : "exitRehireUnknown");

export function EmployeeExit({
  employeeId,
  canSeeChecklist,
  canManageChecklist,
  notify,
}: {
  employeeId: string;
  canSeeChecklist: boolean;
  canManageChecklist: boolean;
  notify: (message: string) => void;
}) {
  const loaded = useLoad(() => loadExit(employeeId), `exit-${employeeId}`);
  if (loaded.loading) return <SkeletonRows count={3} />;
  if (loaded.failed)
    return (
      <View style={styles.pad}>
        <ErrorText testID="exit-error">{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
      </View>
    );
  const exit = loaded.data;
  if (!exit)
    return (
      <SectionCard>
        <EmptyState
          icon={LogOut}
          title={t("exitNone")}
          body={t("exitNoneHint")}
          testID="exit-empty"
        />
      </SectionCard>
    );
  return (
    <View style={styles.stack} testID="exit-details">
      <SectionCard title={t("exitTab")} padded={false}>
        <ListGroup>
          <ListRow
            title={t("exitType")}
            subtitle={exit.exit_type.name}
            trailing={
              <StatusPill
                label={t(
                  `exit${exit.status === "ended" ? "StatusEnded" : exit.status === "cancelled" ? "StatusCancelled" : "StatusPlanned"}` as MessageKey,
                )}
                tone={exit.status === "ended" ? "neutral" : "warning"}
              />
            }
            chevron={false}
          />
          <ListRow
            title={t("exitNotice")}
            subtitle={exit.notice_given_on ? (longDay(exit.notice_given_on) ?? "") : "—"}
            chevron={false}
          />
          <ListRow
            title={t("exitLastDay")}
            subtitle={longDay(exit.last_working_day) ?? ""}
            chevron={false}
          />
          <ListRow
            title={t("exitRehire")}
            subtitle={rehire(exit.rehire_eligible)}
            chevron={false}
          />
          {exit.can_see_private ? (
            <>
              <ListRow title={t("exitReason")} subtitle={exit.reason || "—"} chevron={false} />
              <ListRow
                title={t("exitInterview")}
                subtitle={exit.interview_notes || "—"}
                chevron={false}
              />
            </>
          ) : (
            <ListRow title={t("exitReason")} subtitle={t("exitPrivate")} chevron={false} />
          )}
          <ListRow
            title={t("exitSettlement")}
            subtitle={
              exit.settlement_status
                ? t(`stlStatus_${exit.settlement_status}` as MessageKey)
                : t("exitSettlementNone")
            }
            chevron={false}
            testID="exit-settlement-status"
          />
        </ListGroup>
      </SectionCard>
      {canSeeChecklist && exit.status !== "cancelled" ? (
        <EmployeeOnboarding
          employeeId={employeeId}
          canManage={canManageChecklist}
          notify={notify}
          purpose="offboarding"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
  pad: { padding: space.lg, gap: space.md },
});
