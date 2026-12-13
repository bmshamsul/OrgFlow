import {
  branchesCreate,
  branchesDeactivate,
  branchesReactivate,
  branchesUpdate,
  departmentsCreate,
  departmentsDeactivate,
  departmentsReactivate,
  departmentsUpdate,
  type Branch,
  type Department,
} from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { ApiError, call } from "../api";
import {
  Button,
  Checkbox,
  ErrorBanner,
  Field,
  Loading,
  Page,
  Select,
  fieldError,
} from "../components/ui";
import { departmentOptions, useBranches, useDepartments } from "../data";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";

// --- departments ---------------------------------------------------------------------------------

type DepartmentForm = {
  id?: string;
  name: string;
  code: string;
  description: string;
  parent_id: string;
};

export function DepartmentsPage() {
  const { me } = useSession();
  const manage = can(me, "organization.department.manage");
  const [showInactive, setShowInactive] = useState(false);
  const departments = useDepartments(showInactive && manage);
  const queryClient = useQueryClient();
  const [form, setForm] = useState<DepartmentForm | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["departments"] });

  const save = useMutation({
    mutationFn: (f: DepartmentForm) => {
      const body = {
        name: f.name,
        code: f.code,
        description: f.description,
        parent_id: f.parent_id || null,
      };
      return f.id
        ? call(departmentsUpdate({ path: { department_id: f.id }, body }))
        : call(departmentsCreate({ body }));
    },
    onSuccess: async () => {
      setForm(null);
      await refresh();
    },
  });

  async function setActive(d: Department, active: boolean) {
    setActionError(null);
    try {
      if (active) await call(departmentsReactivate({ path: { department_id: d.id } }));
      else {
        try {
          await call(departmentsDeactivate({ path: { department_id: d.id }, body: {} }));
        } catch (error) {
          const needsConfirm =
            error instanceof ApiError &&
            error.details.some((x) => x.code === "CONFIRMATION_REQUIRED");
          if (!needsConfirm || !window.confirm(t("confirmDeactivate"))) throw error;
          await call(
            departmentsDeactivate({ path: { department_id: d.id }, body: { confirm: true } }),
          );
        }
      }
      await refresh();
    } catch (error) {
      setActionError(error);
    }
  }

  if (departments.isPending) return <Loading />;
  const rows = departments.data ?? [];
  const children = (parent: string | null) => rows.filter((d) => (d.parent_id ?? null) === parent);
  const known = new Set(rows.map((d) => d.id));
  const roots = rows.filter((d) => !d.parent_id || !known.has(d.parent_id));

  const tree = (items: Department[]) => (
    <ul className="tree">
      {items.map((d) => (
        <li key={d.id}>
          <span>{d.name}</span> {d.code ? <code>{d.code}</code> : null}{" "}
          {!d.is_active ? <span className="badge">{t("inactive")}</span> : null}{" "}
          {manage ? (
            <span className="row-actions">
              {d.is_active ? (
                <>
                  <Button
                    onClick={() =>
                      setForm({
                        id: d.id,
                        name: d.name,
                        code: d.code,
                        description: d.description,
                        parent_id: d.parent_id ?? "",
                      })
                    }
                  >
                    {t("edit")}
                  </Button>
                  <Button onClick={() => void setActive(d, false)}>{t("deactivate")}</Button>
                </>
              ) : (
                <Button onClick={() => void setActive(d, true)}>{t("reactivate")}</Button>
              )}
            </span>
          ) : null}
          {children(d.id).length ? tree(children(d.id)) : null}
        </li>
      ))}
    </ul>
  );

  return (
    <Page
      title={t("departments")}
      actions={
        manage ? (
          <Button
            kind="primary"
            onClick={() => setForm({ name: "", code: "", description: "", parent_id: "" })}
          >
            {t("newDepartment")}
          </Button>
        ) : undefined
      }
    >
      {manage ? (
        <Checkbox
          label={t("showInactive")}
          checked={showInactive}
          onChange={(e) => setShowInactive(e.target.checked)}
        />
      ) : null}
      <ErrorBanner error={actionError ?? departments.error} />
      {form ? (
        <form
          className="card"
          aria-label={form.id ? t("edit") : t("newDepartment")}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            save.mutate(form);
          }}
        >
          <ErrorBanner error={save.error} />
          <div className="grid">
            <Field
              label={t("name")}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              error={fieldError(save.error, "name")}
            />
            <Field
              label={t("code")}
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              error={fieldError(save.error, "code")}
            />
            <Field
              label={t("description")}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
            <Select
              label={t("parent")}
              value={form.parent_id}
              onChange={(e) => setForm({ ...form, parent_id: e.target.value })}
              options={[
                { value: "", label: t("topLevel") },
                ...departmentOptions(rows).filter((o) => o.value !== form.id),
              ]}
              error={fieldError(save.error, "parent_id")}
            />
          </div>
          <div className="row-actions">
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
            <Button onClick={() => setForm(null)}>{t("cancel")}</Button>
          </div>
        </form>
      ) : null}
      {rows.length ? tree(roots) : <p className="muted">{t("noResults")}</p>}
    </Page>
  );
}

// --- branches ------------------------------------------------------------------------------------

type BranchForm = {
  id?: string;
  name: string;
  code: string;
  city: string;
  country: string;
  address: string;
  phone: string;
};
const EMPTY_BRANCH: BranchForm = {
  name: "",
  code: "",
  city: "",
  country: "",
  address: "",
  phone: "",
};

export function BranchesPage() {
  const { me } = useSession();
  const manage = can(me, "organization.branch.manage");
  const [showInactive, setShowInactive] = useState(false);
  const branches = useBranches(showInactive && manage);
  const queryClient = useQueryClient();
  const [form, setForm] = useState<BranchForm | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["branches"] });
  const save = useMutation({
    mutationFn: ({ id, ...body }: BranchForm) =>
      id ? call(branchesUpdate({ path: { branch_id: id }, body })) : call(branchesCreate({ body })),
    onSuccess: async () => {
      setForm(null);
      await refresh();
    },
  });
  async function setActive(b: Branch, active: boolean) {
    setActionError(null);
    try {
      await call(
        active
          ? branchesReactivate({ path: { branch_id: b.id } })
          : branchesDeactivate({ path: { branch_id: b.id } }),
      );
      await refresh();
    } catch (error) {
      setActionError(error);
    }
  }
  if (branches.isPending) return <Loading />;
  const fields = ["name", "code", "city", "country", "address", "phone"] as const;
  return (
    <Page
      title={t("branches")}
      actions={
        manage ? (
          <Button kind="primary" onClick={() => setForm(EMPTY_BRANCH)}>
            {t("newBranch")}
          </Button>
        ) : undefined
      }
    >
      {manage ? (
        <Checkbox
          label={t("showInactive")}
          checked={showInactive}
          onChange={(e) => setShowInactive(e.target.checked)}
        />
      ) : null}
      <ErrorBanner error={actionError ?? branches.error} />
      {form ? (
        <form
          className="card"
          aria-label={form.id ? t("edit") : t("newBranch")}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            save.mutate(form);
          }}
        >
          <ErrorBanner error={save.error} />
          <div className="grid">
            {fields.map((key) => (
              <Field
                key={key}
                label={t(key)}
                value={form[key]}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                error={fieldError(save.error, key)}
              />
            ))}
          </div>
          <div className="row-actions">
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
            <Button onClick={() => setForm(null)}>{t("cancel")}</Button>
          </div>
        </form>
      ) : null}
      <table>
        <thead>
          <tr>
            <th>{t("name")}</th>
            <th>{t("code")}</th>
            <th>{t("city")}</th>
            <th>{t("status")}</th>
            {manage ? <th>{t("actions")}</th> : null}
          </tr>
        </thead>
        <tbody>
          {(branches.data ?? []).map((b) => (
            <tr key={b.id}>
              <td>{b.name}</td>
              <td>{b.code}</td>
              <td>{b.city}</td>
              <td>{b.is_active ? t("active") : t("inactive")}</td>
              {manage ? (
                <td className="row-actions">
                  {b.is_active ? (
                    <>
                      <Button
                        onClick={() =>
                          setForm({
                            id: b.id,
                            name: b.name,
                            code: b.code,
                            city: b.city,
                            country: b.country,
                            address: b.address,
                            phone: b.phone,
                          })
                        }
                      >
                        {t("edit")}
                      </Button>
                      <Button onClick={() => void setActive(b, false)}>{t("deactivate")}</Button>
                    </>
                  ) : (
                    <Button onClick={() => void setActive(b, true)}>{t("reactivate")}</Button>
                  )}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </Page>
  );
}
