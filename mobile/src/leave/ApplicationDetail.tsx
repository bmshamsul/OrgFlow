/** One leave application: dates, days, reason, status, its approval and the cancel action the
 * server allows (BR-61, BR-65). Your own application is read from the "my" endpoint, anyone
 * else's from the scoped one. */
import {
  leaveApplicationsCancel,
  leaveApplicationsGet,
  leaveApplicationsPdf,
  leaveMyApplicationsCancel,
  leaveMyApplicationsGet,
  leaveMyApplicationsPdf,
} from "@orgflow/api-client";
import { CalendarDays, Undo2 } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, useLoad } from "../admin/api";
import { leaveAccess, approvalsOn } from "../features";
import { relativeTime } from "../format";
import { PrintPdfButton } from "../print/PrintPdf";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  ErrorText,
  ListGroup,
  ListRow,
  PageHeader,
  Screen,
  SectionCard,
  Skeleton,
  Snackbar,
} from "../ui";
import { AttachmentRow } from "./Attachments";
import { LeaveStatus, daysText, rangeText, type Application } from "./common";

export function ApplicationDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const access = leaveAccess(me);
  const loaded = useLoad<Application>(async () => {
    // The employee's own endpoint first; someone else's application needs the scoped one.
    if (access.mine) {
      const own = await call(leaveMyApplicationsGet({ path: { application_id: id } }));
      if (own.ok || !access.team) return own as never;
    }
    return call(leaveApplicationsGet({ path: { application_id: id } })) as never;
  }, id);
  const a = loaded.data;
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const own = Boolean(a?.employee && a.employee.id === me?.employee?.id);

  async function cancel() {
    setBusy(true);
    setError("");
    const path = { application_id: id };
    const result = await call(
      own && access.mine ? leaveMyApplicationsCancel({ path }) : leaveApplicationsCancel({ path }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setConfirm(false);
    setMessage(t("leaveCancelled"));
    loaded.reload();
  }

  if (!a)
    return (
      <Screen testID="application">
        {loaded.failed ? (
          <>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </>
        ) : (
          <View style={styles.gap}>
            <Skeleton height={64} />
            <Skeleton height={140} />
          </View>
        )}
      </Screen>
    );

  return (
    <Screen
      testID="application"
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="application-flash" />
      }
    >
      <PageHeader
        icon={CalendarDays}
        title={a.leave_type.name}
        subtitle={rangeText(a.start_date, a.end_date)}
      >
        <LeaveStatus status={a.status} notice={a.is_notice} />
      </PageHeader>

      {a.can_resubmit && own && access.request ? (
        <Button
          label={t("leaveApplyAgain")}
          onPress={() => router.push({ pathname: "/leave/request", params: { again: a.id } })}
          testID="application-again"
        />
      ) : null}

      <PrintPdfButton
        id={a.id}
        name={`leave-application-${a.id.slice(0, 8)}.pdf`}
        load={() =>
          own && access.mine
            ? call(
                leaveMyApplicationsPdf({ path: { application_id: a.id }, parseAs: "arrayBuffer" }),
              )
            : call(leaveApplicationsPdf({ path: { application_id: a.id }, parseAs: "arrayBuffer" }))
        }
        testID="application-print"
      />

      {a.can_cancel && (own ? access.mine : access.team) ? (
        <Button
          label={t("leaveCancel")}
          kind="danger"
          icon={Undo2}
          onPress={() => {
            setError("");
            setConfirm(true);
          }}
          testID="application-cancel"
        />
      ) : null}

      <SectionCard padded={false}>
        <ListGroup>
          {a.employee && !own ? (
            <ListRow title={t("leaveEmployee")} value={a.employee.full_name} />
          ) : null}
          <ListRow title={t("leaveType")} value={a.leave_type.name} />
          <ListRow
            title={t("leaveDaysLabel")}
            value={a.half_day ? `${daysText(a.days)} (${t("leaveHalfDay")})` : daysText(a.days)}
            testID="application-days"
          />
          {a.reason ? <ListRow title={t("leaveReason")} value={a.reason} /> : null}
          <ListRow title={t("leaveSubmittedOn")} value={relativeTime(a.created_at)} />
          {(a.attachments ?? []).map((f) => (
            <AttachmentRow key={f.id} file={f} />
          ))}
          {a.resubmission_of ? <ListRow title={t("leaveResubmitOf")} chevron={false} /> : null}
        </ListGroup>
      </SectionCard>

      {a.approval_request_id && approvalsOn(me) && !a.is_notice ? (
        <Button
          label={t("leaveOpenApproval")}
          kind="outlined"
          onPress={() =>
            router.push({
              pathname: "/approval/[id]",
              params: { id: a.approval_request_id ?? "" },
            })
          }
          testID="application-approval"
        />
      ) : null}

      <ConfirmDialog
        visible={confirm}
        title={t("leaveCancelTitle")}
        body={t("leaveCancelBody")}
        confirmLabel={t("leaveCancel")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void cancel()}
        onCancel={() => setConfirm(false)}
        testID="application-confirm"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ gap: { gap: space.md } });
