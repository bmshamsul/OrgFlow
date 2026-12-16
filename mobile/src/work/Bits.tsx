/** Small pieces shared by the Phase 4 screens: status pills, a feed of pages, the answer inputs
 * and the editor of field definitions. */
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react-native";
import { StyleSheet, View } from "react-native";

import type { Outcome } from "../admin/api";
import { useFeed } from "../admin/paging";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import { useReferenceData } from "../referenceData";
import { Button, CheckRow, Picker, PickerField, StatusPill, TextField, Txt, useTheme } from "../ui";
import { useEffect, useState } from "react";
import { DynamicField } from "../hr/DynamicField";
import type { Draft } from "../hr/model";
import {
  activeFields,
  asHrField,
  blankField,
  isChoice,
  type Drafts,
  type FieldDef,
  type Page,
} from "./model";

type Tone = "success" | "neutral" | "warning" | "danger" | "info";
const TONE: Record<string, Tone> = {
  draft: "neutral",
  submitted: "warning",
  sent: "success",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
  fulfilled: "success",
  todo: "neutral",
  in_progress: "warning",
  blocked: "danger",
  done: "success",
  planned: "neutral",
  active: "success",
  on_hold: "warning",
  completed: "success",
};

export const statusLabel = (status: string): string => t(`workStatus.${status}` as MessageKey);

export function WorkStatus({ status }: { status: string }) {
  return <StatusPill label={statusLabel(status)} tone={TONE[status] ?? "neutral"} />;
}

/** The inputs of a requisition type or a form: one input per active field. */
export function AnswerFields({
  fields,
  draft,
  onChange,
  errors = {},
  filePurpose,
  onBusy,
}: {
  fields: FieldDef[];
  draft: Drafts;
  onChange: (key: string, value: Draft) => void;
  errors?: Record<string, string>;
  filePurpose?: string;
  onBusy?: (busy: boolean) => void;
}) {
  const reference = useReferenceData();
  return (
    <>
      {activeFields(fields).map((def) => (
        <DynamicField
          key={def.key}
          field={asHrField(def)}
          value={draft[def.key] ?? null}
          onChange={(value) => onChange(def.key, value)}
          error={errors[`values.${def.key}`]}
          reference={reference}
          filePurpose={filePurpose}
          onBusy={onBusy}
        />
      ))}
    </>
  );
}

/** Edits the fields of a requisition type or a form. A field with answers (``locked``) keeps its
 * type and is retired rather than removed; its saved choices are retired rather than removed. */
export function FieldDefsEditor({
  fields,
  onChange,
  types,
  locked,
  saved,
  errors = {},
}: {
  fields: FieldDef[];
  onChange: (fields: FieldDef[]) => void;
  types: string[];
  locked: ReadonlySet<string>;
  saved: Record<string, ReadonlySet<string>>;
  errors?: Record<string, string>;
}) {
  const theme = useTheme();
  const [typing, setTyping] = useState<number | null>(null);
  const change = (index: number, patch: Partial<FieldDef>) =>
    onChange(fields.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  const move = (index: number, by: number) => {
    const target = index + by;
    if (target < 0 || target >= fields.length) return;
    const next = [...fields];
    const [item] = next.splice(index, 1);
    if (item) next.splice(target, 0, item);
    onChange(next);
  };
  return (
    <View style={styles.stack} testID="field-defs">
      {fields.length === 0 ? (
        <Txt variant="secondary" tone="muted">
          {t("fieldsNone")}
        </Txt>
      ) : null}
      {fields.map((field, index) => {
        const isLocked = field.key !== "" && locked.has(field.key);
        const keptOptions = saved[field.key] ?? new Set<string>();
        const id = `field-def-${index}`;
        return (
          <View
            key={field.key || `new-${index}`}
            style={[styles.box, { borderColor: theme.border }]}
            testID={id}
          >
            <TextField
              label={t("fieldLabel")}
              value={field.label}
              maxLength={100}
              onChangeText={(label) => change(index, { label })}
              error={errors[`fields[${index}]`]}
              testID={`${id}-label`}
            />
            <PickerField
              label={t("fieldType")}
              value={t(`fieldType.${field.type}` as MessageKey)}
              disabled={isLocked}
              onPress={() => setTyping(index)}
              testID={`${id}-type`}
            />
            <Picker
              visible={typing === index}
              title={t("fieldType")}
              options={types.map((key) => ({ key, label: t(`fieldType.${key}` as MessageKey) }))}
              selected={field.type}
              onClose={() => setTyping(null)}
              onSelect={(key) => {
                setTyping(null);
                if (key) change(index, { type: key, options: isChoice(key) ? field.options : [] });
              }}
            />
            <TextField
              label={t("fieldHelp")}
              value={field.help}
              maxLength={300}
              onChangeText={(help) => change(index, { help })}
              testID={`${id}-help`}
            />
            <CheckRow
              label={t("fieldRequired")}
              checked={field.required}
              onChange={(required) => change(index, { required })}
              testID={`${id}-required`}
            />
            {isLocked ? (
              <CheckRow
                label={t("fieldRetired")}
                checked={field.retired}
                onChange={(retired) => change(index, { retired })}
                testID={`${id}-retired`}
              />
            ) : null}
            {isChoice(field.type) ? (
              <View style={styles.stack}>
                <Txt variant="label" tone="secondary">
                  {t("fieldChoices")}
                </Txt>
                {field.options.map((option, at) => {
                  const kept = keptOptions.has(option.value);
                  return (
                    <View key={option.value || `o-${at}`} style={styles.stack}>
                      <TextField
                        label={t("fieldChoiceLabel", { n: at + 1 })}
                        value={option.label}
                        maxLength={100}
                        onChangeText={(label) =>
                          change(index, {
                            options: field.options.map((o, i) => (i === at ? { ...o, label } : o)),
                          })
                        }
                        testID={`${id}-option-${at}`}
                      />
                      {kept ? (
                        <CheckRow
                          label={t("fieldChoiceRetired")}
                          checked={Boolean(option.retired)}
                          onChange={(retired) =>
                            change(index, {
                              options: field.options.map((o, i) =>
                                i === at ? { ...o, retired } : o,
                              ),
                            })
                          }
                          testID={`${id}-option-${at}-retired`}
                        />
                      ) : (
                        <Button
                          label={t("fieldChoiceRemove")}
                          kind="text"
                          icon={Trash2}
                          fullWidth={false}
                          onPress={() =>
                            change(index, { options: field.options.filter((_, i) => i !== at) })
                          }
                          testID={`${id}-option-${at}-remove`}
                        />
                      )}
                    </View>
                  );
                })}
                <Button
                  label={t("fieldChoiceAdd")}
                  kind="outlined"
                  icon={Plus}
                  onPress={() =>
                    change(index, {
                      options: [...field.options, { value: "", label: "", retired: false }],
                    })
                  }
                  testID={`${id}-option-add`}
                />
              </View>
            ) : null}
            <View style={styles.row}>
              <Button
                label={t("moveUp")}
                kind="text"
                icon={ArrowUp}
                disabled={index === 0}
                fullWidth={false}
                onPress={() => move(index, -1)}
                testID={`${id}-up`}
              />
              <Button
                label={t("moveDown")}
                kind="text"
                icon={ArrowDown}
                disabled={index === fields.length - 1}
                fullWidth={false}
                onPress={() => move(index, 1)}
                testID={`${id}-down`}
              />
              {!isLocked ? (
                <Button
                  label={t("fieldRemove")}
                  kind="danger"
                  icon={Trash2}
                  fullWidth={false}
                  onPress={() => onChange(fields.filter((_, i) => i !== index))}
                  testID={`${id}-remove`}
                />
              ) : null}
            </View>
          </View>
        );
      })}
      <Button
        label={t("fieldAdd")}
        kind="outlined"
        icon={Plus}
        onPress={() => onChange([...fields, blankField()])}
        testID="field-add"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
  box: {
    gap: space.md,
    borderWidth: 1,
    borderRadius: 8,
    padding: space.md,
  },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});

/** One page of a list as a feed ("Load more"). */
export function usePageFeed<T>(
  load: (page: number) => Promise<Outcome<Page<T>>>,
  key: string,
  size: number,
  enabled = true,
) {
  return useFeed<T, number>(
    async (cursor) => {
      const number = cursor ?? 1;
      const result = await load(number);
      if (!result.ok) return result;
      const next = number * size < result.data.count ? number + 1 : null;
      return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
    },
    key,
    enabled,
  );
}

/** The text typed in a person picker, settled for a moment before it is sent to the server. */
export function useSettled(typed: string, ms = 250): string {
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(typed.trim()), ms);
    return () => clearTimeout(timer);
  }, [typed, ms]);
  return settled;
}
