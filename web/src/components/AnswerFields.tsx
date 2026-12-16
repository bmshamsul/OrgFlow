/** The inputs of a requisition type or a form (one renderer per field type, shared with HR) and a
 * read-only list of answers. */
import { activeFields, asHrField, type Draft, type DraftValue, type FieldDef } from "../workData";
import { DynamicField } from "./DynamicField";

export function AnswerFields({
  fields,
  draft,
  onChange,
  errors = {},
  filePurpose,
  disabled = false,
}: {
  fields: FieldDef[];
  draft: Draft;
  onChange: (key: string, value: DraftValue) => void;
  errors?: Record<string, string>;
  filePurpose?: string;
  disabled?: boolean;
}) {
  return (
    <>
      {activeFields(fields).map((def) => (
        <DynamicField
          key={def.key}
          field={asHrField(def)}
          value={draft[def.key]}
          onChange={(value) => onChange(def.key, value)}
          error={errors[`values.${def.key}`]}
          disabled={disabled}
          filePurpose={filePurpose}
        />
      ))}
    </>
  );
}
