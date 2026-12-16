/** Edits the field definitions of a requisition type or a form: label, type, required, help and
 * choices. A field that already has answers (``lockedKeys``) keeps its type, is retired rather than
 * removed, and its saved choices are retired rather than removed (BR-05). */
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";

import { t } from "../strings";
import { isChoice, type FieldDef } from "../workData";
import { Button, Checkbox, SelectField, TextField } from "./ui";

const TYPE_LABEL: Record<string, () => string> = {
  text: () => t("fieldTypeText"),
  long_text: () => t("fieldTypeLongText"),
  number: () => t("fieldTypeNumber"),
  decimal: () => t("fieldTypeDecimal"),
  date: () => t("fieldTypeDate"),
  yes_no: () => t("fieldTypeYesNo"),
  single_choice: () => t("fieldTypeSingle"),
  multi_choice: () => t("fieldTypeMulti"),
  email: () => t("fieldTypeEmail"),
  phone: () => t("fieldTypePhone"),
  file: () => t("fieldTypeFile"),
};

export const blankField = (type = "text"): FieldDef => ({
  key: "",
  label: "",
  type,
  required: false,
  help: "",
  options: [],
  retired: false,
});

export function FieldDefsEditor({
  fields,
  onChange,
  types,
  lockedKeys,
  savedOptions,
  errors = {},
}: {
  fields: FieldDef[];
  onChange: (fields: FieldDef[]) => void;
  types: readonly string[];
  /** Keys of fields that already exist on the server and have answers. */
  lockedKeys: ReadonlySet<string>;
  /** Choice values already saved, per field key: they can be retired, not removed. */
  savedOptions: Record<string, ReadonlySet<string>>;
  errors?: Record<string, string>;
}) {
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
    <div className="field-defs">
      {fields.length === 0 ? <p className="muted">{t("fieldsNone")}</p> : null}
      {fields.map((field, index) => {
        const locked = field.key !== "" && lockedKeys.has(field.key);
        const saved = savedOptions[field.key] ?? new Set<string>();
        const name = field.label || t("fieldNew");
        return (
          <fieldset key={field.key || `new-${index}`} className="field-def">
            <legend>{name}</legend>
            <div className="field-def-row">
              <TextField
                label={t("fieldLabel")}
                value={field.label}
                maxLength={100}
                onChange={(e) => change(index, { label: e.target.value })}
                error={errors[`fields[${index}]`]}
              />
              <SelectField
                label={t("fieldType")}
                value={field.type}
                disabled={locked}
                onChange={(e) =>
                  change(index, {
                    type: e.target.value,
                    options: isChoice(e.target.value) ? field.options : [],
                  })
                }
                options={types.map((value) => ({ value, label: TYPE_LABEL[value]?.() ?? value }))}
              />
            </div>
            <TextField
              label={t("fieldHelp")}
              value={field.help}
              maxLength={300}
              onChange={(e) => change(index, { help: e.target.value })}
            />
            <div className="field-def-flags">
              <Checkbox
                label={t("fieldRequired")}
                checked={field.required}
                onChange={(e) => change(index, { required: e.target.checked })}
              />
              {locked ? (
                <Checkbox
                  label={t("fieldRetired")}
                  checked={field.retired}
                  onChange={(e) => change(index, { retired: e.target.checked })}
                />
              ) : null}
            </div>
            {isChoice(field.type) ? (
              <div className="field-def-options">
                <p className="field-def-options-title">{t("fieldChoices")}</p>
                {field.options.map((option, at) => {
                  const kept = saved.has(option.value);
                  return (
                    <div key={option.value || `o-${at}`} className="field-def-option">
                      <TextField
                        label={t("fieldChoiceLabel", { n: at + 1 })}
                        value={option.label}
                        maxLength={100}
                        onChange={(e) =>
                          change(index, {
                            options: field.options.map((o, i) =>
                              i === at ? { ...o, label: e.target.value } : o,
                            ),
                          })
                        }
                      />
                      {kept ? (
                        <Checkbox
                          label={t("fieldChoiceRetired")}
                          checked={Boolean(option.retired)}
                          onChange={(e) =>
                            change(index, {
                              options: field.options.map((o, i) =>
                                i === at ? { ...o, retired: e.target.checked } : o,
                              ),
                            })
                          }
                        />
                      ) : (
                        <Button
                          kind="ghost"
                          icon={Trash2}
                          onClick={() =>
                            change(index, { options: field.options.filter((_, i) => i !== at) })
                          }
                        >
                          {t("fieldChoiceRemove")}
                          <span className="sr-only"> {option.label}</span>
                        </Button>
                      )}
                    </div>
                  );
                })}
                <Button
                  icon={Plus}
                  onClick={() =>
                    change(index, {
                      options: [...field.options, { value: "", label: "", retired: false }],
                    })
                  }
                >
                  {t("fieldChoiceAdd")}
                </Button>
              </div>
            ) : null}
            <div className="field-def-actions">
              <Button
                kind="ghost"
                icon={ArrowUp}
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                {t("fieldMoveUp")}
                <span className="sr-only"> {name}</span>
              </Button>
              <Button
                kind="ghost"
                icon={ArrowDown}
                disabled={index === fields.length - 1}
                onClick={() => move(index, 1)}
              >
                {t("fieldMoveDown")}
                <span className="sr-only"> {name}</span>
              </Button>
              {!locked ? (
                <Button
                  kind="ghost"
                  icon={Trash2}
                  onClick={() => onChange(fields.filter((_, i) => i !== index))}
                >
                  {t("fieldRemove")}
                  <span className="sr-only"> {name}</span>
                </Button>
              ) : null}
            </div>
          </fieldset>
        );
      })}
      <Button icon={Plus} onClick={() => onChange([...fields, blankField()])}>
        {t("fieldAdd")}
      </Button>
    </div>
  );
}

/** Saved choice values per field key (what can be retired but not removed). */
export function savedOptionsOf(fields: FieldDef[]): Record<string, ReadonlySet<string>> {
  return Object.fromEntries(
    fields.map((f) => [f.key, new Set(f.options.map((o) => o.value))]),
  ) as Record<string, ReadonlySet<string>>;
}
