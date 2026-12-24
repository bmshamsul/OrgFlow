/** What lateness, half days and absence cost in pay, read only (the rules are changed on the web). */
import { StyleSheet, View } from "react-native";

import { useLoad } from "../admin/api";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  Screen,
  SectionCard,
  SkeletonRows,
} from "../ui";
import { loadAttendanceEffects } from "./api";
import { attendanceExample, moneyText, type AttendanceEffects } from "./model";

function dayText(a: AttendanceEffects): string {
  const days =
    a.day.divisor === "fixed"
      ? t("payAttDivFixed", { n: String(a.day.fixed_days) })
      : a.day.divisor === "working"
        ? t("payAttDivWorking")
        : t("payAttDivCalendar");
  return t("payAttDayValue", {
    basis: a.day.basis === "gross" ? t("payAttBasisGross") : t("payAttBasisBasic"),
    days,
  });
}

function lateText(a: AttendanceEffects, currency: string): string {
  const free = a.late.free > 0 ? ` ${t("payAttFree", { n: String(a.late.free) })}.` : "";
  if (a.late.method === "every_n") {
    return (
      t("payAttLateEvery", {
        n: String(a.late.every_n),
        left: a.late.leftover === "carry" ? t("payAttLeftCarry") : t("payAttLeftDrop"),
      }) + free
    );
  }
  if (a.late.method === "leave_first") {
    const type = a.from_leave.leave_types.find((x) => x.id === a.late.leave_type_id)?.name;
    const base = t("payAttLateLeaveFirst", {
      n: String(a.late.every_n),
      type: type ?? t("payAttLeaveUnavailable"),
      left: a.late.leftover === "carry" ? t("payAttLeftCarry") : t("payAttLeftDrop"),
    });
    return (a.from_leave.available ? base : `${base} ${t("payAttLeaveUnavailable")}`) + free;
  }
  if (a.late.method === "per_late") {
    return t("payAttLatePer", { amount: moneyText(a.late.amount, currency) }) + free;
  }
  return t("payAttLateOff");
}

const onOff = (on: boolean, text: string): string => (on ? text : t("payAttOff"));

function exampleText(a: AttendanceEffects, currency: string): string | null {
  if (a.late.method === "off") return null;
  const result = attendanceExample(a, "30000", 4);
  if (!result || result.late === null) return null;
  return t("payAttExampleLine", {
    salary: moneyText("30000", currency),
    days: String(result.days),
    day: moneyText(result.day.replace(/,/g, ""), currency),
    lates: "4",
    late: moneyText(result.late.replace(/,/g, ""), currency),
    carried: result.carried > 0 ? t("payAttExampleCarried", { n: String(result.carried) }) : "",
  });
}

export function AttendanceEffectsSettings() {
  const { me } = useSession();
  const currency = me?.organization?.base_currency ?? "";
  const loaded = useLoad(loadAttendanceEffects, "attendance-effects");
  const a = loaded.data;
  const example = a ? exampleText(a, currency) : null;
  return (
    <Screen testID="payroll-attendance-effects">
      {!a ? (
        loaded.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </View>
        ) : (
          <SkeletonRows count={4} />
        )
      ) : (
        <>
          <SectionCard padded={false}>
            <ListGroup>
              <ListRow title={t("payAttDay")} subtitle={dayText(a)} testID="att-day" />
              <ListRow title={t("payAttLate")} subtitle={lateText(a, currency)} testID="att-late" />
              <ListRow
                title={t("payAttHalf")}
                subtitle={onOff(a.half_day.enabled, t("payAttHalfOn"))}
                testID="att-half"
              />
              <ListRow
                title={t("payAttAbsence")}
                subtitle={onOff(a.absence.enabled, t("payAttAbsenceOn"))}
                testID="att-absence"
              />
              <ListRow
                title={t("payAttPf")}
                subtitle={onOff(a.pf_after_deductions, t("payAttPfOn"))}
                testID="att-pf"
              />
              <ListRow
                title={t("payAttGratuity")}
                subtitle={onOff(a.gratuity_reduces, t("payAttGratuityOn"))}
                testID="att-gratuity"
              />
            </ListGroup>
          </SectionCard>
          {example ? (
            <SectionCard title={t("payAttExample")}>
              <View style={styles.pad}>
                <ListRow title={example} testID="att-example" />
              </View>
            </SectionCard>
          ) : null}
          <View style={styles.pad}>
            {!a.from_leave.available && <Notice>{t("payAttFromLeave")}</Notice>}
            <Notice>{t("payAttWebOnly")}</Notice>
          </View>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ pad: { padding: space.lg, gap: space.md } });
