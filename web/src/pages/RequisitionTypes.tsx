import {
  requisitionTypesCreate,
  requisitionTypesDelete,
  requisitionTypesUpdate,
} from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ClipboardList, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { ApiError } from "../api";
import { call } from "../api";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { FieldDefsEditor, savedOptionsOf } from "../components/FieldDefsEditor";
import { TextArea } from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
} from "../components/ui";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import {
  CATEGORIES,
  REQUISITION_FIELD_TYPES,
  useOn,
  type FieldDef,
  type RequisitionType,
} from "../workData";
import { useRequisitionTypes } from "./Requisitions";
import { NotFound } from "./Status";

type Draft = {
  id?: string;
  name: string;
  category: string;
  description: string;
  amount_required: boolean;
  is_active: boolean;
  fields: FieldDef[];
  locked: Set<string>;
  saved: RequisitionType["fields"];
};
const blank: Draft = {
  name: "",
  category: "custom",
  description: "",
  amount_required: false,
  is_active: true,
  fields: [],
  locked: new Set(),
  saved: [],
};

/** Administration: requisition types and their fields (``requisitions.type.manage``). */
export function RequisitionTypes() {
  const on = useOn("requisitions", "types");
  const { me } = useSession();
  const types = useRequisitionTypes(true, on);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<RequisitionType | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["requisitions"] });
  const save = useMutation({
    mutationFn: (f: Draft) => {
      const body = {
        name: f.name.trim(),
        category: f.category,
        description: f.description,
        amount_required: f.amount_required,
        fields: f.fields.map((x) => ({ ...x, key: x.key || undefined })),
        ...(f.id ? { is_active: f.is_active } : {}),
      };
      return call(
        f.id
          ? requisitionTypesUpdate({ path: { type_id: f.id }, body })
          : requisitionTypesCreate({ body }),
      );
    },
    onSuccess: () => {
      toast(t("reqTypeSaved"));
      setForm(null);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => call(requisitionTypesDelete({ path: { type_id: id } })),
    onSuccess: () => {
      toast(t("reqTypeDeleted"));
      setRemoving(null);
      void refresh();
    },
  });
  if (!on || !can(me, "requisitions.type.manage")) return <NotFound />;
  const rows = types.data ?? [];
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  const edit = (k: RequisitionType) => {
    save.reset();
    setForm({
      id: k.id,
      name: k.name,
      category: k.category,
      description: k.description,
      amount_required: k.amount_required,
      is_active: k.is_active,
      fields: k.fields,
      locked: new Set(k.in_use ? k.fields.map((f) => f.key) : []),
      saved: k.fields,
    });
  };
  return (
    <Page title={t("reqSettings")} description={t("reqSettingsDescription")}>
      <SectionCard
        title={t("reqTypes")}
        flush
        actions={
          <Button
            kind="primary"
            icon={Plus}
            onClick={() => {
              save.reset();
              setForm(blank);
            }}
          >
            {t("reqTypeAdd")}
          </Button>
        }
      >
        <ErrorBanner error={types.error} />
        {types.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={ClipboardList} title={t("reqTypesNone")} body={t("reqTypesNoneBody")} />
        ) : (
          <TableWrap label={t("reqTypes")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("reqType")}</th>
                  <th scope="col">{t("reqCategory")}</th>
                  <th scope="col">{t("reqFields")}</th>
                  <th scope="col">{t("reqStatus")}</th>
                  <th scope="col">
                    <span className="sr-only">{t("actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((k) => (
                  <tr key={k.id}>
                    <th scope="row">{k.name}</th>
                    <td>{t(`reqCategory.${k.category}` as "reqCategory.custom")}</td>
                    <td>{k.fields.filter((f) => !f.retired).length}</td>
                    <td>
                      <ActivePill active={k.is_active} />
                    </td>
                    <td className="cell-actions">
                      <Button icon={Pencil} onClick={() => edit(k)}>
                        {t("edit")}
                        <span className="sr-only"> {k.name}</span>
                      </Button>
                      <Button kind="ghost" icon={Trash2} onClick={() => setRemoving(k)}>
                        {t("delete")}
                        <span className="sr-only"> {k.name}</span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </SectionCard>
      <Modal
        open={form !== null}
        title={form?.id ? t("reqTypeEdit") : t("reqTypeAdd")}
        onClose={() => setForm(null)}
        wide
      >
        {form ? (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(form);
            }}
            noValidate
          >
            <TextField
              label={t("reqTypeName")}
              value={form.name}
              maxLength={100}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              error={errors["name"]}
            />
            <SelectField
              label={t("reqCategory")}
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              options={CATEGORIES.map((c) => ({
                value: c,
                label: t(`reqCategory.${c}` as "reqCategory.custom"),
              }))}
            />
            <TextArea
              label={t("reqDescription")}
              value={form.description}
              maxLength={500}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
            <Checkbox
              label={t("reqAmountRequired")}
              checked={form.amount_required}
              onChange={(e) => setForm({ ...form, amount_required: e.target.checked })}
            />
            {form.id ? (
              <Checkbox
                label={t("reqTypeActive")}
                checked={form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              />
            ) : null}
            <h3>{t("reqFields")}</h3>
            <FieldDefsEditor
              fields={form.fields}
              onChange={(fields) => setForm({ ...form, fields })}
              types={REQUISITION_FIELD_TYPES}
              lockedKeys={form.locked}
              savedOptions={savedOptionsOf(form.saved)}
              errors={errors}
            />
            <ErrorBanner error={save.error} />
            <div className="dialog-actions">
              <Button onClick={() => setForm(null)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit" busy={save.isPending}>
                {t("save")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        title={t("reqTypeDeleteTitle")}
        body={t("reqTypeDeleteBody", { name: removing?.name ?? "" })}
        confirmLabel={t("delete")}
        danger
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onConfirm={() => removing && remove.mutate(removing.id)}
        onCancel={() => {
          remove.reset();
          setRemoving(null);
        }}
      />
    </Page>
  );
}
