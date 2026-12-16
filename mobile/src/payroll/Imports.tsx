/** The history of payroll imports (payroll.import.manage). Files are uploaded, mapped and checked
 * on the web: the column mapping needs a wide screen, so the phone only shows what was imported. */
import { FileSpreadsheet } from "lucide-react-native";
import { StyleSheet, View } from "react-native";

import { useFeed } from "../admin/paging";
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
  StatusPill,
} from "../ui";
import { PAGE_SIZE, loadImports } from "./api";
import { dayText, monthLabel, type ImportBatch } from "./model";

const tone = (status: string) =>
  status === "committed" ? "success" : status === "failed" ? "danger" : "neutral";

export function ImportHistory() {
  const feed = useFeed<ImportBatch, number>(async (cursor) => {
    const number = cursor ?? 1;
    const result = await loadImports(number);
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, "imports");
  return (
    <Screen testID="payroll-imports" refreshing={false} onRefresh={feed.reload}>
      <Notice testID="imports-web-only">{t("payImportsWebOnly")}</Notice>
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={FileSpreadsheet} title={t("payNoImports")} testID="imports-empty" />
        ) : (
          <>
            <ListGroup>
              {feed.rows.map((b) => (
                <ListRow
                  key={b.id}
                  icon={FileSpreadsheet}
                  title={t("payImportRow", { file: b.file_name })}
                  subtitle={[
                    t("payImportSummary", {
                      kind:
                        b.kind === "attendance"
                          ? t("payImportKindAttendance")
                          : t("payImportKindAdjustments"),
                      month: monthLabel(b.month),
                      valid: b.valid_rows,
                      total: b.total_rows,
                    }),
                    b.committed_at
                      ? t("payImportCommitted", { date: dayText(b.committed_at) })
                      : "",
                    b.error_rows > 0 ? t("payImportErrors", { count: b.error_rows }) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={<StatusPill label={b.status} tone={tone(b.status)} />}
                  testID={`import-${b.id}`}
                />
              ))}
            </ListGroup>
            {feed.hasMore ? (
              <View style={styles.pad}>
                <Button
                  label={t("loadMore")}
                  kind="outlined"
                  busy={feed.loadingMore}
                  onPress={feed.more}
                />
              </View>
            ) : null}
          </>
        )}
      </SectionCard>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
});
