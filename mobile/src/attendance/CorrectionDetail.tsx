/** One correction request: what was recorded, what was asked, its state and, while it waits, the way
 * to withdraw it. The decision itself is made in Approvals; the link opens that request. */
import {
  attendanceCorrectionsCancel,
  attendanceCorrectionsGet,
  attendanceMyCorrectionsCancel,
  attendanceMyCorrectionsGet,
  attendanceMyToday,
} from "@orgflow/api-client";
import { ClipboardCheck, Undo2 } from "lucide-react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, useLoad, type Outcome } from "../admin/api";
import { flash } from "../admin/flash";
import { approvalsOn, attendanceAccess } from "../features";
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
  StatusPill,
} from "../ui";
import { RecordLines } from "./MonthView";
import { correctionTone } from "./MyAttendance";
import { clock, correctionLabel, longDate, type Correction, type Today } from "./model";

export function CorrectionDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const access = attendanceAccess(me);
  // A person's own request is read through "my" (it needs no view permission); anyone else's
  // through the scoped endpoint.
  const loaded = useLoad(async () => {
    const mine = await call(attendanceMyCorrectionsGet({ path: { correction_id: id ?? "" } }));
    if (mine.ok || !access.teamCorrections) return mine as unknown as Outcome<Correction>;
    return (await call(
      attendanceCorrectionsGet({ path: { correction_id: id ?? "" } }),
    )) as unknown as Outcome<Correction>;
  }, id ?? "");
  const today = useLoad(() => call(attendanceMyToday()), "corr-today");
  const zone = (today.data as unknown as Today | null)?.time_zone ?? "";
  const c = loaded.data;
  const own = Boolean(c && me?.employee && c.employee.id === me.employee.id);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function cancel() {
    if (!c) return;
    setBusy(true);
    setError("");
    const result = await call(
      own
        ? attendanceMyCorrectionsCancel({ path: { correction_id: c.id } })
        : attendanceCorrectionsCancel({ path: { correction_id: c.id } }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      setAsking(false);
      return;
    }
    flash(t("attCorrectionCancelled"));
    router.back();
  }

  return (
    <Screen testID="att-correction">
      {c ? (
        <>
          <PageHeader
            icon={ClipboardCheck}
            title={t("attCorrectionDetail")}
            subtitle={`${c.employee.full_name} · ${longDate(c.work_date)}`}
          >
            <StatusPill label={correctionLabel(c.status)} tone={correctionTone(c.status)} />
          </PageHeader>

          <SectionCard
            title={t("attCorrectionRequested")}
            padded={false}
            testID="att-correction-requested"
          >
            <ListGroup>
              <ListRow title={t("attCorrectionIn")} value={clock(c.check_in_at, zone)} />
              <ListRow title={t("attCorrectionOut")} value={clock(c.check_out_at, zone)} />
              <ListRow title={t("attCorrectionReason")} value={c.reason} />
            </ListGroup>
          </SectionCard>

          <SectionCard title={t("attCorrectionCurrent")}>
            <RecordLines records={c.records} zone={zone} />
          </SectionCard>

          {c.approval_request_id && approvalsOn(me) ? (
            <SectionCard padded={false}>
              <ListRow
                icon={ClipboardCheck}
                title={t("attCorrectionOpenApproval")}
                onPress={() =>
                  router.push({
                    pathname: "/approval/[id]",
                    params: { id: c.approval_request_id ?? "" },
                  })
                }
                testID="att-correction-approval"
              />
            </SectionCard>
          ) : null}

          <ErrorText testID="att-correction-cancel-error">{error}</ErrorText>
          {c.can_cancel ? (
            <View style={styles.gap}>
              <Button
                label={t("attCorrectionCancel")}
                kind="outlined"
                icon={Undo2}
                onPress={() => setAsking(true)}
                testID="att-correction-cancel"
              />
            </View>
          ) : null}
          <ConfirmDialog
            visible={asking}
            title={t("attCorrectionCancelTitle")}
            body={t("attCorrectionCancelBody")}
            confirmLabel={t("attCorrectionCancel")}
            busy={busy}
            onConfirm={() => void cancel()}
            onCancel={() => setAsking(false)}
            testID="att-correction-confirm"
          />
        </>
      ) : loaded.failed ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : (
        <Skeleton height={160} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ gap: { gap: space.md } });
