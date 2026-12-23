/** How overtime is paid, read only (the method and the rules per job title are changed on the web). */
import { Clock } from "lucide-react-native";
import { StyleSheet, View } from "react-native";

import { useLoad } from "../admin/api";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  Screen,
  SectionCard,
  SkeletonRows,
} from "../ui";
import { loadPaySettings } from "./api";
import { moneyText, type OvertimeMethod, type OvertimeRule, type PaySettings } from "./model";

function methodLabel(method: OvertimeMethod): string {
  return method === "none"
    ? t("payOtNone")
    : method === "fixed"
      ? t("payOtFixed")
      : t("payOtBasic");
}

function methodHelp(s: PaySettings, currency: string): string {
  if (s.overtime_method === "none") return t("payOtNoneHelp");
  if (s.overtime_method === "fixed") {
    return t("payOtFixedHelp", { rate: moneyText(s.overtime_rate, currency) });
  }
  return t("payOtBasicHelp", {
    hours: String(s.overtime_hours_per_month),
    multiplier: Number(s.overtime_multiplier).toFixed(2),
  });
}

function ruleText(rule: OvertimeRule, currency: string): string {
  return rule.rate !== null
    ? t("payOtRuleRate", { rate: moneyText(rule.rate, currency) })
    : t("payOtRuleMultiplier", { multiplier: Number(rule.multiplier).toFixed(2) });
}

export function OvertimeSettings() {
  const { me } = useSession();
  const currency = me?.organization?.base_currency ?? "";
  const loaded = useLoad(loadPaySettings, "pay-settings");
  const settings = loaded.data;
  return (
    <Screen testID="payroll-overtime">
      {!settings ? (
        loaded.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </View>
        ) : (
          <SkeletonRows count={3} />
        )
      ) : (
        <>
          <SectionCard padded={false}>
            <ListGroup>
              <ListRow
                title={t("payOtMethod")}
                subtitle={`${methodLabel(settings.overtime_method)}. ${methodHelp(settings, currency)}`}
                testID="overtime-method"
              />
            </ListGroup>
          </SectionCard>
          <SectionCard title={t("payOtPositions")} padded={false}>
            {settings.overtime_method === "none" ? (
              <View style={styles.pad}>
                <Notice>{t("payOtGreyed")}</Notice>
              </View>
            ) : null}
            {settings.positions.length === 0 ? (
              <EmptyState icon={Clock} title={t("payOtNoPositions")} testID="overtime-empty" />
            ) : (
              <ListGroup>
                {settings.positions.map((rule) => (
                  <ListRow
                    key={rule.id}
                    title={rule.job_title}
                    subtitle={ruleText(rule, currency)}
                    testID={`overtime-rule-${rule.job_title}`}
                  />
                ))}
              </ListGroup>
            )}
          </SectionCard>
          <View style={styles.pad}>
            <Notice>{t("payOtWebOnly")}</Notice>
          </View>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ pad: { padding: space.lg, gap: space.md } });
