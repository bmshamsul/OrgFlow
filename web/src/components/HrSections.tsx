/** HR sections on the employee profile and in the add-employee steps. */
import {
  hrEmployeeProfileGet,
  hrEmployeeValuesUpdate,
  hrMyProfileGet,
  hrMyValuesUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, TriangleAlert } from "lucide-react";
import { useState, type FormEvent } from "react";

import { ApiError, call } from "../api";
import {
  as,
  draftFromItem,
  emptyDraft,
  isBlank,
  payloadValue,
  sameValue,
  valueError,
  type Draft,
  type DraftValue,
  type HrFieldDef,
  type HrProfileData,
  type ProfileSectionData,
} from "../hrData";
import { t } from "../strings";
import { DynamicField, FieldLabel, FieldValue } from "./DynamicField";
import { useToast } from "./Toast";
import { Button, Chip, ErrorBanner, Loading, SectionCard } from "./ui";

/** "me" reads and writes the signed-in person's own record. */
export function useHrProfile(who: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["hr", "profile", who],
    retry: false,
    queryFn: async (): Promise<HrProfileData> =>
      as<HrProfileData>(
        await call(
          who === "me" ? hrMyProfileGet() : hrEmployeeProfileGet({ path: { employee_id: who } }),
        ),
      ),
  });
}

/** Header chip: how many required fields are still empty (nothing when all are filled). */
export function HrCompletenessChip({ who, enabled }: { who: string; enabled: boolean }) {
  const profile = useHrProfile(who, enabled);
  const gaps = profile.data?.completeness;
  if (!gaps || gaps.complete) return null;
  const names = profile.data?.sections
    .flatMap((s) => s.fields)
    .filter((f) => gaps.missing.includes(f.key))
    .map((f) => f.label);
  const count = gaps.missing.length;
  return (
    <span title={names ? t("hrCompletenessMissingList", { names: names.join(", ") }) : undefined}>
      <Chip icon={TriangleAlert} tone="warning">
        {count === 1 ? t("hrCompletenessMissingOne") : t("hrCompletenessMissing", { count })}
      </Chip>
    </span>
  );
}

function ValueRows({ section }: { section: ProfileSectionData }) {
  return (
    <dl className="detail-list">
      {section.fields.map((item) => (
        <div key={item.key} className="detail-row">
          <dt>
            <FieldLabel item={item} />
          </dt>
          <dd>
            {item.required && isBlank(item.value) && item.field_type !== "file" ? (
              <span className="muted">{t("hrNoValue")}</span>
            ) : (
              <FieldValue item={item} />
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SectionEditor({
  who,
  section,
  canEdit,
}: {
  who: string;
  section: ProfileSectionData;
  canEdit: boolean;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>({});
  const editable = section.fields.filter((f) => f.editable);
  const mayEdit = canEdit && editable.length > 0;
  const save = useMutation({
    mutationFn: async () => {
      const values: Record<string, unknown> = {};
      for (const item of editable)
        if (!sameValue(item, draft[item.key], item))
          values[item.key] = payloadValue(item, draft[item.key]);
      if (Object.keys(values).length === 0) return null;
      return as<HrProfileData | { changed: number }>(
        await call(
          who === "me"
            ? hrMyValuesUpdate({ body: { values } })
            : hrEmployeeValuesUpdate({ path: { employee_id: who }, body: { values } }),
        ),
      );
    },
    onSuccess: (data) => {
      setEditing(false);
      if (data) {
        // Callers who may save but not view get only a count back: read the profile again.
        if ("sections" in data) queryClient.setQueryData(["hr", "profile", who], data);
        else void queryClient.invalidateQueries({ queryKey: ["hr", "profile", who] });
        toast(t("hrSectionSavedToast", { name: section.name }));
      }
    },
  });
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  const fieldLevel = Object.keys(errors).length > 0;
  const name = section.name;

  function begin() {
    save.reset();
    const next: Draft = {};
    for (const item of editable) next[item.key] = draftFromItem(item);
    setDraft(next);
    setEditing(true);
  }

  return (
    <SectionCard
      title={name}
      actions={
        mayEdit && !editing ? (
          <Button kind="ghost" icon={Pencil} onClick={begin}>
            {t("edit")}
            <span className="sr-only"> {name}</span>
          </Button>
        ) : undefined
      }
    >
      {editing ? (
        <form
          noValidate
          className="form-stack"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <ErrorBanner error={fieldLevel ? null : save.error} />
          <div className="form-grid">
            {editable.map((item) => (
              <DynamicField
                key={item.key}
                field={item}
                value={draft[item.key] ?? emptyDraft(item)}
                onChange={(value: DraftValue) => setDraft((d) => ({ ...d, [item.key]: value }))}
                error={valueError(errors, item.key)}
              />
            ))}
          </div>
          <div className="form-actions form-actions-end">
            <Button onClick={() => setEditing(false)}>{t("cancel")}</Button>
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      ) : (
        <ValueRows section={section} />
      )}
    </SectionCard>
  );
}

/** The HR sections of the Personal tab (every section but employment) or the Job tab (employment).
 * Without the module, feature or permission nothing is rendered. */
export function HrProfileSections({
  who,
  place,
  enabled,
  canEdit = true,
}: {
  who: string;
  place: "personal" | "job";
  enabled: boolean;
  canEdit?: boolean;
}) {
  const profile = useHrProfile(who, enabled);
  if (!enabled) return null;
  if (profile.isPending) return profile.fetchStatus === "idle" ? null : <Loading />;
  if (profile.error) {
    const hidden = profile.error instanceof ApiError && [403, 404].includes(profile.error.status);
    return hidden ? null : <ErrorBanner error={profile.error} />;
  }
  const sections = profile.data.sections.filter((s) =>
    place === "job" ? s.key === "employment" : s.key !== "employment",
  );
  if (sections.length === 0) return null;
  return (
    <>
      {sections.map((section) => (
        <SectionEditor key={section.id} who={who} section={section} canEdit={canEdit} />
      ))}
    </>
  );
}

/** The fields of the add-employee flow that belong to one step. */
export function HrFieldsBlock({
  groups,
  draft,
  onChange,
  errors,
  title,
}: {
  groups: { section: { id: string; name: string }; fields: HrFieldDef[] }[];
  draft: Draft;
  onChange: (key: string, value: DraftValue) => void;
  errors: Record<string, string>;
  /** Replaces the section name as the card title (the "More details" step). */
  title?: string;
}) {
  if (groups.length === 0) return null;
  return (
    <>
      {groups.map(({ section, fields }) => (
        <SectionCard key={section.id} title={title ? `${title}: ${section.name}` : section.name}>
          <div className="form-grid">
            {fields.map((field) => (
              <DynamicField
                key={field.key}
                field={field}
                value={draft[field.key] ?? emptyDraft(field)}
                onChange={(value) => onChange(field.key, value)}
                error={valueError(errors, field.key)}
              />
            ))}
          </div>
        </SectionCard>
      ))}
    </>
  );
}
