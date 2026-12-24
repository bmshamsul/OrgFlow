/** Income tax, provident fund, gratuity and bonus types, read only (they are changed on the web). */
import { Landmark } from "lucide-react-native";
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
import { loadBonusTypes, loadStatutory, loadTaxYears } from "./api";
import { moneyText, type BonusType, type Statutory } from "./model";

const onOff = (on: boolean): string => (on ? t("payStatOn") : t("payStatOff"));

function contribution(part: { mode: string; value: string }, currency: string): string {
  return part.mode === "percent"
    ? t("payStatPfPercent", { value: String(Number(part.value)) })
    : moneyText(part.value, currency);
}

function bonusText(b: BonusType, currency: string): string {
  const amount =
    b.calculation === "fixed"
      ? moneyText(b.value, currency)
      : t(
          b.calculation === "percent_of_basic"
            ? "payStatBonusPercentBasic"
            : "payStatBonusPercentGross",
          {
            value: String(Number(b.value)),
          },
        );
  return t("payStatBonusRule", { amount, months: String(b.eligible_after_months) });
}

export function StatutorySettings() {
  const { me } = useSession();
  const currency = me?.organization?.base_currency ?? "";
  const settings = useLoad(loadStatutory, "pay-statutory");
  const years = useLoad(loadTaxYears, "pay-tax-years");
  const bonuses = useLoad(loadBonusTypes, "pay-bonus-types");
  const s: Statutory | null = settings.data;
  return (
    <Screen testID="payroll-statutory">
      {!s ? (
        settings.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={settings.reload} />
          </View>
        ) : (
          <SkeletonRows count={4} />
        )
      ) : (
        <>
          <View style={styles.pad}>
            <Notice>{t("payStatToConfirm")}</Notice>
          </View>
          <SectionCard title={t("payStatTax")} padded={false}>
            <ListGroup>
              <ListRow title={t("payStatTax")} value={onOff(s.tax_enabled)} testID="stat-tax" />
            </ListGroup>
            {(years.data ?? []).length === 0 ? (
              <EmptyState icon={Landmark} title={t("payStatNoYears")} />
            ) : (
              <ListGroup>
                {(years.data ?? []).map((y) => (
                  <ListRow
                    key={y.id}
                    title={y.label}
                    subtitle={
                      t("payStatYearPeriod", {
                        start: y.start_date,
                        end: y.end_date,
                        n: String(y.slabs.length),
                      }) + (y.is_active ? "" : `. ${t("payStatYearInactive")}`)
                    }
                    testID={`stat-year-${y.label}`}
                  />
                ))}
              </ListGroup>
            )}
          </SectionCard>
          <SectionCard title={t("payStatPf")} padded={false}>
            <ListGroup>
              <ListRow title={t("payStatPf")} value={onOff(s.pf.enabled)} testID="stat-pf" />
              <ListRow
                title={t("payStatPfEmployee")}
                value={contribution(s.pf.employee, currency)}
              />
              <ListRow title={t("payStatPfCompany")} value={contribution(s.pf.company, currency)} />
              <ListRow
                title={t("payStatPfEligible")}
                value={t("payStatMonths", { n: String(s.pf.eligible_months) })}
              />
              {s.pf.vesting.map((v) => (
                <ListRow
                  key={v.years}
                  title={t("payStatVesting", { years: String(v.years) })}
                  value={`${Number(v.percent)}%`}
                />
              ))}
            </ListGroup>
          </SectionCard>
          <SectionCard title={t("payStatGratuity")} padded={false}>
            <ListGroup>
              <ListRow
                title={t("payStatGratuity")}
                value={onOff(s.gratuity.enabled)}
                testID="stat-gratuity"
              />
              <ListRow
                title={t("payStatGratuityRule", {
                  months: String(Number(s.gratuity.months_per_year)),
                  years: String(s.gratuity.min_years),
                })}
              />
            </ListGroup>
          </SectionCard>
          <SectionCard title={t("payStatBonuses")} padded={false}>
            {(bonuses.data ?? []).length === 0 ? (
              <EmptyState icon={Landmark} title={t("payStatNoBonuses")} />
            ) : (
              <ListGroup>
                {(bonuses.data ?? []).map((b) => (
                  <ListRow
                    key={b.id}
                    title={b.name}
                    subtitle={`${bonusText(b, currency)}${b.is_active ? "" : `. ${t("payStatYearInactive")}`}`}
                    testID={`stat-bonus-${b.name}`}
                  />
                ))}
              </ListGroup>
            )}
          </SectionCard>
          <View style={styles.pad}>
            <Notice>{t("payStatWebOnly")}</Notice>
          </View>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ pad: { padding: space.lg, gap: space.md } });
