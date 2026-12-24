/** Salary payment on the phone: the signed-in person's own payment method (read only, numbers
 * masked by the server) and the payment files already made for a finalized run (shared through the
 * system share sheet). Making a file and setting layouts stay on the web. */
import {
  payrollMyPaymentMethod,
  payrollRunPaymentFileDownload,
  payrollRunPaymentFilesList,
} from "@orgflow/api-client";
import { FileSpreadsheet } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, useLoad } from "../admin/api";
import { shareDownloaded } from "../files";
import { t } from "../strings";
import { space } from "../theme";
import { Button, ErrorText, ListGroup, ListRow, SectionCard, Txt } from "../ui";
import { payCall } from "./api";
import { dayText, moneyText } from "./model";

type OwnMethod = {
  current: {
    kind: string;
    institution: { name: string } | null;
    branch_name: string;
    account_name: string;
    account_number: string;
    wallet_number: string;
    effective_from: string;
  } | null;
};

type PaymentFile = {
  id: string;
  layout: { name: string };
  filename: string;
  included_count: number;
  total: string;
  currency: string;
  excluded: unknown[];
  created_at: string;
};

const kindLabel = (kind: string) =>
  kind === "bank"
    ? t("pfMethodBank")
    : kind === "mobile_wallet"
      ? t("pfMethodWallet")
      : kind === "cash"
        ? t("pfMethodCash")
        : t("pfMethodCheque");

/** How the signed-in person is paid. Nothing shows when the server has nothing for them. */
export function MyPaymentMethod() {
  const loaded = useLoad(() => payCall<OwnMethod>(payrollMyPaymentMethod()), "my-payment-method");
  if (loaded.loading || loaded.failed || !loaded.data) return null;
  const m = loaded.data.current;
  return (
    <SectionCard title={t("pfMyMethodTitle")} padded={false} testID="my-payment-method">
      {m ? (
        <>
          <ListGroup>
            <ListRow
              title={kindLabel(m.kind)}
              subtitle={t("pfStartsOn", { date: dayText(m.effective_from) })}
              value={m.institution?.name}
              testID="pf-kind"
            />
            {m.branch_name ? <ListRow title={t("pfBranch")} value={m.branch_name} /> : null}
            {m.account_name ? <ListRow title={t("pfAccountName")} value={m.account_name} /> : null}
            {m.account_number ? (
              <ListRow
                title={t("pfAccountNumber")}
                value={m.account_number}
                testID="pf-account-number"
              />
            ) : null}
            {m.wallet_number ? (
              <ListRow
                title={t("pfWalletNumber")}
                value={m.wallet_number}
                testID="pf-wallet-number"
              />
            ) : null}
          </ListGroup>
          <View style={styles.pad}>
            <Txt variant="secondary" tone="secondary">
              {t("pfMaskedNote")}
            </Txt>
          </View>
        </>
      ) : (
        <View style={styles.pad}>
          <Txt variant="secondary" tone="secondary" testID="pf-none">
            {t("pfNoMethod")}
          </Txt>
        </View>
      )}
    </SectionCard>
  );
}

/** The files already made for a finalized run, for the people who may export them. */
export function RunPaymentFiles({ runId }: { runId: string }) {
  const loaded = useLoad(
    () => payCall<PaymentFile[]>(payrollRunPaymentFilesList({ path: { run_id: runId } })),
    `payment-files-${runId}`,
  );
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  async function share(file: PaymentFile) {
    setBusy(file.id);
    setProblem("");
    const result = await call(
      payrollRunPaymentFileDownload({
        path: { run_id: runId, export_id: file.id },
        parseAs: "arrayBuffer",
      }),
    );
    if (!result.ok) {
      setBusy("");
      setProblem(t("pfFileFailed"));
      return;
    }
    const opened = await shareDownloaded(
      { id: file.id, name: file.filename },
      result.data as unknown as ArrayBuffer,
    );
    setBusy("");
    if (opened === "failed") setProblem(t("pfFileFailed"));
    if (opened === "unavailable") setProblem(t("pfFileUnavailable"));
  }
  if (loaded.loading) return null;
  const rows = loaded.data ?? [];
  return (
    <SectionCard title={t("pfFilesTitle")} padded={false} testID="run-payment-files">
      {loaded.failed ? (
        <View style={styles.pad}>
          <ErrorText>{t("loadFailed")}</ErrorText>
        </View>
      ) : rows.length === 0 ? (
        <View style={styles.pad}>
          <Txt variant="secondary" tone="secondary" testID="pf-files-empty">
            {t("pfFilesEmpty")}
          </Txt>
        </View>
      ) : (
        <ListGroup>
          {rows.map((file) => (
            <View key={file.id}>
              <ListRow
                icon={FileSpreadsheet}
                title={t("pfFileRow", {
                  count: file.included_count,
                  total: moneyText(file.total, file.currency),
                })}
                subtitle={`${t("pfFileMeta", {
                  layout: file.layout.name,
                  date: dayText(file.created_at),
                })}${file.excluded.length ? ` · ${t("pfFileExcluded", { count: file.excluded.length })}` : ""}`}
                testID={`pf-file-${file.id}`}
              />
              <View style={styles.pad}>
                <Button
                  label={t("pfDownload")}
                  kind="outlined"
                  busy={busy === file.id}
                  onPress={() => void share(file)}
                  testID={`pf-share-${file.id}`}
                />
              </View>
            </View>
          ))}
        </ListGroup>
      )}
      {problem ? (
        <View style={styles.pad}>
          <ErrorText testID="pf-files-error">{problem}</ErrorText>
        </View>
      ) : null}
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg },
});
