/** Form building blocks for the administration screens: picker field, phone and date fields, step
 * indicator, confirm dialog, switch row and the one-time password. Material 3, light and dark. */
import { dayAsDate, useOrgTodayOrLocal } from "../orgDate";
import type { LucideIcon } from "lucide-react-native";
import { Check, ChevronDown, ChevronLeft, ChevronRight, KeyRound } from "lucide-react-native";
import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";
import { Modal, Pressable, Share, StyleSheet, Switch, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callingCountries, splitPhone, toE164 } from "../admin/phone";
import { longDay } from "../format";
import type { ReferenceData } from "@orgflow/api-client";
import { t } from "../strings";
import { fonts, radius, space, touch, useTheme } from "../theme";
import { Button, FieldLabel, useMarkDirty } from "./controls";
import { Picker, type PickerOption } from "./Picker";
import { Txt } from "./text";

/** A field that looks like a text box and opens a picker (or any sheet) when pressed. */
export function PickerField({
  label,
  value,
  placeholder,
  onPress,
  error,
  helper,
  disabled = false,
  required = false,
  testID,
}: {
  label: string;
  value?: string | null;
  placeholder?: string;
  onPress: () => void;
  error?: string;
  helper?: string;
  disabled?: boolean;
  required?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  const shown = value || placeholder || t("choose");
  return (
    <View style={styles.field}>
      <FieldLabel label={label} required={required} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value || placeholder || t("choose")}`}
        accessibilityHint={required ? t("requiredWord") : undefined}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        android_ripple={{ color: theme.ripple }}
        testID={testID}
        style={[
          styles.box,
          {
            borderColor: error ? theme.danger : theme.borderStrong,
            backgroundColor: theme.surface,
          },
          disabled && { backgroundColor: theme.surfaceMuted },
        ]}
      >
        <Txt
          variant="body"
          tone={value ? "text" : "muted"}
          style={styles.boxText}
          numberOfLines={2}
        >
          {shown}
        </Txt>
        <ChevronDown size={20} strokeWidth={1.75} color={theme.textMuted} />
      </Pressable>
      {error ? (
        <Txt variant="secondary" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Txt>
      ) : helper ? (
        <Txt variant="secondary" tone="muted">
          {helper}
        </Txt>
      ) : null}
    </View>
  );
}

/**
 * Step indicator: numbered circles with the name of the current step. ``valid`` says which steps
 * are complete (a check shows only for a reached, valid step). With ``onSelect`` the circles are
 * buttons; the form decides which jumps are allowed (up to the first invalid step).
 */
export function Stepper({
  step,
  labels,
  valid,
  reached,
  onSelect,
}: {
  step: number;
  labels: string[];
  valid?: boolean[];
  reached?: number;
  onSelect?: (step: number) => void;
}) {
  const theme = useTheme();
  return (
    <View
      style={styles.stepper}
      accessible={onSelect ? undefined : true}
      accessibilityLabel={onSelect ? undefined : t("stepOf", { step, total: labels.length })}
      testID="stepper"
    >
      <View style={styles.stepRow}>
        {labels.map((label, index) => {
          const number = index + 1;
          const current = number === step;
          const done =
            !current &&
            number <= (reached ?? step) &&
            (valid ? valid[index] === true : number < step);
          const dot = (
            <View
              style={[
                styles.stepDot,
                {
                  backgroundColor: done || current ? theme.primary : theme.surface,
                  borderColor: done || current ? theme.primary : theme.borderStrong,
                },
              ]}
            >
              {done ? (
                <Check size={14} strokeWidth={2.5} color={theme.onPrimary} />
              ) : (
                <Txt
                  variant="caption"
                  style={{ color: current ? theme.onPrimary : theme.textSecondary }}
                >
                  {String(number)}
                </Txt>
              )}
            </View>
          );
          return (
            <View key={label} style={styles.stepItem}>
              {onSelect ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${t("stepGoTo", { step: number, name: label })}${done ? `, ${t("stepComplete")}` : ""}`}
                  accessibilityState={{ selected: current }}
                  hitSlop={10}
                  onPress={() => onSelect(number)}
                  testID={`step-dot-${number}`}
                >
                  {dot}
                </Pressable>
              ) : (
                dot
              )}
              {index < labels.length - 1 ? (
                <View
                  style={[
                    styles.stepLine,
                    { backgroundColor: done ? theme.primary : theme.border },
                  ]}
                />
              ) : null}
            </View>
          );
        })}
      </View>
      <Txt variant="label" tone="secondary" testID="step-label">
        {t("stepOf", { step, total: labels.length })}: {labels[step - 1]}
      </Txt>
    </View>
  );
}

/** A centred dialog for confirmations. ``children`` sits between the text and the buttons. */
export function ConfirmDialog({
  visible,
  title,
  body,
  confirmLabel,
  danger = false,
  busy = false,
  error,
  confirmDisabled = false,
  cancelLabel,
  onConfirm,
  onCancel,
  children,
  testID = "confirm",
}: {
  visible: boolean;
  title: string;
  body?: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  error?: string;
  confirmDisabled?: boolean;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onCancel}
    >
      <View style={styles.dialogRoot} testID={visible ? testID : undefined}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("close")}
          style={styles.backdrop}
          onPress={onCancel}
        />
        <View
          style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]}
          accessibilityViewIsModal
        >
          <Txt variant="sectionTitle" accessibilityRole="header">
            {title}
          </Txt>
          {body ? (
            <Txt variant="body" tone="secondary">
              {body}
            </Txt>
          ) : null}
          {children}
          {error ? (
            <Txt
              variant="secondary"
              tone="danger"
              accessibilityLiveRegion="polite"
              testID={`${testID}-error`}
            >
              {error}
            </Txt>
          ) : null}
          <View style={styles.dialogActions}>
            <Button
              label={cancelLabel ?? t("cancel")}
              kind="text"
              fullWidth={false}
              onPress={onCancel}
              testID={`${testID}-cancel`}
            />
            <Button
              label={confirmLabel}
              kind={danger ? "danger" : "filled"}
              fullWidth={false}
              busy={busy}
              disabled={confirmDisabled}
              onPress={onConfirm}
              testID={`${testID}-confirm`}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** A labelled on/off switch row. */
export function SwitchRow({
  label,
  help,
  value,
  onChange,
  testID,
}: {
  label: string;
  help?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  testID?: string;
}) {
  const theme = useTheme();
  const markDirty = useMarkDirty();
  return (
    <View style={styles.switchRow}>
      <View style={styles.boxText}>
        <Txt variant="cardTitle">{label}</Txt>
        {help ? (
          <Txt variant="secondary" tone="secondary">
            {help}
          </Txt>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={(next) => {
          markDirty();
          onChange(next);
        }}
        accessibilityLabel={label}
        testID={testID}
        trackColor={{ false: theme.borderStrong, true: theme.primary }}
        thumbColor={theme.surface}
      />
    </View>
  );
}

/** The password of a new or reset account, shown once. Copying uses the system share sheet (it has
 * a Copy action), so no clipboard package is needed. */
export function OneTimePassword({
  title,
  password,
  email,
  onClose,
}: {
  title: string;
  password: string;
  /** Where a setup link went when the server mailed one instead of showing a password. */
  email?: string;
  onClose?: () => void;
}) {
  const theme = useTheme();
  if (password === "") {
    return (
      <View
        style={[styles.secret, { backgroundColor: theme.primarySubtle, borderColor: theme.border }]}
        accessibilityLabel={t("setupLinkTitle")}
        testID="setup-link-sent"
      >
        <View style={styles.secretHead}>
          <KeyRound size={20} strokeWidth={1.75} color={theme.primary} />
          <Txt variant="cardTitle" style={styles.boxText}>
            {t("setupLinkTitle")}
          </Txt>
        </View>
        <Txt variant="body">{t("setupLinkSent", { email: email ?? "" })}</Txt>
        <Txt variant="secondary" tone="secondary">
          {t("setupLinkHelp")}
        </Txt>
        {onClose ? (
          <Button
            label={t("done")}
            kind="text"
            fullWidth={false}
            onPress={onClose}
            testID="one-time-password-close"
          />
        ) : null}
      </View>
    );
  }
  return (
    <View
      style={[styles.secret, { backgroundColor: theme.primarySubtle, borderColor: theme.border }]}
      accessibilityLabel={title}
      testID="one-time-password"
    >
      <View style={styles.secretHead}>
        <KeyRound size={20} strokeWidth={1.75} color={theme.primary} />
        <Txt variant="cardTitle" style={styles.boxText}>
          {title}
        </Txt>
      </View>
      <Txt
        variant="sectionTitle"
        selectable
        style={styles.secretText}
        testID="one-time-password-value"
      >
        {password}
      </Txt>
      <Txt variant="secondary" tone="secondary">
        {t("oneTimePasswordHelp")}
      </Txt>
      <View style={styles.dialogActions}>
        <Button
          label={t("copyOrShare")}
          kind="tonal"
          fullWidth={false}
          onPress={() => void Share.share({ message: password }).catch(() => undefined)}
          testID="one-time-password-copy"
        />
        {onClose ? (
          <Button
            label={t("done")}
            kind="text"
            fullWidth={false}
            onPress={onClose}
            testID="one-time-password-close"
          />
        ) : null}
      </View>
    </View>
  );
}

// --- phone ---------------------------------------------------------------------------------------

/** Phone number with a country code: a searchable country-code list next to the number. The value is
 * the E.164 string the server stores ("+8801712345678"), or "" when no number is entered. */
export function PhoneField({
  label,
  value,
  onChange,
  reference,
  defaultCountry,
  error,
  helper,
  required = false,
  testID,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  reference: ReferenceData | null;
  /** ISO country that supplies the code until the user picks one. */
  defaultCountry?: string;
  error?: string;
  helper?: string;
  required?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  const countries = useMemo(() => callingCountries(reference), [reference]);
  const has = (code?: string) => Boolean(code && countries.some((c) => c.code === code));
  const fallback = has(defaultCountry) ? (defaultCountry as string) : "";
  const calling = (code: string) => countries.find((c) => c.code === code)?.calling ?? "";
  const options = useMemo<PickerOption[]>(
    () => countries.map((c) => ({ key: c.code, label: c.name, detail: c.calling })),
    [countries],
  );

  // What the user typed. ``emitted`` is the value it produced: when the parent's value differs
  // (a reset, another record) the field starts again from the parent's value.
  const [edit, setEdit] = useState<{
    text: string;
    country: string | null;
    emitted: string;
  } | null>(null);
  const [open, setOpen] = useState(false);
  const parsed = splitPhone(value, countries, fallback);
  const followed =
    edit && edit.country === null && fallback && !edit.text.trim().startsWith("+")
      ? toE164(calling(fallback), edit.text)
      : null;
  const mine = edit !== null && (edit.emitted === value || followed === value);
  const current = mine
    ? edit
    : { text: parsed?.national ?? value, country: parsed?.country ?? null, emitted: value };
  const country = current.country ?? fallback;

  function emit(text: string, picked: string | null) {
    const code = picked ?? fallback;
    const all = text.replace(/\D/g, "");
    const international = text.trim().startsWith("+");
    const next =
      international || !code
        ? all
          ? `${international ? "+" : ""}${all}`
          : ""
        : toE164(calling(code), text);
    setEdit({ text, country: picked, emitted: next });
    onChange(next);
  }

  // The default country can change while the user types (the branch is chosen later).
  const follow = useEffectEvent(() => {
    if (followed !== null && followed !== value) onChange(followed);
  });
  useEffect(() => {
    follow();
  }, [followed]);

  return (
    <View style={styles.field}>
      <FieldLabel label={label} required={required} />
      <View style={styles.phoneRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("countryCodeFor", { name: label })}
          onPress={() => setOpen(true)}
          android_ripple={{ color: theme.ripple }}
          style={[
            styles.code,
            {
              borderColor: error ? theme.danger : theme.borderStrong,
              backgroundColor: theme.surface,
            },
          ]}
          testID={testID ? `${testID}-code` : undefined}
        >
          <Txt variant="body" tone={country ? "text" : "muted"}>
            {country ? calling(country) : t("codePlaceholder")}
          </Txt>
          <ChevronDown size={16} strokeWidth={1.75} color={theme.textMuted} />
        </Pressable>
        <View
          style={[
            styles.number,
            {
              borderColor: error ? theme.danger : theme.borderStrong,
              backgroundColor: theme.surface,
            },
          ]}
        >
          <TextInput
            accessibilityLabel={label}
            keyboardType="phone-pad"
            autoComplete="tel-national"
            value={current.text}
            placeholderTextColor={theme.textMuted}
            selectionColor={theme.primary}
            cursorColor={theme.primary}
            onChangeText={(text) => {
              const full = text.trim().startsWith("+")
                ? splitPhone(text, countries, fallback)
                : null;
              if (full) emit(full.national, full.country);
              else emit(text, current.country);
            }}
            style={[styles.numberInput, { color: theme.text }]}
            testID={testID}
          />
        </View>
      </View>
      {error ? (
        <Txt variant="secondary" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Txt>
      ) : helper ? (
        <Txt variant="secondary" tone="muted">
          {helper}
        </Txt>
      ) : null}
      <Picker
        visible={open}
        title={t("countryCode")}
        options={options}
        selected={country || null}
        searchable
        searchPlaceholder={t("searchCountries")}
        onClose={() => setOpen(false)}
        onSelect={(code) => {
          setOpen(false);
          if (code) emit(current.text, code);
        }}
        testID={testID ? `${testID}-picker` : "phone-picker"}
      />
    </View>
  );
}

// --- date ----------------------------------------------------------------------------------------

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

/** A date field (ISO yyyy-mm-dd) with a month grid in a bottom sheet. */
export function DateField({
  label,
  value,
  onChange,
  error,
  helper,
  testID = "date",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  helper?: string;
  testID?: string;
}) {
  const [open, setOpen] = useState(false);
  const markDirty = useMarkDirty();
  return (
    <>
      <PickerField
        label={label}
        value={value ? longDay(value) : ""}
        placeholder={t("chooseDate")}
        onPress={() => setOpen(true)}
        error={error}
        helper={helper}
        testID={testID}
      />
      <Modal
        visible={open}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setOpen(false)}
      >
        {open ? (
          <Calendar
            title={label}
            value={value}
            testID={testID}
            onClose={() => setOpen(false)}
            onPick={(next) => {
              setOpen(false);
              if (next !== value) markDirty();
              onChange(next);
            }}
          />
        ) : null}
      </Modal>
    </>
  );
}

function Calendar({
  title,
  value,
  onPick,
  onClose,
  testID,
}: {
  title: string;
  value: string;
  onPick: (value: string) => void;
  onClose: () => void;
  testID: string;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const today = dayAsDate(useOrgTodayOrLocal());
  const start = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? { y: Number(value.slice(0, 4)), m: Number(value.slice(5, 7)) - 1 }
    : { y: today.getFullYear(), m: today.getMonth() };
  const [view, setView] = useState(start);
  const move = (months: number) => {
    const index = view.y * 12 + view.m + months;
    setView({ y: Math.floor(index / 12), m: ((index % 12) + 12) % 12 });
  };
  const first = (new Date(view.y, view.m, 1).getDay() + 6) % 7; // Monday first
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array<null>(first).fill(null),
    ...Array.from({ length: days }, (_, i) => i + 1),
  ];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  const todayIso = iso(today.getFullYear(), today.getMonth(), today.getDate());

  const nav = (label: string, onPress: () => void, id: string, Icon: typeof ChevronLeft) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.nav}
      android_ripple={{ color: theme.ripple, borderless: true }}
      testID={`${testID}-${id}`}
    >
      <Icon size={22} strokeWidth={1.75} color={theme.textSecondary} />
    </Pressable>
  );

  return (
    <View style={styles.dialogRoot} testID={`${testID}-sheet`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("close")}
        style={styles.backdrop}
        onPress={onClose}
      />
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: theme.surface,
            borderColor: theme.border,
            paddingBottom: insets.bottom + space.md,
          },
        ]}
      >
        <Txt variant="sectionTitle" accessibilityRole="header" style={styles.sheetTitle}>
          {title}
        </Txt>
        <View style={styles.monthRow}>
          {nav(t("previousYear"), () => move(-12), "prev-year", ChevronLeft)}
          <Txt variant="cardTitle" style={styles.monthName} testID={`${testID}-year`}>
            {String(view.y)}
          </Txt>
          {nav(t("nextYear"), () => move(12), "next-year", ChevronRight)}
        </View>
        <View style={styles.monthRow}>
          {nav(t("previousMonth"), () => move(-1), "prev-month", ChevronLeft)}
          <Txt variant="cardTitle" style={styles.monthName} testID={`${testID}-month`}>
            {MONTH_NAMES[view.m] ?? ""}
          </Txt>
          {nav(t("nextMonth"), () => move(1), "next-month", ChevronRight)}
        </View>
        <View style={styles.week}>
          {WEEKDAYS.map((d, i) => (
            <Txt key={i} variant="caption" tone="muted" style={styles.cell}>
              {d}
            </Txt>
          ))}
        </View>
        {weeks.map((week, row) => (
          <View key={row} style={styles.week}>
            {week.map((day, col) => {
              if (day === null) return <View key={col} style={styles.cell} />;
              const dayIso = iso(view.y, view.m, day);
              const selected = dayIso === value;
              return (
                <Pressable
                  key={col}
                  accessibilityRole="button"
                  accessibilityLabel={longDay(dayIso) ?? dayIso}
                  accessibilityState={{ selected }}
                  onPress={() => onPick(dayIso)}
                  testID={`${testID}-day-${day}`}
                  style={[
                    styles.cell,
                    styles.day,
                    selected && { backgroundColor: theme.primary },
                    !selected &&
                      dayIso === todayIso && { borderColor: theme.primary, borderWidth: 1 },
                  ]}
                >
                  <Txt variant="body" style={selected ? { color: theme.onPrimary } : undefined}>
                    {String(day)}
                  </Txt>
                </Pressable>
              );
            })}
          </View>
        ))}
        <View style={styles.dialogActions}>
          {value ? (
            <Button
              label={t("clearDate")}
              kind="text"
              fullWidth={false}
              onPress={() => onPick("")}
              testID={`${testID}-clear`}
            />
          ) : null}
          <Button
            label={t("today")}
            kind="tonal"
            fullWidth={false}
            onPress={() => onPick(todayIso)}
            testID={`${testID}-today`}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  box: {
    minHeight: 52,
    borderWidth: 1,
    borderRadius: radius.control,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: 14,
    paddingVertical: space.sm,
    overflow: "hidden",
  },
  boxText: { flex: 1 },
  stepper: { gap: space.sm },
  fab: {
    position: "absolute",
    right: space.lg,
    bottom: space.lg,
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.xl,
    borderRadius: radius.dialog,
    elevation: 6,
    overflow: "hidden",
  },
  stepActions: { flexDirection: "row", gap: space.md, marginTop: space.sm },
  stepRow: { flexDirection: "row", alignItems: "center" },
  stepItem: { flexDirection: "row", alignItems: "center", flexShrink: 1 },
  stepDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  stepLine: { width: 40, height: 2, marginHorizontal: space.xs },
  dialogRoot: { flex: 1, justifyContent: "center", padding: space.xl },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(10,17,32,0.45)" },
  dialog: {
    borderRadius: radius.dialog,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.xl,
    gap: space.md,
  },
  dialogActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: space.sm,
    marginTop: space.xs,
  },
  switchRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: touch },
  secret: {
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg,
    gap: space.sm,
  },
  secretHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  secretText: { fontFamily: fonts.bold, letterSpacing: 0.5 },
  phoneRow: { flexDirection: "row", gap: space.sm },
  code: {
    minHeight: 52,
    minWidth: 96,
    borderWidth: 1,
    borderRadius: radius.control,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
    paddingHorizontal: space.md,
    overflow: "hidden",
  },
  number: {
    flex: 1,
    minHeight: 52,
    borderWidth: 1,
    borderRadius: radius.control,
    justifyContent: "center",
  },
  numberInput: {
    fontFamily: fonts.regular,
    fontSize: 16,
    paddingHorizontal: 14,
    paddingVertical: space.md,
  },
  sheet: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: radius.dialog,
    borderTopRightRadius: radius.dialog,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    padding: space.lg,
    gap: space.xs,
  },
  sheetTitle: { paddingBottom: space.xs },
  monthRow: { flexDirection: "row", alignItems: "center" },
  monthName: { flex: 1, textAlign: "center" },
  nav: { width: touch, height: 40, alignItems: "center", justifyContent: "center" },
  week: { flexDirection: "row" },
  cell: { flex: 1, textAlign: "center", height: 40 },
  day: { alignItems: "center", justifyContent: "center", borderRadius: 20 },
});

/** Back, Continue and Finish for step flows (Cancel on the first step). */
export function StepActions({
  step,
  total,
  onBack,
  onNext,
  onCancel,
  finishLabel,
  busy = false,
}: {
  step: number;
  total: number;
  onBack: () => void;
  onNext: () => void;
  onCancel: () => void;
  finishLabel: string;
  busy?: boolean;
}) {
  const last = step >= total;
  return (
    <View style={styles.stepActions}>
      <View style={styles.boxText}>
        <Button
          label={step > 1 ? t("back") : t("cancel")}
          kind="outlined"
          onPress={step > 1 ? onBack : onCancel}
          disabled={busy}
          testID={step > 1 ? "step-back" : "step-cancel"}
        />
      </View>
      <View style={styles.boxText}>
        <Button
          label={last ? finishLabel : t("continue")}
          onPress={onNext}
          busy={busy}
          testID={last ? "step-finish" : "step-next"}
        />
      </View>
    </View>
  );
}

/** Floating action button (extended: icon and label) at the bottom-right of a screen. */
export function Fab({
  label,
  icon: Icon,
  onPress,
  testID,
}: {
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      testID={testID}
      android_ripple={{ color: "rgba(255,255,255,0.2)" }}
      style={[styles.fab, { backgroundColor: theme.primary }]}
    >
      <Icon size={22} strokeWidth={2} color={theme.onPrimary} />
      <Txt variant="label" style={{ color: theme.onPrimary }}>
        {label}
      </Txt>
    </Pressable>
  );
}
