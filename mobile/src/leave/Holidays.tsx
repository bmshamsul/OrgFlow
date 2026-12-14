/** Holidays (leave.type.manage): the days the organization is closed. They are left out when the
 * server counts leave days. A year at a time; add, edit and delete. */
import {
  holidaysCreate,
  holidaysDelete,
  holidaysList,
  holidaysUpdate,
  type Holiday,
} from "@orgflow/api-client";
import { CalendarOff, ChevronLeft, ChevronRight, Plus } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { longDay } from "../format";
import { t } from "../strings";
import { space, touch, useTheme } from "../theme";
import {
  Button,
  ConfirmDialog,
  DateField,
  EmptyState,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  SkeletonRows,
  Snackbar,
  TextField,
  Txt,
} from "../ui";

type Editing = { id: string | null; date: string; name: string } | null;

export function HolidayList() {
  const theme = useTheme();
  const [year, setYear] = useState(() => new Date().getFullYear());
  const loaded = useLoad(() => call(holidaysList({ query: { year } })), String(year));
  const [editing, setEditing] = useState<Editing>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [message, setMessage] = useState("");
  const fields = fieldErrors(failure);

  const open = (value: Editing) => {
    setFailure(null);
    setEditing(value);
  };

  async function save() {
    if (!editing) return;
    setBusy(true);
    setFailure(null);
    const body = { date: editing.date, name: editing.name.trim() };
    const result = await call(
      editing.id
        ? holidaysUpdate({ path: { holiday_id: editing.id }, body })
        : holidaysCreate({ body }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    setEditing(null);
    setMessage(t("holidaySaved"));
    loaded.reload();
  }

  async function remove() {
    if (!editing?.id) return;
    setBusy(true);
    const result = await call(holidaysDelete({ path: { holiday_id: editing.id } }));
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      setConfirmDelete(false);
      return;
    }
    setConfirmDelete(false);
    setEditing(null);
    setMessage(t("holidayDeleted"));
    loaded.reload();
  }

  const rows: Holiday[] = loaded.data ?? [];
  return (
    <Screen
      testID="holidays"
      overlay={
        <>
          <Fab
            label={t("holidayNew")}
            icon={Plus}
            onPress={() => open({ id: null, date: "", name: "" })}
            testID="add-holiday"
          />
          <Snackbar message={message} onDismiss={() => setMessage("")} />
        </>
      }
    >
      <View style={styles.years}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("holidayPrev")}
          onPress={() => setYear(year - 1)}
          style={styles.yearButton}
          testID="holiday-prev"
        >
          <ChevronLeft size={24} strokeWidth={1.75} color={theme.text} />
        </Pressable>
        <Txt variant="sectionTitle" testID="holiday-year">
          {t("holidayYear", { year })}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("holidayNext")}
          onPress={() => setYear(year + 1)}
          style={styles.yearButton}
          testID="holiday-next"
        >
          <ChevronRight size={24} strokeWidth={1.75} color={theme.text} />
        </Pressable>
      </View>
      <SectionCard padded={false}>
        {loaded.loading && !loaded.data ? (
          <SkeletonRows count={3} />
        ) : loaded.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </View>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={CalendarOff}
            title={t("holidaysEmpty", { year })}
            testID="holidays-empty"
          />
        ) : (
          <ListGroup>
            {rows.map((h) => (
              <ListRow
                key={h.id}
                title={h.name}
                subtitle={longDay(h.date) ?? h.date}
                onPress={() => open({ id: h.id, date: h.date, name: h.name })}
                testID={`holiday-${h.date}`}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>

      <ConfirmDialog
        visible={editing !== null && !confirmDelete}
        title={editing?.id ? t("holidayEdit") : t("holidayNew")}
        confirmLabel={t("save")}
        busy={busy}
        error={
          failure && !failure.ok && Object.keys(fields).length === 0
            ? errorText(failure)
            : undefined
        }
        onConfirm={() => void save()}
        onCancel={() => setEditing(null)}
        testID="holiday-dialog"
      >
        <DateField
          label={t("holidayDate")}
          value={editing?.date ?? ""}
          onChange={(date) => setEditing((e) => (e ? { ...e, date } : e))}
          error={fields.date}
          testID="holiday-date"
        />
        <TextField
          label={t("holidayName")}
          value={editing?.name ?? ""}
          onChangeText={(name) => setEditing((e) => (e ? { ...e, name } : e))}
          error={fields.name}
          testID="holiday-name"
        />
        {editing?.id ? (
          <Button
            label={t("delete")}
            kind="danger"
            onPress={() => setConfirmDelete(true)}
            testID="holiday-delete"
          />
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        visible={confirmDelete}
        title={t("holidayDeleteTitle", { name: editing?.name ?? "" })}
        confirmLabel={t("delete")}
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
        testID="holiday-confirm"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  years: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  yearButton: { width: touch, height: touch, alignItems: "center", justifyContent: "center" },
});
