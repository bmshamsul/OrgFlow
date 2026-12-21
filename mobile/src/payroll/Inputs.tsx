/** Attendance inputs of a month (payroll.input.manage): what each source says per person and a
 * form for manual entries. Precedence is manual, then import, then OrgFlow modules; the server
 * keeps every override visible in the run. */
import { payrollInputsSave } from "@orgflow/api-client";
import { Pencil } from "lucide-react-native";
import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors, type Outcome } from "../admin/api";
import { useFeed } from "../admin/paging";
import { FormSheet } from "../admin/QuickCreate";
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
  Picker,
  PickerField,
  Screen,
  SearchField,
  SectionCard,
  SkeletonRows,
  Snackbar,
  TextField,
  Txt,
} from "../ui";
import { PAGE_SIZE, loadInputs, payCall } from "./api";
import {
  INPUT_FIELDS,
  inputFieldLabel,
  monthLabel,
  plain,
  recentMonths,
  sourceLabel,
  type InputField,
  type InputRow,
} from "./model";

/** The first month listed is the one just ended: it is the month that is normally paid. */

const manualOf = (row: InputRow, field: InputField): string => {
  const value = row.by_source.manual?.[field];
  return value === null || value === undefined ? "" : plain(value);
};

function summary(row: InputRow): string {
  return INPUT_FIELDS.map((field) => {
    const value = row.values[field];
    return value === null || value === undefined
      ? t("payInputNoValue", { label: inputFieldLabel(field) })
      : t("payInputValue", {
          label: inputFieldLabel(field),
          value: plain(value),
          source: sourceLabel(row.sources[field] ?? ""),
        });
  }).join("\n");
}

export function InputsScreen() {
  const { me } = useSession();
  // The months are counted in the organization's time zone, not the phone's.
  const MONTHS = useMemo(
    () => recentMonths(new Date(), 12, me?.organization?.timezone),
    [me?.organization?.timezone],
  );
  const [month, setMonth] = useState(MONTHS[1] ?? MONTHS[0] ?? "");
  const [choosing, setChoosing] = useState(false);
  const [text, setText] = useState("");
  const [period, setPeriod] = useState("open");
  const [editing, setEditing] = useState<InputRow | null>(null);
  const [message, setMessage] = useState("");
  const query = text.trim();
  const feed = useFeed<InputRow, number>(async (cursor) => {
    const number = cursor ?? 1;
    const result = await loadInputs(month, number, query);
    if (!result.ok) return result;
    setPeriod(result.data.period?.status ?? "open");
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, `${month}|${query}`);
  const locked = period === "finalized";
  return (
    <Screen
      testID="payroll-inputs"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
    >
      <PickerField
        label={t("payChooseMonth")}
        value={monthLabel(month)}
        onPress={() => setChoosing(true)}
        testID="inputs-month"
      />
      <SearchField
        value={text}
        onChangeText={setText}
        placeholder={t("payInputsSearch")}
        testID="inputs-search"
      />
      {locked ? <Notice testID="inputs-locked">{t("payInputsLocked")}</Notice> : null}
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={4} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText testID="inputs-error">{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={Pencil} title={t("payInputsNone")} testID="inputs-empty" />
        ) : (
          <>
            <ListGroup>
              {feed.rows.map((row) => (
                <ListRow
                  key={row.employee.id}
                  title={`${row.employee.full_name} (${row.employee.employee_code})`}
                  subtitle={summary(row)}
                  onPress={locked ? undefined : () => setEditing(row)}
                  testID={`inputs-row-${row.employee.employee_code}`}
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
      <Picker
        visible={choosing}
        title={t("payMonthChoose")}
        options={MONTHS.map((m) => ({ key: m, label: monthLabel(m) }))}
        selected={month}
        onSelect={(key) => {
          if (key) setMonth(key);
          setChoosing(false);
        }}
        onClose={() => setChoosing(false)}
        testID="inputs-month-picker"
      />
      <InputsEditor
        month={month}
        row={editing}
        onClose={() => setEditing(null)}
        onSaved={(changed) => {
          setEditing(null);
          setMessage(changed > 0 ? t("payInputsSaved") : t("payInputsNothing"));
          feed.reload();
        }}
      />
    </Screen>
  );
}

function InputsEditor({
  month,
  row,
  onClose,
  onSaved,
}: {
  month: string;
  row: InputRow | null;
  onClose: () => void;
  onSaved: (changed: number) => void;
}) {
  return (
    <FormSheet
      visible={row !== null}
      title={row ? t("payInputsEditTitle", { name: row.employee.full_name }) : ""}
      onClose={onClose}
      testID="inputs-editor"
    >
      {row ? <EditorBody key={row.employee.id} month={month} row={row} onSaved={onSaved} /> : null}
    </FormSheet>
  );
}

function EditorBody({
  month,
  row,
  onSaved,
}: {
  month: string;
  row: InputRow;
  onSaved: (changed: number) => void;
}) {
  const [draft, setDraft] = useState<Record<InputField, string>>(
    () =>
      Object.fromEntries(INPUT_FIELDS.map((f) => [f, manualOf(row, f)])) as Record<
        InputField,
        string
      >,
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const fields = fieldErrors(failure);

  async function save() {
    // Only what changed is sent; an emptied box clears the manual entry.
    const body: Record<string, string | null> = { employee_id: row.employee.id };
    let changes = 0;
    for (const field of INPUT_FIELDS) {
      const was = manualOf(row, field);
      const now = draft[field].trim();
      if (now === was) continue;
      body[field] = now === "" ? null : now;
      changes += 1;
    }
    if (changes === 0) {
      onSaved(0);
      return;
    }
    setBusy(true);
    setFailure(null);
    const result = await payCall<{ changed: number }>(
      payrollInputsSave({ path: { month }, body: { rows: [body] } }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onSaved(result.data.changed);
  }

  const others = (field: InputField): string => {
    const parts = Object.entries(row.by_source)
      .filter(([source, values]) => source !== "manual" && values?.[field] != null)
      .map(([source, values]) => `${sourceLabel(source)} ${plain(values[field])}`);
    return parts.length ? t("payOthersSay", { list: parts.join(", ") }) : t("payInputManualHint");
  };

  return (
    <>
      <Txt variant="secondary" tone="secondary">
        {t("payInputsHelp")}
      </Txt>
      {INPUT_FIELDS.map((field) => (
        <TextField
          key={field}
          label={inputFieldLabel(field)}
          value={draft[field]}
          onChangeText={(v) => setDraft((d) => ({ ...d, [field]: v }))}
          keyboardType="decimal-pad"
          helper={others(field)}
          error={fields[`rows.0.${field}`]}
          testID={`input-${field}`}
        />
      ))}
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="inputs-save-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="inputs-save" />
    </>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
});
