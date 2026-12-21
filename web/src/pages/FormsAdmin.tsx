import {
  formsAccessLevels,
  formsCreate,
  formsDelete,
  formsGet,
  formsList,
  formsUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { FieldDefsEditor, savedOptionsOf } from "../components/FieldDefsEditor";
import { TextArea } from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  ButtonLink,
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
import { useBranches, useDepartments } from "../data";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { AUDIENCES, FORM_FIELD_TYPES, as, useOn, type FieldDef, type FormDef } from "../workData";
import { NotFound } from "./Status";

/** Administration: all forms. */
export function FormsManage() {
  const on = useOn("forms", "forms");
  const { me } = useSession();
  const list = useQuery({
    enabled: on,
    queryKey: ["forms", "all"],
    queryFn: () => call(formsList({})).then((r) => as<FormDef[]>(r)),
    retry: false,
  });
  if (!on || !can(me, "forms.form.manage")) return <NotFound />;
  const rows = list.data ?? [];
  return (
    <Page
      title={t("frmManage")}
      description={t("frmManageDescription")}
      actions={
        <ButtonLink kind="primary" icon={Plus} to="/forms/manage/new">
          {t("frmNewForm")}
        </ButtonLink>
      }
    >
      <SectionCard flush>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={FileText} title={t("frmFormsNone")} body={t("frmFormsNoneBody")} />
        ) : (
          <TableWrap label={t("frmManage")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("frmForm")}</th>
                  <th scope="col">{t("frmAudience")}</th>
                  <th scope="col">{t("frmApproval")}</th>
                  <th scope="col" className="cell-num">
                    {t("frmSubmissionsCount")}
                  </th>
                  <th scope="col">{t("reqStatus")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((f) => (
                  <tr key={f.id}>
                    <th scope="row">
                      <Link to={`/forms/manage/${f.id}`}>{f.name}</Link>
                    </th>
                    <td>{t(`frmAudience.${f.audience}` as "frmAudience.everyone")}</td>
                    <td>{f.requires_approval ? t("yes") : t("no")}</td>
                    <td className="cell-num">{f.submission_count ?? 0}</td>
                    <td>
                      <ActivePill active={f.is_active && f.accepts_submissions} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </SectionCard>
    </Page>
  );
}

type Draft = {
  name: string;
  description: string;
  audience: string;
  audienceIds: string[];
  isActive: boolean;
  accepts: boolean;
  approval: boolean;
  fields: FieldDef[];
};
const blank: Draft = {
  name: "",
  description: "",
  audience: "everyone",
  audienceIds: [],
  isActive: true,
  accepts: true,
  approval: false,
  fields: [],
};

/** Create a form (``/forms/manage/new``) or change one (``/forms/manage/:id``). */
export function FormEditor() {
  const { id } = useParams();
  const on = useOn("forms", "forms");
  const { me } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const existing = useQuery({
    enabled: on && Boolean(id),
    queryKey: ["forms", "one", id],
    queryFn: () => call(formsGet({ path: { form_id: id ?? "" } })).then((r) => as<FormDef>(r)),
    retry: false,
  });
  const departments = useDepartments();
  const branches = useBranches();
  const levels = useQuery({
    enabled: on,
    queryKey: ["forms", "access-levels"],
    queryFn: () => call(formsAccessLevels({})).then((r) => as<{ id: string; name: string }[]>(r)),
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirm, setConfirm] = useState(false);
  const saved = existing.data;
  const form: Draft =
    draft ??
    (saved
      ? {
          name: saved.name,
          description: saved.description,
          audience: saved.audience,
          audienceIds: saved.audience_ids,
          isActive: saved.is_active,
          accepts: saved.accepts_submissions,
          approval: saved.requires_approval,
          fields: saved.fields,
        }
      : blank);
  const set = (patch: Partial<Draft>) => setDraft({ ...form, ...patch });
  const used = (saved?.submission_count ?? 0) > 0;
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name.trim(),
        description: form.description,
        audience: form.audience,
        audience_ids: form.audience === "everyone" ? [] : form.audienceIds,
        is_active: form.isActive,
        accepts_submissions: form.accepts,
        requires_approval: form.approval,
        fields: form.fields.map((f) => ({ ...f, key: f.key || undefined })),
      };
      return id ? call(formsUpdate({ path: { form_id: id }, body })) : call(formsCreate({ body }));
    },
    onSuccess: (result) => {
      toast(t("frmSaved"));
      setDraft(null);
      void queryClient.invalidateQueries({ queryKey: ["forms"] });
      if (!id) navigate(`/forms/manage/${as<{ id: string }>(result).id}`);
    },
  });
  const remove = useMutation({
    mutationFn: () => call(formsDelete({ path: { form_id: id ?? "" } })),
    onSuccess: () => {
      navigate("/forms/manage");
      void queryClient.invalidateQueries({ queryKey: ["forms"] });
    },
  });
  if (!on || !can(me, "forms.form.manage")) return <NotFound />;
  if (id && existing.isPending) return <Loading />;
  if (id && !saved) return <NotFound />;
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  const choices: { id: string; name: string }[] =
    form.audience === "departments"
      ? (departments.data ?? []).map((d) => ({ id: d.id, name: d.name }))
      : form.audience === "branches"
        ? (branches.data ?? []).map((b) => ({ id: b.id, name: b.name }))
        : (levels.data ?? []);
  return (
    <Page
      title={id ? form.name || t("frmEditForm") : t("frmNewForm")}
      back={{ to: "/forms/manage", label: t("frmBack") }}
      actions={
        id ? (
          <Button kind="danger" onClick={() => setConfirm(true)}>
            {t("delete")}
          </Button>
        ) : null
      }
    >
      <SectionCard>
        <form
          className="stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <TextField
            label={t("frmName")}
            value={form.name}
            maxLength={150}
            onChange={(e) => set({ name: e.target.value })}
            error={errors["name"]}
          />
          <TextArea
            label={t("reqDescription")}
            value={form.description}
            maxLength={1000}
            onChange={(e) => set({ description: e.target.value })}
          />
          <SelectField
            label={t("frmAudience")}
            value={form.audience}
            onChange={(e) => set({ audience: e.target.value, audienceIds: [] })}
            options={AUDIENCES.map((a) => ({
              value: a,
              label: t(`frmAudience.${a}` as "frmAudience.everyone"),
            }))}
          />
          {form.audience !== "everyone" ? (
            <fieldset className="field">
              <legend>{t("frmAudienceWho")}</legend>
              {choices.map((c) => (
                <Checkbox
                  key={c.id}
                  label={c.name}
                  checked={form.audienceIds.includes(c.id)}
                  onChange={(e) =>
                    set({
                      audienceIds: e.target.checked
                        ? [...form.audienceIds, c.id]
                        : form.audienceIds.filter((x) => x !== c.id),
                    })
                  }
                />
              ))}
              {errors["audience_ids"] ? (
                <p className="field-error">{errors["audience_ids"]}</p>
              ) : null}
            </fieldset>
          ) : null}
          <Checkbox
            label={t("frmRequiresApproval")}
            checked={form.approval}
            onChange={(e) => set({ approval: e.target.checked })}
          />
          <Checkbox
            label={t("frmAccepting")}
            checked={form.accepts}
            onChange={(e) => set({ accepts: e.target.checked })}
          />
          <Checkbox
            label={t("frmActive")}
            checked={form.isActive}
            onChange={(e) => set({ isActive: e.target.checked })}
          />
          <h3>{t("reqFields")}</h3>
          {used ? <p className="muted">{t("frmFieldsInUse")}</p> : null}
          <FieldDefsEditor
            fields={form.fields}
            onChange={(fields) => set({ fields })}
            types={FORM_FIELD_TYPES}
            lockedKeys={new Set(used ? (saved?.fields ?? []).map((f) => f.key) : [])}
            savedOptions={savedOptionsOf(saved?.fields ?? [])}
            errors={errors}
          />
          <ErrorBanner error={save.error} />
          <div className="form-actions">
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      </SectionCard>
      <ConfirmDialog
        open={confirm}
        title={t("frmDeleteTitle")}
        body={t("frmDeleteBody")}
        confirmLabel={t("delete")}
        danger
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onConfirm={() => remove.mutate()}
        onCancel={() => {
          remove.reset();
          setConfirm(false);
        }}
      />
    </Page>
  );
}
