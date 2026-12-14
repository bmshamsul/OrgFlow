/** Leave types (leave.type.manage): list, create, edit and delete a type that was never used. */
import {
  leaveTypesCreate,
  leaveTypesDelete,
  leaveTypesGet,
  leaveTypesList,
  leaveTypesUpdate,
  type LeaveType,
} from "@orgflow/api-client";
import { CalendarDays, Plus, Trash2 } from "lucide-react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { flash, takeFlash } from "../admin/flash";
import { t } from "../strings";
import { space, touch, useTheme } from "../theme";
import {
  Button,
  ConfirmDialog,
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
import { LEAVE_COLORS, colorOf, num } from "./common";

export function LeaveTypeList() {
  const loaded = useLoad(
    () => call(leaveTypesList({ query: { include_inactive: true } })),
    "types",
  );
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
  return (
    <Screen
      testID="leave-types"
      overlay={
        <>
          <Fab
            label={t("leaveTypeNew")}
            icon={Plus}
            onPress={() => router.push("/leave/type/new")}
            testID="add-leave-type"
          />
          <Snackbar message={message} onDismiss={() => setMessage("")} />
        </>
      }
    >
      <SectionCard padded={false}>
        {!loaded.data ? (
          loaded.failed ? (
            <View style={styles.pad}>
              <ErrorText>{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={reload} />
            </View>
          ) : (
            <SkeletonRows count={3} />
          )
        ) : loaded.data.length === 0 ? (
          <EmptyState icon={CalendarDays} title={t("leaveTypesEmpty")} testID="leave-types-empty" />
        ) : (
          <ListGroup>
            {loaded.data.map((x) => (
              <ListRow
                key={x.id}
                title={x.name}
                subtitle={t("leaveTypeSummary", {
                  days: num(x.annual_days),
                  paid: x.paid ? t("leavePaid") : t("leaveUnpaid"),
                })}
                trailing={
                  x.is_active ? undefined : (
                    <StatusPill label={t("leaveTypeInactive")} tone="neutral" />
                  )
                }
                onPress={() => router.push({ pathname: "/leave/type/[id]", params: { id: x.id } })}
                testID={`leave-type-${x.code}`}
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
  code: string;
  annual_days: string;
  carry_forward_max: string;
  paid: boolean;
  allows_half_day: boolean;
  allow_negative: boolean;
  requires_attachment: boolean;
  is_active: boolean;
  color: number;
};

const EMPTY: Draft = {
  name: "",
  code: "",
  annual_days: "0",
  carry_forward_max: "0",
  paid: true,
  allows_half_day: false,
  allow_negative: false,
  requires_attachment: false,
  is_active: true,
  color: 0,
};

const draftOf = (x: LeaveType): Draft => ({
  name: x.name,
  code: x.code,
  annual_days: num(x.annual_days),
  carry_forward_max: num(x.carry_forward_max),
  paid: x.paid,
  allows_half_day: x.allows_half_day,
  allow_negative: x.allow_negative,
  requires_attachment: x.requires_attachment,
  is_active: x.is_active,
  color: x.color,
});

/** New type (no ``id``) or edit (``id`` route parameter). */
export function LeaveTypeForm({ creating }: { creating: boolean }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad(() => call(leaveTypesGet({ path: { type_id: id } })), id ?? "", !creating);
  return (
    <Screen testID="leave-type-form">
      {creating ? (
        <Form initial={EMPTY} creating />
      ) : loaded.data ? (
        <Form initial={draftOf(loaded.data)} creating={false} id={id} />
      ) : loaded.failed ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : (
        <Skeleton height={160} />
      )}
    </Screen>
  );
}

function Form({ initial, creating, id }: { initial: Draft; creating: boolean; id?: string }) {
  const theme = useTheme();
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const fields = fieldErrors(failure);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setD((s) => ({ ...s, [key]: value }));

  async function save() {
    setBusy(true);
    setFailure(null);
    const body = {
      name: d.name.trim(),
      code: d.code.trim(),
      annual_days: d.annual_days.trim(),
      carry_forward_max: d.carry_forward_max.trim(),
      paid: d.paid,
      allows_half_day: d.allows_half_day,
      allow_negative: d.allow_negative,
      requires_attachment: d.requires_attachment,
      is_active: d.is_active,
      color: d.color,
    };
    const result = await call(
      creating
        ? leaveTypesCreate({ body })
        : leaveTypesUpdate({ path: { type_id: id ?? "" }, body }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    flash(t("leaveTypeSaved"));
    router.back();
  }

  async function remove() {
    setBusy(true);
    setDeleteError("");
    const result = await call(leaveTypesDelete({ path: { type_id: id ?? "" } }));
    setBusy(false);
    if (!result.ok) {
      setDeleteError(errorText(result));
      return;
    }
    setConfirm(false);
    flash(t("leaveTypeDeleted"));
    router.back();
  }

  return (
    <>
      <TextField
        label={t("leaveTypeName")}
        value={d.name}
        onChangeText={(v) => set("name", v)}
        error={fields.name}
        testID="leave-type-name"
      />
      <TextField
        label={t("leaveTypeCode")}
        value={d.code}
        onChangeText={(v) => set("code", v)}
        autoCapitalize="characters"
        error={fields.code}
        testID="leave-type-code"
      />
      <TextField
        label={t("leaveTypeAnnual")}
        value={d.annual_days}
        onChangeText={(v) => set("annual_days", v)}
        keyboardType="decimal-pad"
        error={fields.annual_days}
        testID="leave-type-annual"
      />
      <TextField
        label={t("leaveTypeCarry")}
        value={d.carry_forward_max}
        onChangeText={(v) => set("carry_forward_max", v)}
        keyboardType="decimal-pad"
        error={fields.carry_forward_max}
        testID="leave-type-carry"
      />
      <SwitchRow
        label={t("leaveTypePaid")}
        value={d.paid}
        onChange={(v) => set("paid", v)}
        testID="leave-type-paid"
      />
      <SwitchRow
        label={t("leaveTypeHalf")}
        value={d.allows_half_day}
        onChange={(v) => set("allows_half_day", v)}
        testID="leave-type-half"
      />
      <SwitchRow
        label={t("leaveTypeNegative")}
        value={d.allow_negative}
        onChange={(v) => set("allow_negative", v)}
        testID="leave-type-negative"
      />
      <SwitchRow
        label={t("leaveTypeAttachment")}
        value={d.requires_attachment}
        onChange={(v) => set("requires_attachment", v)}
        testID="leave-type-attachment"
      />
      {!creating ? (
        <SwitchRow
          label={t("leaveTypeActive")}
          value={d.is_active}
          onChange={(v) => set("is_active", v)}
          testID="leave-type-active"
        />
      ) : null}
      <View
        style={styles.colors}
        accessibilityRole="radiogroup"
        accessibilityLabel={t("leaveTypeColor")}
      >
        <Txt variant="label" tone="secondary" style={styles.colorLabel}>
          {t("leaveTypeColor")}
        </Txt>
        {LEAVE_COLORS.map((_, index) => {
          const selected = d.color === index;
          return (
            <Pressable
              key={index}
              accessibilityRole="radio"
              accessibilityLabel={t("leaveColor", { number: index + 1 })}
              accessibilityState={{ selected }}
              onPress={() => set("color", index)}
              style={[
                styles.swatch,
                {
                  backgroundColor: colorOf(index),
                  borderColor: selected ? theme.text : "transparent",
                },
              ]}
              testID={`leave-type-color-${index}`}
            />
          );
        })}
      </View>
      {fields.color ? <ErrorText>{fields.color}</ErrorText> : null}
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText>{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="leave-type-save" />
      {!creating ? (
        <Button
          label={t("leaveTypeDelete")}
          kind="danger"
          icon={Trash2}
          onPress={() => {
            setDeleteError("");
            setConfirm(true);
          }}
          testID="leave-type-delete"
        />
      ) : null}
      <ConfirmDialog
        visible={confirm}
        title={t("leaveTypeDeleteTitle", { name: d.name })}
        body={t("leaveTypeDeleteBody")}
        confirmLabel={t("delete")}
        danger
        busy={busy}
        error={deleteError}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
        testID="leave-type-confirm"
      />
    </>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  colors: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.md },
  colorLabel: { width: "100%" },
  swatch: { width: touch - 8, height: touch - 8, borderRadius: (touch - 8) / 2, borderWidth: 3 },
});
