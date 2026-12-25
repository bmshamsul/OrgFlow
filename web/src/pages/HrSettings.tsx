/** Settings > HR: the fields kept in an HR record, document types and onboarding templates. */
import { RichTextEditor } from "../components/RichTextEditor";
import {
  hrDocumentTypesCreate,
  hrDocumentTypesUpdate,
  hrExitTypesCreate,
  hrExitTypesUpdate,
  hrFieldsCreate,
  hrFieldsReorder,
  hrFieldsUpdate,
  hrOnboardingTemplatesCreate,
  hrOnboardingTemplatesUpdate,
  hrSectionsCreate,
  hrSectionsDelete,
  hrSectionsReorder,
  hrSectionsUpdate,
} from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, FilePlus, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { ApiError, call } from "../api";
import { Combobox } from "../components/Combobox";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { DynamicField } from "../components/DynamicField";
import { Tabs } from "../components/Tabs";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  Chip,
  EmptyState,
  ErrorBanner,
  IconButton,
  Loading,
  Page,
  SectionCard,
  SelectField,
  Switch,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { useAccountDirectory } from "../data";
import {
  optionValue,
  useDocumentTypes,
  EQUIPMENT_KINDS,
  type HrTaskKind,
  useFieldTypes,
  useHrDefinitions,
  useTemplates,
  type DraftValue,
  type HrDocType,
  type HrFieldDef,
  type HrFieldTypeInfo,
  type HrOption,
  type HrSectionDef,
  type HrTemplate,
} from "../hrData";
import { exitOn, useExitTypes } from "../offboardingData";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { can } from "../permissions";
import { NotFound } from "./Status";
import { useHrOn } from "../hrData";

function useInvalidateHr() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["hr"] });
}

const withoutFieldErrors = (error: unknown) =>
  error instanceof ApiError && error.details.length > 0 ? null : error;

// --- sections -------------------------------------------------------------------------------------

function SectionDialog({
  section,
  onClose,
}: {
  section: HrSectionDef | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const invalidate = useInvalidateHr();
  const [name, setName] = useState(section?.name ?? "");
  const [active, setActive] = useState(section?.is_active ?? true);
  const [problem, setProblem] = useState<string>();
  const save = useMutation({
    mutationFn: () =>
      section
        ? call(
            hrSectionsUpdate({
              path: { section_id: section.id },
              body: { name: name.trim(), is_active: active },
            }),
          )
        : call(hrSectionsCreate({ body: { name: name.trim() } })),
    onSuccess: async () => {
      await invalidate();
      toast(section ? t("hrSectionSaved") : t("hrSectionAdded"));
      onClose();
    },
  });
  return (
    <Modal open title={section ? t("hrRenameSection") : t("hrAddSection")} onClose={onClose}>
      <form
        noValidate
        className="form-stack"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (!name.trim()) {
            setProblem(t("hrTemplateNameRequired"));
            return;
          }
          setProblem(undefined);
          save.mutate();
        }}
      >
        <ErrorBanner error={withoutFieldErrors(save.error)} />
        <TextField
          label={t("hrSectionName")}
          value={name}
          maxLength={100}
          onChange={(event) => setName(event.target.value)}
          error={problem ?? fieldError(save.error, "name")}
        />
        {section ? (
          <Switch
            label={t("hrFlagActive")}
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
          />
        ) : null}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// --- field dialog ---------------------------------------------------------------------------------

type OptionRow = { key: number; value: string; label: string; retired: boolean; saved: boolean };

const LIMITS: Record<
  string,
  { key: string; label: "hrMinLength" | "hrMaxLength" | "hrMinNumber" | "hrMaxNumber" }[]
> = {
  text: [
    { key: "min_length", label: "hrMinLength" },
    { key: "max_length", label: "hrMaxLength" },
  ],
  long_text: [
    { key: "min_length", label: "hrMinLength" },
    { key: "max_length", label: "hrMaxLength" },
  ],
  number: [
    { key: "min", label: "hrMinNumber" },
    { key: "max", label: "hrMaxNumber" },
  ],
  decimal: [
    { key: "min", label: "hrMinNumber" },
    { key: "max", label: "hrMaxNumber" },
  ],
};

function FieldDialog({
  field,
  sectionId,
  sections,
  types,
  onClose,
}: {
  field: HrFieldDef | null;
  sectionId: string;
  sections: HrSectionDef[];
  types: HrFieldTypeInfo[];
  onClose: () => void;
}) {
  const toast = useToast();
  const invalidate = useInvalidateHr();
  const [counter, setCounter] = useState(100);
  const [label, setLabel] = useState(field?.label ?? "");
  const [help, setHelp] = useState(field?.help_text ?? "");
  const [section, setSection] = useState(field?.section_id ?? sectionId);
  const [kind, setKind] = useState(field?.field_type ?? "text");
  const [options, setOptions] = useState<OptionRow[]>(
    (field?.options ?? []).map((o, index) => ({
      key: index,
      value: o.value,
      label: o.label,
      retired: Boolean(o.retired),
      saved: true,
    })),
  );
  const [limits, setLimits] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(field?.validation ?? {}).map(([k, v]) => [k, String(v)])),
  );
  const [flags, setFlags] = useState({
    required: field?.required ?? false,
    on_onboarding: field?.on_onboarding ?? false,
    private: field?.private ?? false,
    employee_can_edit: field?.employee_can_edit ?? false,
    is_active: field?.is_active ?? true,
  });
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [previewValue, setPreviewValue] = useState<DraftValue>(null);
  const info = types.find((x) => x.type === kind);
  const locked = Boolean(field?.is_system);
  const takenValues = () => new Set(options.map((o) => o.value).filter(Boolean));

  const builtOptions = (): HrOption[] => {
    const taken = takenValues();
    return options
      .filter((o) => o.label.trim())
      .map((o) => {
        const value = o.value || optionValue(o.label, taken);
        taken.add(value);
        return { value, label: o.label.trim(), retired: o.retired };
      });
  };
  const builtLimits = () => {
    const found: Record<string, number> = {};
    for (const spec of LIMITS[kind] ?? []) {
      const raw = limits[spec.key];
      if (raw !== undefined && raw !== "" && !Number.isNaN(Number(raw)))
        found[spec.key] = Number(raw);
    }
    return found;
  };

  const preview: HrFieldDef = {
    id: "preview",
    key: "preview",
    label: label.trim() || t("hrPreviewDefaultLabel"),
    help_text: help,
    section_id: section,
    field_type: kind,
    options: info?.has_options ? builtOptions() : [],
    validation: builtLimits(),
    required: flags.required,
    on_onboarding: flags.on_onboarding,
    private: flags.private,
    employee_can_edit: flags.employee_can_edit,
    is_active: flags.is_active,
    is_system: false,
    order: 0,
  };

  const save = useMutation({
    mutationFn: () => {
      const body = {
        label: label.trim(),
        help_text: help.trim(),
        section_id: section,
        options: info?.has_options ? builtOptions() : [],
        validation: builtLimits(),
        required: flags.required,
        on_onboarding: flags.on_onboarding,
        private: flags.private,
        employee_can_edit: flags.employee_can_edit,
        ...(field ? { is_active: flags.is_active } : {}),
        ...(!field || (!locked && kind !== field.field_type) ? { field_type: kind } : {}),
      };
      return field
        ? call(hrFieldsUpdate({ path: { field_id: field.id }, body }))
        : call(hrFieldsCreate({ body }));
    },
    onSuccess: async () => {
      await invalidate();
      toast(field ? t("hrFieldSaved") : t("hrFieldAdded"));
      onClose();
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const issues: Record<string, string> = {};
    if (!label.trim()) issues.label = t("hrTemplateNameRequired");
    if (info?.has_options && builtOptions().filter((o) => !o.retired).length === 0)
      issues.options = t("hrOptionsNeeded");
    setProblem(issues);
    if (Object.keys(issues).length === 0) save.mutate();
  }

  const setFlag = (name: keyof typeof flags, value: boolean) =>
    setFlags((f) => ({ ...f, [name]: value }));
  const message = (name: string) => problem[name] ?? fieldError(save.error, name);
  const flagRows: { name: keyof typeof flags; label: string; help: string }[] = [
    { name: "required", label: t("hrFlagRequired"), help: t("hrFlagRequiredHelp") },
    { name: "on_onboarding", label: t("hrFlagOnboarding"), help: t("hrFlagOnboardingHelp") },
    { name: "private", label: t("hrFlagPrivate"), help: t("hrFlagPrivateHelp") },
    {
      name: "employee_can_edit",
      label: t("hrFlagEmployeeEdit"),
      help: t("hrFlagEmployeeEditHelp"),
    },
    ...(field
      ? [{ name: "is_active" as const, label: t("hrFlagActive"), help: t("hrFlagActiveHelp") }]
      : []),
  ];

  return (
    <Modal open wide title={field ? t("hrEditField") : t("hrAddField")} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={submit}>
        <ErrorBanner error={withoutFieldErrors(save.error)} />
        {field?.is_system ? <Chip tone="primary">{t("hrBuiltIn")}</Chip> : null}
        <div className="form-grid">
          <TextField
            label={t("hrFieldLabel")}
            value={label}
            maxLength={100}
            onChange={(event) => setLabel(event.target.value)}
            error={message("label")}
          />
          <SelectField
            label={t("hrFieldType")}
            value={kind}
            disabled={locked}
            onChange={(event) => {
              setKind(event.target.value);
              setPreviewValue(null);
            }}
            options={types.map((x) => ({ value: x.type, label: x.label }))}
            error={message("field_type")}
          />
          {field ? (
            <TextField
              label={t("hrFieldKey")}
              value={field.key}
              readOnly
              hint={locked ? t("hrBuiltInHelp") : undefined}
            />
          ) : null}
          <Combobox
            label={t("hrFieldSection")}
            value={section}
            onChange={setSection}
            options={sections
              .filter((s) => s.is_active || s.id === section)
              .map((s) => ({ value: s.id, label: s.name }))}
            error={message("section_id")}
          />
        </div>
        {locked ? (
          <p className="muted">{t("hrFieldTypeLocked")}</p>
        ) : field ? (
          <p className="muted">{t("hrFieldTypeChangeHint")}</p>
        ) : null}
        <TextField
          label={t("hrFieldHelp")}
          hint={t("hrFieldHelpHint")}
          value={help}
          maxLength={300}
          onChange={(event) => setHelp(event.target.value)}
          error={message("help_text")}
        />

        {info?.has_options ? (
          <fieldset className="hr-options" aria-describedby="hr-options-help">
            <legend>{t("hrFieldOptions")}</legend>
            <p id="hr-options-help" className="muted">
              {t("hrFieldOptionsHelp")}
            </p>
            {options.map((option, index) => (
              <div
                key={option.key}
                className={`hr-option${option.retired ? " hr-option-retired" : ""}`}
              >
                <TextField
                  label={t("hrOptionLabel", { number: index + 1 })}
                  value={option.label}
                  maxLength={100}
                  onChange={(event) =>
                    setOptions((rows) =>
                      rows.map((r) =>
                        r.key === option.key ? { ...r, label: event.target.value } : r,
                      ),
                    )
                  }
                />
                {option.saved ? (
                  <Button
                    kind="ghost"
                    onClick={() =>
                      setOptions((rows) =>
                        rows.map((r) => (r.key === option.key ? { ...r, retired: !r.retired } : r)),
                      )
                    }
                  >
                    {option.retired
                      ? t("hrRestoreOption", { name: option.label })
                      : t("hrRetireOption", { name: option.label })}
                  </Button>
                ) : (
                  <IconButton
                    icon={Trash2}
                    label={t("hrRemoveOption", { name: option.label || String(index + 1) })}
                    onClick={() => setOptions((rows) => rows.filter((r) => r.key !== option.key))}
                  />
                )}
                {option.retired ? <Chip>{t("hrRetired")}</Chip> : null}
              </div>
            ))}
            <div>
              <Button
                icon={Plus}
                onClick={() => {
                  setOptions((rows) => [
                    ...rows,
                    { key: counter, value: "", label: "", retired: false, saved: false },
                  ]);
                  setCounter(counter + 1);
                }}
              >
                {t("hrAddOption")}
              </Button>
            </div>
            {message("options") ? (
              <small role="alert" className="field-error">
                {message("options")}
              </small>
            ) : null}
          </fieldset>
        ) : null}

        {(LIMITS[kind] ?? []).length > 0 ? (
          <div className="form-grid">
            {(LIMITS[kind] ?? []).map((spec) => (
              <TextField
                key={spec.key}
                label={t(spec.label)}
                type="number"
                value={limits[spec.key] ?? ""}
                onChange={(event) => setLimits((l) => ({ ...l, [spec.key]: event.target.value }))}
                error={fieldError(save.error, "validation")}
              />
            ))}
          </div>
        ) : null}

        <div className="hr-flags">
          {flagRows.map((row) => (
            <div key={row.name} className="hr-flag">
              <Switch
                label={row.label}
                checked={flags[row.name]}
                onChange={(event) => setFlag(row.name, event.target.checked)}
              />
              <small className="field-hint">{row.help}</small>
            </div>
          ))}
        </div>

        <section className="hr-preview" aria-label={t("hrPreview")}>
          <h3 className="subsection-title">{t("hrPreview")}</h3>
          <p className="muted">{t("hrPreviewHelp")}</p>
          <div className="hr-preview-box">
            <DynamicField
              key={`${kind}-${preview.options.length}`}
              field={preview}
              value={previewValue}
              onChange={setPreviewValue}
            />
          </div>
        </section>

        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// --- fields tab -----------------------------------------------------------------------------------

function fieldChips(field: HrFieldDef) {
  return (
    <span className="chip-row">
      {field.is_system ? <Chip tone="primary">{t("hrBuiltIn")}</Chip> : null}
      {field.required ? <Chip>{t("hrRequiredChip")}</Chip> : null}
      {field.on_onboarding ? <Chip>{t("hrOnboardingChip")}</Chip> : null}
      {field.private ? <Chip>{t("hrPrivateChip")}</Chip> : null}
      {field.employee_can_edit ? <Chip>{t("hrEmployeeEditChip")}</Chip> : null}
      {!field.is_active ? <Chip tone="warning">{t("hrInactiveChip")}</Chip> : null}
    </span>
  );
}

function move<T>(items: T[], index: number, by: number): T[] {
  const next = [...items];
  const [taken] = next.splice(index, 1);
  if (taken === undefined) return items;
  next.splice(index + by, 0, taken);
  return next;
}

function FieldsTab() {
  const invalidate = useInvalidateHr();
  const defs = useHrDefinitions(true, true);
  const types = useFieldTypes();
  const [fieldDialog, setFieldDialog] = useState<{
    field: HrFieldDef | null;
    section: string;
  } | null>(null);
  const [sectionDialog, setSectionDialog] = useState<{ section: HrSectionDef | null } | null>(null);
  const [deleting, setDeleting] = useState<HrSectionDef | null>(null);
  const reorderSections = useMutation({
    mutationFn: (ids: string[]) => call(hrSectionsReorder({ body: { ids } })),
    onSuccess: invalidate,
  });
  const reorderFields = useMutation({
    mutationFn: (v: { section: string; ids: string[] }) =>
      call(hrFieldsReorder({ body: { section_id: v.section, ids: v.ids } })),
    onSuccess: invalidate,
  });
  const removeSection = useMutation({
    mutationFn: (id: string) => call(hrSectionsDelete({ path: { section_id: id } })),
    onSuccess: async () => {
      setDeleting(null);
      await invalidate();
    },
  });

  if (defs.isPending || types.isPending) return <Loading />;
  if (!defs.data || !types.data) return <ErrorBanner error={defs.error ?? types.error} />;
  const sections = [...defs.data.sections].sort((a, b) => a.order - b.order);
  const fieldsOf = (id: string) =>
    defs.data.fields.filter((f) => f.section_id === id).sort((a, b) => a.order - b.order);
  const busy = reorderSections.isPending || reorderFields.isPending;

  return (
    <div className="tab-stack">
      <div className="hr-intro">
        <p className="muted">{t("hrFieldsIntro")}</p>
        <Button icon={Plus} onClick={() => setSectionDialog({ section: null })}>
          {t("hrAddSection")}
        </Button>
      </div>
      <ErrorBanner error={reorderSections.error ?? reorderFields.error} />
      {sections.map((section, sectionIndex) => {
        const fields = fieldsOf(section.id);
        return (
          <SectionCard
            key={section.id}
            title={section.name}
            actions={
              <div className="hr-card-actions">
                {!section.is_active ? <Chip tone="warning">{t("hrSectionInactive")}</Chip> : null}
                <IconButton
                  icon={ArrowUp}
                  label={t("hrMoveUpNamed", { name: section.name })}
                  disabled={sectionIndex === 0 || busy}
                  onClick={() =>
                    reorderSections.mutate(move(sections, sectionIndex, -1).map((s) => s.id))
                  }
                />
                <IconButton
                  icon={ArrowDown}
                  label={t("hrMoveDownNamed", { name: section.name })}
                  disabled={sectionIndex === sections.length - 1 || busy}
                  onClick={() =>
                    reorderSections.mutate(move(sections, sectionIndex, 1).map((s) => s.id))
                  }
                />
                <IconButton
                  icon={Pencil}
                  label={t("hrRenameSectionNamed", { name: section.name })}
                  onClick={() => setSectionDialog({ section })}
                />
                {fields.length === 0 ? (
                  <IconButton
                    icon={Trash2}
                    label={t("hrDeleteSectionNamed", { name: section.name })}
                    onClick={() => setDeleting(section)}
                  />
                ) : null}
                <Button
                  icon={Plus}
                  onClick={() => setFieldDialog({ field: null, section: section.id })}
                >
                  {t("hrAddFieldTo", { section: section.name })}
                </Button>
              </div>
            }
          >
            {fields.length === 0 ? (
              <p className="muted">{t("hrNoFieldsInSection")}</p>
            ) : (
              <ul className="hr-field-list" aria-label={section.name}>
                {fields.map((field, index) => (
                  <li
                    key={field.id}
                    className={`hr-field-row${field.is_active ? "" : " hr-field-off"}`}
                  >
                    <div className="hr-field-main">
                      <strong>{field.label}</strong>
                      <span className="muted">
                        {types.data.find((x) => x.type === field.field_type)?.label ??
                          field.field_type}
                      </span>
                      {fieldChips(field)}
                    </div>
                    <div className="hr-card-actions">
                      <IconButton
                        icon={ArrowUp}
                        label={t("hrMoveUpNamed", { name: field.label })}
                        disabled={index === 0 || busy}
                        onClick={() =>
                          reorderFields.mutate({
                            section: section.id,
                            ids: move(fields, index, -1).map((f) => f.id),
                          })
                        }
                      />
                      <IconButton
                        icon={ArrowDown}
                        label={t("hrMoveDownNamed", { name: field.label })}
                        disabled={index === fields.length - 1 || busy}
                        onClick={() =>
                          reorderFields.mutate({
                            section: section.id,
                            ids: move(fields, index, 1).map((f) => f.id),
                          })
                        }
                      />
                      <Button
                        kind="ghost"
                        icon={Pencil}
                        onClick={() => setFieldDialog({ field, section: section.id })}
                      >
                        {t("edit")}
                        <span className="sr-only"> {field.label}</span>
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        );
      })}
      {fieldDialog ? (
        <FieldDialog
          field={fieldDialog.field}
          sectionId={fieldDialog.section}
          sections={sections}
          types={types.data}
          onClose={() => setFieldDialog(null)}
        />
      ) : null}
      {sectionDialog ? (
        <SectionDialog section={sectionDialog.section} onClose={() => setSectionDialog(null)} />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        danger
        title={t("hrDeleteSectionTitle", { name: deleting?.name ?? "" })}
        body={t("hrDeleteSectionBody")}
        confirmLabel={t("delete")}
        busy={removeSection.isPending}
        error={<ErrorBanner error={removeSection.error} />}
        onCancel={() => {
          setDeleting(null);
          removeSection.reset();
        }}
        onConfirm={() => deleting && removeSection.mutate(deleting.id)}
      />
    </div>
  );
}

// --- document types -------------------------------------------------------------------------------

function DocTypeDialog({ type, onClose }: { type: HrDocType | null; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateHr();
  const [name, setName] = useState(type?.name ?? "");
  const [isPrivate, setPrivate] = useState(type?.private ?? false);
  const [expiry, setExpiry] = useState(type?.requires_expiry ?? false);
  const [required, setRequired] = useState(type?.required ?? false);
  const [active, setActive] = useState(type?.is_active ?? true);
  const [problem, setProblem] = useState<string>();
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        private: isPrivate,
        requires_expiry: expiry,
        required,
        ...(type ? { is_active: active } : {}),
      };
      return type
        ? call(hrDocumentTypesUpdate({ path: { type_id: type.id }, body }))
        : call(hrDocumentTypesCreate({ body }));
    },
    onSuccess: async () => {
      await invalidate();
      toast(type ? t("hrDocumentTypeSaved") : t("hrDocumentTypeAdded"));
      onClose();
    },
  });
  return (
    <Modal open title={type ? t("hrEditDocumentType") : t("hrAddDocumentType")} onClose={onClose}>
      <form
        noValidate
        className="form-stack"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (!name.trim()) {
            setProblem(t("hrTemplateNameRequired"));
            return;
          }
          setProblem(undefined);
          save.mutate();
        }}
      >
        <ErrorBanner error={withoutFieldErrors(save.error)} />
        <TextField
          label={t("hrDocumentTypeName")}
          value={name}
          maxLength={100}
          onChange={(event) => setName(event.target.value)}
          error={problem ?? fieldError(save.error, "name")}
        />
        <div className="hr-flag">
          <Switch
            label={t("hrDocumentTypePrivate")}
            checked={isPrivate}
            onChange={(event) => setPrivate(event.target.checked)}
          />
          <small className="field-hint">{t("hrDocumentTypePrivateHelp")}</small>
        </div>
        <div className="hr-flag">
          <Switch
            label={t("hrDocumentTypeRequiresExpiry")}
            checked={expiry}
            onChange={(event) => setExpiry(event.target.checked)}
          />
        </div>
        <div className="hr-flag">
          <Switch
            label={t("hrReqDocumentTypeRequired")}
            checked={required}
            onChange={(event) => setRequired(event.target.checked)}
          />
          <small className="field-hint">{t("hrReqDocumentTypeRequiredHelp")}</small>
        </div>
        {type ? (
          <div className="hr-flag">
            <Switch
              label={t("hrFlagActive")}
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
            />
            <small className="field-hint">{t("hrDocumentTypeActiveHelp")}</small>
          </div>
        ) : null}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function DocumentTypesTab() {
  const types = useDocumentTypes(true, true);
  const [dialog, setDialog] = useState<{ type: HrDocType | null } | null>(null);
  return (
    <SectionCard
      title={t("hrTabDocumentTypes")}
      description={t("hrDocumentTypesIntro")}
      actions={
        <Button icon={FilePlus} onClick={() => setDialog({ type: null })}>
          {t("hrAddDocumentType")}
        </Button>
      }
      flush={Boolean(types.data?.length)}
    >
      {types.isPending ? (
        <Loading />
      ) : types.error ? (
        <ErrorBanner error={types.error} />
      ) : types.data.length === 0 ? (
        <EmptyState
          icon={FilePlus}
          title={t("hrNoDocumentTypes")}
          body={t("hrNoDocumentTypesBody")}
        />
      ) : (
        <TableWrap label={t("hrTabDocumentTypes")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("name")}</th>
                <th scope="col">{t("hrPrivateChip")}</th>
                <th scope="col">{t("hrDocumentTypeRequiresExpiry")}</th>
                <th scope="col">{t("hrReqRequiredColumn")}</th>
                <th scope="col">{t("status")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {types.data.map((type) => (
                <tr key={type.id}>
                  <td>{type.name}</td>
                  <td>{type.private ? t("yes") : t("no")}</td>
                  <td>{type.requires_expiry ? t("yes") : t("no")}</td>
                  <td>{type.required ? t("yes") : t("no")}</td>
                  <td>
                    <ActivePill active={type.is_active} />
                  </td>
                  <td className="cell-num">
                    <Button kind="ghost" icon={Pencil} onClick={() => setDialog({ type })}>
                      {t("edit")}
                      <span className="sr-only"> {type.name}</span>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {dialog ? <DocTypeDialog type={dialog.type} onClose={() => setDialog(null)} /> : null}
    </SectionCard>
  );
}

// --- onboarding templates -------------------------------------------------------------------------

type TaskDraft = {
  key: number;
  title: string;
  description: string;
  rule: string;
  userId: string;
  days: string;
  /** What finishes the task; every kind but "manual" finishes by itself from evidence. */
  kind: HrTaskKind;
  documentTypeId: string;
  equipmentKind: string;
};

const TASK_KINDS: HrTaskKind[] = ["manual", "equipment", "account", "document", "profile"];
const OFFBOARDING_KINDS: HrTaskKind[] = [
  "manual",
  "equipment",
  "account",
  "document",
  "settlement",
];

const RULES = [
  { value: "hr", label: "hrTaskRuleHr" },
  { value: "line_manager", label: "hrTaskRuleLineManager" },
  { value: "employee", label: "hrTaskRuleEmployee" },
  { value: "specific_user", label: "hrTaskRuleUser" },
] as const;

function TemplateDialog({
  template,
  onClose,
}: {
  template: HrTemplate | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const invalidate = useInvalidateHr();
  const accounts = useAccountDirectory(true);
  const types = useDocumentTypes(true);
  const docTypes = (types.data ?? [])
    .filter((x) => x.is_active)
    .map((x) => ({ value: x.id, label: x.name }));
  const [counter, setCounter] = useState(100);
  const [name, setName] = useState(template?.name ?? "");
  const [purpose, setPurpose] = useState<"onboarding" | "offboarding">(
    template?.purpose ?? "onboarding",
  );
  const offboarding = purpose === "offboarding";
  const [isDefault, setDefault] = useState(template?.is_default ?? false);
  const [active, setActive] = useState(template?.is_active ?? true);
  const [tasks, setTasks] = useState<TaskDraft[]>(
    (template?.tasks ?? []).map((task, index) => ({
      key: index,
      title: task.title,
      description: task.description,
      rule: task.assignee_rule,
      userId: task.assignee_user?.id ?? "",
      days: String(task.due_offset_days),
      kind: task.kind ?? "manual",
      documentTypeId: task.document_type?.id ?? "",
      equipmentKind: task.equipment_kind ?? "",
    })),
  );
  const [problem, setProblem] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        ...(template ? {} : { purpose }),
        is_default: offboarding ? false : isDefault,
        ...(template ? { is_active: active } : {}),
        tasks: tasks.map((task) => ({
          title: task.title.trim(),
          description: task.description.trim(),
          assignee_rule: task.rule,
          ...(task.rule === "specific_user" ? { assignee_user_id: task.userId } : {}),
          due_offset_days: Number(task.days || 0),
          kind: task.kind,
          ...(task.kind === "document" ? { document_type_id: task.documentTypeId } : {}),
          ...(task.kind === "equipment" ? { equipment_kind: task.equipmentKind } : {}),
        })),
      };
      return template
        ? call(hrOnboardingTemplatesUpdate({ path: { template_id: template.id }, body }))
        : call(hrOnboardingTemplatesCreate({ body }));
    },
    onSuccess: async () => {
      await invalidate();
      toast(template ? t("hrTemplateSaved") : t("hrTemplateAdded"));
      onClose();
    },
  });
  const people = [...(accounts.data?.values() ?? [])].map((u) => ({
    value: u.id,
    label: u.display_name || u.email,
    keywords: u.email,
  }));
  const setTask = (key: number, patch: Partial<TaskDraft>) =>
    setTasks((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};

  function submit(event: FormEvent) {
    event.preventDefault();
    const issues: Record<string, string> = {};
    if (!name.trim()) issues.name = t("hrTemplateNameRequired");
    if (tasks.length === 0) issues.tasks = t("hrTasksNeeded");
    tasks.forEach((task, index) => {
      if (!task.title.trim()) issues[`title${index}`] = t("hrTaskTitleRequired");
      if (task.rule === "specific_user" && !task.userId)
        issues[`user${index}`] = t("hrTaskPersonRequired");
      if (task.kind === "document" && !task.documentTypeId)
        issues[`doctype${index}`] = t("hrTaskDocumentTypeRequired");
      if (task.kind === "profile" && task.rule !== "employee")
        issues[`kind${index}`] = t("hrReqTaskAutoHelp");
    });
    setProblem(issues);
    if (Object.keys(issues).length === 0) save.mutate();
  }

  return (
    <Modal open wide title={template ? t("hrEditTemplate") : t("hrAddTemplate")} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={submit}>
        <ErrorBanner error={withoutFieldErrors(save.error)} />
        <TextField
          label={t("hrTemplateName")}
          value={name}
          maxLength={100}
          onChange={(event) => setName(event.target.value)}
          error={problem.name ?? errors.name}
        />
        {template ? null : (
          <SelectField
            label={t("exitTemplatePurpose")}
            value={purpose}
            onChange={(event) => setPurpose(event.target.value as typeof purpose)}
            options={[
              { value: "onboarding", label: t("exitPurposeOnboarding") },
              { value: "offboarding", label: t("exitPurposeOffboarding") },
            ]}
          />
        )}
        {offboarding ? (
          <p className="muted">{t("exitTemplatesNote")}</p>
        ) : (
          <div className="hr-flag">
            <Switch
              label={t("hrTemplateDefault")}
              checked={isDefault}
              onChange={(event) => setDefault(event.target.checked)}
            />
          </div>
        )}
        {template ? (
          <div className="hr-flag">
            <Switch
              label={t("hrTemplateActive")}
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
            />
          </div>
        ) : null}
        <fieldset className="hr-tasks">
          <legend>{t("hrTemplateTasks")}</legend>
          {tasks.map((task, index) => {
            const n = index + 1;
            return (
              <div key={task.key} className="hr-task-edit">
                <div className="form-grid">
                  <TextField
                    label={t("hrTaskTitle", { number: n })}
                    value={task.title}
                    maxLength={150}
                    onChange={(event) => setTask(task.key, { title: event.target.value })}
                    error={problem[`title${index}`] ?? errors[`tasks.${index}.title`]}
                  />
                  <TextField
                    label={t("hrTaskDueOffset", { number: n })}
                    type="number"
                    min={0}
                    max={365}
                    value={task.days}
                    onChange={(event) => setTask(task.key, { days: event.target.value })}
                    error={errors[`tasks.${index}.due_offset_days`]}
                  />
                  <SelectField
                    label={t("hrTaskWho", { number: n })}
                    value={task.rule}
                    onChange={(event) => setTask(task.key, { rule: event.target.value })}
                    options={RULES.map((r) => ({ value: r.value, label: t(r.label) }))}
                  />
                  {task.rule === "specific_user" ? (
                    <Combobox
                      label={t("hrTaskPerson", { number: n })}
                      value={task.userId}
                      onChange={(value) => setTask(task.key, { userId: value })}
                      options={people}
                      placeholder={t("choose")}
                      error={problem[`user${index}`] ?? errors[`tasks.${index}.assignee_user_id`]}
                    />
                  ) : (
                    <span />
                  )}
                </div>
                <div className="form-grid">
                  <SelectField
                    label={t("hrTaskKindNamed", { number: n })}
                    value={task.kind}
                    onChange={(event) =>
                      setTask(task.key, { kind: event.target.value as HrTaskKind })
                    }
                    options={(offboarding ? OFFBOARDING_KINDS : TASK_KINDS).map((k) => ({
                      value: k,
                      label: t(`hrTaskKind_${k}` as MessageKey),
                    }))}
                    error={problem[`kind${index}`] ?? errors[`tasks.${index}.kind`]}
                  />
                  {task.kind === "document" ? (
                    <Combobox
                      label={t("hrTaskDocumentType", { number: n })}
                      value={task.documentTypeId}
                      onChange={(value) => setTask(task.key, { documentTypeId: value })}
                      options={docTypes}
                      placeholder={t("choose")}
                      error={
                        problem[`doctype${index}`] ?? errors[`tasks.${index}.document_type_id`]
                      }
                    />
                  ) : task.kind === "equipment" ? (
                    <SelectField
                      label={t("hrTaskEquipmentKind", { number: n })}
                      value={task.equipmentKind}
                      onChange={(event) => setTask(task.key, { equipmentKind: event.target.value })}
                      options={[
                        { value: "", label: t("hrTaskEquipmentAny") },
                        ...EQUIPMENT_KINDS.map((k) => ({
                          value: k,
                          label: t(`hrEquipmentKind_${k}` as MessageKey),
                        })),
                      ]}
                    />
                  ) : (
                    <span />
                  )}
                </div>
                <RichTextEditor
                  label={t("hrTaskDescription", { number: n })}
                  value={task.description}
                  maxLength={500}
                  onChange={(description) => setTask(task.key, { description })}
                />
                <div className="hr-card-actions">
                  <IconButton
                    icon={ArrowUp}
                    label={t("hrMoveTaskUp", { number: n })}
                    disabled={index === 0}
                    onClick={() => setTasks((rows) => move(rows, index, -1))}
                  />
                  <IconButton
                    icon={ArrowDown}
                    label={t("hrMoveTaskDown", { number: n })}
                    disabled={index === tasks.length - 1}
                    onClick={() => setTasks((rows) => move(rows, index, 1))}
                  />
                  <IconButton
                    icon={Trash2}
                    label={t("hrRemoveTask", { number: n })}
                    onClick={() => setTasks((rows) => rows.filter((r) => r.key !== task.key))}
                  />
                </div>
              </div>
            );
          })}
          <div>
            <Button
              icon={Plus}
              onClick={() => {
                setTasks((rows) => [
                  ...rows,
                  {
                    key: counter,
                    title: "",
                    description: "",
                    rule: "hr",
                    userId: "",
                    days: "0",
                    kind: "manual",
                    documentTypeId: "",
                    equipmentKind: "",
                  },
                ]);
                setCounter(counter + 1);
              }}
            >
              {t("hrAddTask")}
            </Button>
          </div>
          {(problem.tasks ?? errors.tasks) ? (
            <small role="alert" className="field-error">
              {problem.tasks ?? errors.tasks}
            </small>
          ) : null}
        </fieldset>
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function TemplatesTab() {
  const templates = useTemplates(true);
  const [dialog, setDialog] = useState<{ template: HrTemplate | null } | null>(null);
  return (
    <div className="tab-stack">
      <div className="hr-intro">
        <p className="muted">{t("hrTemplatesIntro")}</p>
        <Button icon={Plus} onClick={() => setDialog({ template: null })}>
          {t("hrAddTemplate")}
        </Button>
      </div>
      {templates.isPending ? (
        <Loading />
      ) : templates.error ? (
        <ErrorBanner error={templates.error} />
      ) : templates.data.length === 0 ? (
        <SectionCard>
          <EmptyState
            icon={ListChecks}
            title={t("hrNoTemplatesYet")}
            body={t("hrNoTemplatesYetBody")}
          />
        </SectionCard>
      ) : (
        templates.data.map((template) => (
          <SectionCard
            key={template.id}
            title={template.name}
            actions={
              <div className="hr-card-actions">
                {template.purpose === "offboarding" ? (
                  <Chip tone="quiet">{t("exitPurposeOffboarding")}</Chip>
                ) : null}
                {template.is_default ? (
                  <Chip tone="primary">{t("hrTemplateDefaultChip")}</Chip>
                ) : null}
                <ActivePill active={template.is_active} />
                <Button kind="ghost" icon={Pencil} onClick={() => setDialog({ template })}>
                  {t("edit")}
                  <span className="sr-only"> {template.name}</span>
                </Button>
              </div>
            }
          >
            <ol className="hr-template-tasks" aria-label={template.name}>
              {template.tasks.map((task, index) => (
                <li key={`${index}-${task.title}`}>
                  <strong>{task.title}</strong>
                  <span className="muted">
                    {" · "}
                    {t(RULES.find((r) => r.value === task.assignee_rule)?.label ?? "hrTaskRuleHr")}
                    {task.assignee_user ? ` (${task.assignee_user.display_name})` : ""}
                    {" · "}
                    {task.due_offset_days === 0
                      ? t("hrTaskDueSameDay")
                      : t("hrTaskDueShort", { days: task.due_offset_days })}
                  </span>
                </li>
              ))}
            </ol>
          </SectionCard>
        ))
      )}
      {dialog ? (
        <TemplateDialog template={dialog.template} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}

// --- exit types -----------------------------------------------------------------------------------

function ExitTypesTab() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const types = useExitTypes(true);
  const [name, setName] = useState("");
  const done = (message: MessageKey) => () => {
    toast(t(message));
    void queryClient.invalidateQueries({ queryKey: ["hr", "exit-types"] });
    void queryClient.invalidateQueries({ queryKey: ["payroll", "settlement-settings"] });
  };
  const add = useMutation({
    mutationFn: () => call(hrExitTypesCreate({ body: { name: name.trim() } })),
    onSuccess: () => {
      setName("");
      done("exitTypeAdded")();
    },
  });
  const change = useMutation({
    mutationFn: (v: { id: string; is_active: boolean }) =>
      call(hrExitTypesUpdate({ path: { type_id: v.id }, body: { is_active: v.is_active } })),
    onSuccess: done("exitTypeSaved"),
  });
  return (
    <div className="tab-stack">
      <p className="muted">{t("exitTypesIntro")}</p>
      <SectionCard>
        <form
          noValidate
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) add.mutate();
          }}
        >
          <ErrorBanner error={add.error ?? change.error} />
          <TextField
            label={t("exitTypeName")}
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            error={fieldError(add.error, "name")}
          />
          <div>
            <Button type="submit" icon={Plus} busy={add.isPending}>
              {t("exitTypeAdd")}
            </Button>
          </div>
        </form>
      </SectionCard>
      {types.isPending ? (
        <Loading />
      ) : (
        <SectionCard flush>
          <TableWrap label={t("exitTabTypes")}>
            <table className="data-table">
              <tbody>
                {(types.data ?? []).map((type) => (
                  <tr key={type.id}>
                    <th scope="row">{type.name}</th>
                    <td>
                      <ActivePill active={type.is_active} />
                    </td>
                    <td className="cell-end">
                      <Button
                        kind="ghost"
                        onClick={() => change.mutate({ id: type.id, is_active: !type.is_active })}
                      >
                        {type.is_active ? t("exitTypeOff") : t("exitTypeOn")}
                        <span className="sr-only"> {type.name}</span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </SectionCard>
      )}
    </div>
  );
}

// --- page -----------------------------------------------------------------------------------------

export function HrSettings() {
  const { me } = useSession();
  const on = useHrOn();
  const [tab, setTab] = useState("fields");
  if (!on || !can(me, "hr.field.manage")) return <NotFound />;
  return (
    <Page title={t("hrSettingsTitle")} description={t("hrSettingsDescription")}>
      <Tabs
        label={t("hrSettingsTabs")}
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "fields", label: t("hrTabFields"), panel: <FieldsTab /> },
          { key: "documents", label: t("hrTabDocumentTypes"), panel: <DocumentTypesTab /> },
          { key: "templates", label: t("hrTabTemplates"), panel: <TemplatesTab /> },
          ...(exitOn(me)
            ? [{ key: "exit-types", label: t("exitTabTypes"), panel: <ExitTypesTab /> }]
            : []),
        ]}
      />
    </Page>
  );
}
