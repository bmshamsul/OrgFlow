/** Shifts (attendance.shift.manage): the list, a shift form and who works each shift. The default
 * shift (Settings) applies to everyone without an assignment. */
import {
  attendanceShiftAssignmentsCreate,
  attendanceShiftAssignmentsDelete,
  attendanceShiftAssignmentsEnd,
  attendanceShiftAssignmentsList,
  attendanceShiftsCreate,
  attendanceShiftsDelete,
  attendanceShiftsGet,
  attendanceShiftsList,
  attendanceShiftsUpdate,
} from "@orgflow/api-client";
import { Clock, Plus, Trash2, UserPlus } from "lucide-react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { flash, takeFlash } from "../admin/flash";
import { PersonPicker, type PersonRef } from "../admin/PersonPicker";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  CheckRow,
  ConfirmDialog,
  DateField,
  EmptyState,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  Skeleton,
  SkeletonRows,
  Snackbar,
  StatusPill,
  SwitchRow,
  TextField,
  Txt,
} from "../ui";
import { TimeField } from "./TimeField";
import { longDate, parseTime, type Assignment, type Shift } from "./model";

const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

const lineOf = (s: { start_time: string; end_time: string; crosses_midnight: boolean }) =>
  t(s.crosses_midnight ? "attShiftLineNext" : "attShiftLine", {
    start: s.start_time,
    end: s.end_time,
  });

export function ShiftList() {
  const loaded = useLoad(() => call(attendanceShiftsList()), "shifts");
  const [message, setMessage] = useState("");
  const seen = useRef(false);
  const { reload } = loaded;
  useFocusEffect(
    useCallback(() => {
      const saved = takeFlash();
      if (saved) setMessage(saved);
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  const rows = (loaded.data as unknown as Shift[] | null) ?? null;
  return (
    <Screen
      testID="att-shifts"
      overlay={
        <>
          <Fab
            label={t("attShiftNew")}
            icon={Plus}
            onPress={() => router.push("/attendance/shift/new")}
            testID="att-add-shift"
          />
          <Snackbar message={message} onDismiss={() => setMessage("")} />
        </>
      }
    >
      <SectionCard padded={false}>
        {!rows ? (
          loaded.failed ? (
            <View style={styles.pad}>
              <ErrorText>{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={reload} />
            </View>
          ) : (
            <SkeletonRows count={3} />
          )
        ) : rows.length === 0 ? (
          <EmptyState icon={Clock} title={t("attShiftsNone")} testID="att-shifts-empty" />
        ) : (
          <ListGroup>
            {rows.map((s) => (
              <ListRow
                key={s.id}
                icon={Clock}
                title={s.name}
                subtitle={lineOf(s)}
                trailing={
                  s.is_default ? (
                    <StatusPill label={t("attShiftDefaultChip")} tone="success" />
                  ) : !s.is_active ? (
                    <StatusPill label={t("attShiftInactive")} tone="neutral" />
                  ) : undefined
                }
                onPress={() =>
                  router.push({ pathname: "/attendance/shift/[id]", params: { id: s.id } })
                }
                testID={`att-shift-${s.id}`}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>
    </Screen>
  );
}

type Draft = {
  name: string;
  start: string;
  end: string;
  breakMinutes: string;
  days: string[];
  active: boolean;
};

const EMPTY: Draft = {
  name: "",
  start: "09:00",
  end: "18:00",
  breakMinutes: "60",
  days: [],
  active: true,
};

const draftOf = (s: Shift): Draft => ({
  name: s.name,
  start: s.start_time,
  end: s.end_time,
  breakMinutes: String(s.break_minutes),
  days: s.weekdays ?? [],
  active: s.is_active,
});

export function ShiftForm({ creating }: { creating: boolean }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad(
    () => call(attendanceShiftsGet({ path: { shift_id: id ?? "" } })),
    id ?? "",
    !creating,
  );
  return (
    <Screen testID="att-shift-form">
      {creating ? (
        <Form initial={EMPTY} creating />
      ) : loaded.data ? (
        <Form initial={draftOf(loaded.data as unknown as Shift)} creating={false} id={id} />
      ) : loaded.failed ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : (
        <Skeleton height={160} />
      )}
    </Screen>
  );
}

function Form({ initial, creating, id }: { initial: Draft; creating: boolean; id?: string }) {
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const fields = { ...fieldErrors(failure), ...local };
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setD((s) => ({ ...s, [key]: value }));
  const start = parseTime(d.start);
  const end = parseTime(d.end);
  const crosses = Boolean(start && end && end < start);

  async function save() {
    const errors: Record<string, string> = {};
    if (!d.name.trim()) errors.name = t("attCorrectionReasonRequired");
    if (!start) errors.start_time = t("attCorrectionTimeInvalid");
    if (!end) errors.end_time = t("attCorrectionTimeInvalid");
    if (!/^\d{1,3}$/.test(d.breakMinutes.trim())) errors.break_minutes = t("attGeofenceNumber");
    setLocal(errors);
    setFailure(null);
    if (Object.keys(errors).length > 0 || !start || !end) return;
    setBusy(true);
    const body = {
      name: d.name.trim(),
      start_time: start,
      end_time: end,
      crosses_midnight: crosses,
      break_minutes: Number(d.breakMinutes),
      weekdays: d.days.length > 0 ? d.days : null,
      ...(creating ? {} : { is_active: d.active }),
    };
    const result = await call(
      creating
        ? attendanceShiftsCreate({ body })
        : attendanceShiftsUpdate({ path: { shift_id: id ?? "" }, body }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    flash(t("attShiftSaved"));
    router.back();
  }

  async function remove() {
    setBusy(true);
    setDeleteError("");
    const result = await call(attendanceShiftsDelete({ path: { shift_id: id ?? "" } }));
    setBusy(false);
    if (!result.ok) {
      setDeleteError(errorText(result));
      return;
    }
    setConfirm(false);
    flash(t("attShiftDeleted"));
    router.back();
  }

  return (
    <>
      <TextField
        label={t("attShiftName")}
        value={d.name}
        onChangeText={(v) => set("name", v)}
        error={fields.name}
        testID="att-shift-name"
      />
      <TimeField
        label={t("attShiftStart")}
        value={d.start}
        onChange={(v) => set("start", v)}
        error={fields.start_time}
        testID="att-shift-start"
      />
      <TimeField
        label={t("attShiftEnd")}
        value={d.end}
        onChange={(v) => set("end", v)}
        error={fields.end_time}
        helper={crosses ? t("attShiftCrosses") : undefined}
        testID="att-shift-end"
      />
      <TextField
        label={t("attShiftBreak")}
        value={d.breakMinutes}
        onChangeText={(v) => set("breakMinutes", v)}
        keyboardType="number-pad"
        error={fields.break_minutes}
        testID="att-shift-break"
      />
      <View style={styles.days}>
        <Txt variant="label" tone="secondary" accessibilityRole="header">
          {t("attShiftWeekdays")}
        </Txt>
        <Txt variant="secondary" tone="muted">
          {t("attShiftWeekdaysHelp")}
        </Txt>
        {WEEKDAYS.map((day) => (
          <CheckRow
            key={day}
            label={t(`weekday.${day}`)}
            checked={d.days.includes(day)}
            onChange={(on) =>
              set(
                "days",
                on
                  ? WEEKDAYS.filter((w) => w === day || d.days.includes(w))
                  : d.days.filter((w) => w !== day),
              )
            }
            testID={`att-shift-day-${day}`}
          />
        ))}
        {fields.weekdays ? <ErrorText>{fields.weekdays}</ErrorText> : null}
      </View>
      {!creating ? (
        <SwitchRow
          label={t("attShiftActive")}
          value={d.active}
          onChange={(v) => set("active", v)}
          testID="att-shift-active"
        />
      ) : null}
      {failure && !failure.ok && Object.keys(fieldErrors(failure)).length === 0 ? (
        <ErrorText testID="att-shift-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="att-shift-save" />

      {!creating && id ? <Assignments shiftId={id} /> : null}

      {!creating ? (
        <Button
          label={t("attShiftDelete")}
          kind="danger"
          icon={Trash2}
          onPress={() => {
            setDeleteError("");
            setConfirm(true);
          }}
          testID="att-shift-delete"
        />
      ) : null}
      <ConfirmDialog
        visible={confirm}
        title={t("attShiftDeleteTitle", { name: d.name })}
        body={t("attShiftDeleteBody")}
        confirmLabel={t("delete")}
        danger
        busy={busy}
        error={deleteError}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
        testID="att-shift-confirm"
      />
    </>
  );
}

const todayLocal = (): string => {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
};

function Assignments({ shiftId }: { shiftId: string }) {
  const loaded = useLoad(
    () =>
      call(
        attendanceShiftAssignmentsList({ query: { shift: shiftId, current: true, page_size: 50 } }),
      ),
    shiftId,
  );
  const rows = (loaded.data?.results as unknown as Assignment[] | undefined) ?? null;
  const [adding, setAdding] = useState(false);
  const [person, setPerson] = useState<PersonRef | null>(null);
  const [from, setFrom] = useState(todayLocal);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [acting, setActing] = useState<Assignment | null>(null);
  const [actError, setActError] = useState("");
  const [message, setMessage] = useState("");
  const fields = { ...fieldErrors(failure), ...local };

  async function assign() {
    setFailure(null);
    if (!person || !from) {
      setLocal({ employee_ids: t("attAssignmentChoose") });
      return;
    }
    setLocal({});
    setBusy(true);
    const result = await call(
      attendanceShiftAssignmentsCreate({
        body: { employee_ids: [person.id], shift_id: shiftId, valid_from: from },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    setAdding(false);
    setPerson(null);
    setMessage(t("attAssignmentSaved"));
    loaded.reload();
  }

  async function act() {
    if (!acting) return;
    const notStarted = acting.valid_from > todayLocal();
    setBusy(true);
    setActError("");
    const result: Outcome<unknown> = notStarted
      ? await call(attendanceShiftAssignmentsDelete({ path: { assignment_id: acting.id } }))
      : await call(
          attendanceShiftAssignmentsEnd({
            path: { assignment_id: acting.id },
            body: { valid_to: todayLocal() },
          }),
        );
    setBusy(false);
    if (!result.ok) {
      setActError(errorText(result));
      return;
    }
    setActing(null);
    setMessage(notStarted ? t("attAssignmentRemoved") : t("attAssignmentEnded"));
    loaded.reload();
  }

  return (
    <SectionCard title={t("attAssignments")} padded={false} testID="att-assignments">
      {!rows ? (
        loaded.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
          </View>
        ) : (
          <SkeletonRows count={2} />
        )
      ) : rows.length === 0 ? (
        <View style={styles.pad}>
          <Txt variant="body" tone="secondary" testID="att-assignments-empty">
            {t("attAssignmentsNone")}
          </Txt>
        </View>
      ) : (
        <ListGroup>
          {rows.map((a) => (
            <ListRow
              key={a.id}
              title={a.employee.full_name}
              subtitle={
                a.valid_to
                  ? t("attAssignmentRangeTo", {
                      from: longDate(a.valid_from),
                      to: longDate(a.valid_to),
                    })
                  : t("attAssignmentRange", { from: longDate(a.valid_from) })
              }
              onPress={a.valid_to ? undefined : () => setActing(a)}
              testID={`att-assignment-${a.id}`}
            />
          ))}
        </ListGroup>
      )}
      <View style={styles.pad}>
        {adding ? (
          <>
            <PersonPicker
              label={t("attAssignmentEmployee")}
              value={person}
              onChange={setPerson}
              error={fields.employee_ids ?? fields.employee_id}
              testID="att-assign-person"
            />
            <DateField
              label={t("attAssignmentFrom")}
              value={from}
              onChange={setFrom}
              error={fields.valid_from}
              testID="att-assign-from"
            />
            {failure && !failure.ok && Object.keys(fieldErrors(failure)).length === 0 ? (
              <ErrorText testID="att-assign-error">{errorText(failure)}</ErrorText>
            ) : null}
            <Button
              label={t("attAssignmentAdd")}
              busy={busy}
              onPress={() => void assign()}
              testID="att-assign-save"
            />
            <Button label={t("cancel")} kind="text" onPress={() => setAdding(false)} />
          </>
        ) : (
          <Button
            label={t("attAssignmentAdd")}
            kind="tonal"
            icon={UserPlus}
            onPress={() => setAdding(true)}
            testID="att-assign-open"
          />
        )}
      </View>
      <Snackbar message={message} onDismiss={() => setMessage("")} />
      <ConfirmDialog
        visible={acting !== null}
        title={acting?.employee.full_name ?? ""}
        confirmLabel={
          acting && acting.valid_from > todayLocal()
            ? t("attAssignmentRemove")
            : t("attAssignmentEnd")
        }
        danger
        busy={busy}
        error={actError}
        onConfirm={() => void act()}
        onCancel={() => setActing(null)}
        testID="att-assignment-confirm"
      />
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  days: { gap: space.xs },
});
