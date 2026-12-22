import {
  branchesDeactivate,
  branchesReactivate,
  branchesUpdate,
  departmentsDeactivate,
  departmentsReactivate,
  departmentsUpdate,
  type Branch,
  type Department,
} from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  Ellipsis,
  MapPin,
  Network,
  Pencil,
  Plus,
  Power,
  PowerOff,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router";

import { ApiError, call } from "../api";
import { PersonCell } from "../components/Avatar";
import { Combobox } from "../components/Combobox";
import { PhoneField } from "../components/PhoneField";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { Menu, MenuItem } from "../components/Menu";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  ButtonLink,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
  Switch,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import {
  countryOptions,
  departmentComboOptions,
  useAllEmployees,
  useBranches,
  useDepartments,
  useReferenceData,
} from "../data";
import { can, moduleOn } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { OrganizationTabs } from "../components/SectionTabs";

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
  const toast = useToast();
  const manage = can(me, "organization.department.manage");
  const [showInactive, setShowInactive] = useState(false);
  const departments = useDepartments(showInactive && manage);
  const people = useAllEmployees(moduleOn(me, "people") && can(me, "people.employee.view"));
  const queryClient = useQueryClient();
  const [form, setForm] = useState<DepartmentForm | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<Department | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["departments"] });

  const heads = useMemo(
    () => new Map((people.data?.rows ?? []).map((e) => [e.id, e.full_name] as const)),
    [people.data],
  );
  const save = useMutation({
    mutationFn: (f: DepartmentForm) => {
      const body = {
        name: f.name,
        code: f.code,
        description: f.description,
        parent_id: f.parent_id || null,
      };
      return call(departmentsUpdate({ path: { department_id: f.id ?? "" }, body }));
    },
    onSuccess: async () => {
      setForm(null);
      await refresh();
      toast(t("departmentSaved"));
    },
  });

  async function setActive(d: Department, active: boolean, confirmed = false) {
    setActionError(null);
    try {
      if (active) await call(departmentsReactivate({ path: { department_id: d.id } }));
      else
        await call(
          departmentsDeactivate({
            path: { department_id: d.id },
            body: confirmed ? { confirm: true } : {},
          }),
        );
      setConfirm(null);
      await refresh();
      toast(active ? t("departmentReactivated") : t("departmentDeactivated"));
    } catch (error) {
      const needsConfirm =
        error instanceof ApiError && error.details.some((x) => x.code === "CONFIRMATION_REQUIRED");
      if (needsConfirm && !confirmed) setConfirm(d);
      else {
        setConfirm(null);
        setActionError(error);
      }
    }
  }

  if (departments.isPending) return <Loading />;
  const rows = departments.data ?? [];
  const known = new Set(rows.map((d) => d.id));
  const byName = (a: Department, b: Department) => a.name.localeCompare(b.name);
  const childrenOf = (parent: string) => rows.filter((d) => d.parent_id === parent).sort(byName);
  const roots = rows.filter((d) => !d.parent_id || !known.has(d.parent_id)).sort(byName);
  const toggle = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const tree = (items: Department[], depth: number) => (
    <ul className="tree">
      {items.map((d) => {
        const kids = childrenOf(d.id);
        const isCollapsed = collapsed.has(d.id);
        const head = d.head_id ? heads.get(d.head_id) : undefined;
        return (
          <li key={d.id}>
            <div className="tree-row" style={{ paddingLeft: 16 + depth * 28 }}>
              {kids.length ? (
                <button
                  type="button"
                  className="icon-button icon-button-small"
                  aria-label={t(isCollapsed ? "expand" : "collapse", { name: d.name })}
                  aria-expanded={!isCollapsed}
                  onClick={() => toggle(d.id)}
                >
                  {isCollapsed ? (
                    <ChevronRight size={16} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={16} aria-hidden="true" />
                  )}
                </button>
              ) : (
                <span className="tree-spacer" aria-hidden="true" />
              )}
              <span className="icon-circle icon-circle-small" aria-hidden="true">
                <Network size={14} />
              </span>
              <Link className="tree-name" to={`/departments/${d.id}`}>
                {d.name}
              </Link>
              {d.code ? <code className="code-tag">{d.code}</code> : null}
              {!d.is_active ? <ActivePill active={false} /> : null}
              <span className="tree-head">
                {head && d.head_id ? (
                  <PersonCell name={head} seed={d.head_id} size={24} secondary={t("head")} />
                ) : null}
              </span>
              {manage && d.can_manage ? (
                <Menu
                  label={t("actionsFor", { name: d.name })}
                  trigger={<Ellipsis size={18} aria-hidden="true" />}
                >
                  {d.is_active ? (
                    <>
                      <MenuItem
                        icon={Pencil}
                        onSelect={() =>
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
                      </MenuItem>
                      <MenuItem icon={PowerOff} danger onSelect={() => void setActive(d, false)}>
                        {t("deactivate")}
                      </MenuItem>
                    </>
                  ) : (
                    <MenuItem icon={Power} onSelect={() => void setActive(d, true)}>
                      {t("reactivate")}
                    </MenuItem>
                  )}
                </Menu>
              ) : null}
            </div>
            {kids.length && !isCollapsed ? tree(kids, depth + 1) : null}
          </li>
        );
      })}
    </ul>
  );

  return (
    <Page
      title={t("departments")}
      description={t("departmentsDescription")}
      actions={
        manage ? (
          <ButtonLink kind="primary" icon={Plus} to="/departments/new">
            {t("newDepartment")}
          </ButtonLink>
        ) : undefined
      }
    >
      <OrganizationTabs />
      {manage ? (
        <div className="toolbar toolbar-plain">
          <Switch
            label={t("showInactive")}
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
          />
        </div>
      ) : null}
      <ErrorBanner error={actionError ?? departments.error} />
      <SectionCard flush>
        {rows.length ? (
          tree(roots, 0)
        ) : (
          <EmptyState
            icon={Network}
            title={t("noResults")}
            body={t("departmentsEmpty")}
            action={
              manage ? (
                <ButtonLink kind="primary" icon={Plus} to="/departments/new">
                  {t("newDepartment")}
                </ButtonLink>
              ) : undefined
            }
          />
        )}
      </SectionCard>
      <Modal open={form !== null} title={t("editDepartment")} onClose={() => setForm(null)}>
        {form ? (
          <form
            noValidate
            className="form-stack"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              save.mutate(form);
            }}
          >
            <ErrorBanner error={save.error} />
            <TextField
              label={t("name")}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              error={fieldError(save.error, "name")}
            />
            <TextField
              label={t("code")}
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              error={fieldError(save.error, "code")}
            />
            <TextField
              label={t("description")}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
            <Combobox
              label={t("parent")}
              value={form.parent_id}
              onChange={(value) => setForm({ ...form, parent_id: value })}
              options={departmentComboOptions(rows).filter((o) => o.value !== form.id)}
              placeholder={t("noParent")}
              clearable
              error={fieldError(save.error, "parent_id")}
            />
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
        open={confirm !== null}
        danger
        title={t("deactivateDepartmentTitle", { name: confirm?.name ?? "" })}
        body={t("confirmDeactivate")}
        confirmLabel={t("deactivate")}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && void setActive(confirm, false, true)}
      />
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

export function BranchesPage() {
  const { me } = useSession();
  const toast = useToast();
  const manage = can(me, "organization.branch.manage");
  const [showInactive, setShowInactive] = useState(false);
  const branches = useBranches(showInactive && manage);
  const reference = useReferenceData();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<BranchForm | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["branches"] });
  const save = useMutation({
    mutationFn: ({ id, ...body }: BranchForm) =>
      call(branchesUpdate({ path: { branch_id: id ?? "" }, body })),
    onSuccess: async () => {
      setForm(null);
      await refresh();
      toast(t("branchSaved"));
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
      toast(active ? t("branchReactivated") : t("branchDeactivated"));
    } catch (error) {
      setActionError(error);
    }
  }
  if (branches.isPending) return <Loading />;
  const fields = ["name", "code", "city", "country", "address", "phone"] as const;
  const rows = branches.data ?? [];
  return (
    <Page
      title={t("branches")}
      description={t("branchesDescription")}
      actions={
        manage ? (
          <ButtonLink kind="primary" icon={Plus} to="/branches/new">
            {t("newBranch")}
          </ButtonLink>
        ) : undefined
      }
    >
      <OrganizationTabs />
      {manage ? (
        <div className="toolbar toolbar-plain">
          <Switch
            label={t("showInactive")}
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
          />
        </div>
      ) : null}
      <ErrorBanner error={actionError ?? branches.error} />
      <SectionCard flush>
        <TableWrap label={t("branches")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("name")}</th>
                <th scope="col">{t("code")}</th>
                <th scope="col">{t("city")}</th>
                <th scope="col">{t("status")}</th>
                {manage ? (
                  <th scope="col" className="col-actions">
                    <span className="sr-only">{t("actions")}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td>
                    <span className="inline-icon-text">
                      <span className="icon-circle icon-circle-small" aria-hidden="true">
                        <MapPin size={14} />
                      </span>
                      <Link to={`/branches/${b.id}`}>
                        <strong>{b.name}</strong>
                      </Link>
                    </span>
                  </td>
                  <td>
                    {b.code ? (
                      <code className="code-tag">{b.code}</code>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>{b.city || <span className="muted">—</span>}</td>
                  <td>
                    <ActivePill active={b.is_active} />
                  </td>
                  {manage ? (
                    <td className="col-actions">
                      {b.can_manage ? (
                        <Menu
                          label={t("actionsFor", { name: b.name })}
                          trigger={<Ellipsis size={18} aria-hidden="true" />}
                        >
                          {b.is_active ? (
                            <>
                              <MenuItem
                                icon={Pencil}
                                onSelect={() =>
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
                              </MenuItem>
                              <MenuItem
                                icon={PowerOff}
                                danger
                                onSelect={() => void setActive(b, false)}
                              >
                                {t("deactivate")}
                              </MenuItem>
                            </>
                          ) : (
                            <MenuItem icon={Power} onSelect={() => void setActive(b, true)}>
                              {t("reactivate")}
                            </MenuItem>
                          )}
                        </Menu>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? (
            <EmptyState icon={MapPin} title={t("noResults")} body={t("branchesEmpty")} />
          ) : null}
        </TableWrap>
      </SectionCard>
      <Modal open={form !== null} title={t("editBranch")} onClose={() => setForm(null)} wide>
        {form ? (
          <form
            noValidate
            className="form-stack"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              save.mutate(form);
            }}
          >
            <ErrorBanner error={save.error} />
            <div className="form-grid">
              {fields.map((key) =>
                key === "country" ? (
                  <Combobox
                    key={key}
                    label={t("country")}
                    value={form.country}
                    onChange={(value) => setForm({ ...form, country: value })}
                    options={countryOptions(reference.data)}
                    selected={form.country ? { value: form.country, label: form.country } : null}
                    placeholder={t("selectCountry")}
                    clearable
                    error={fieldError(save.error, key)}
                  />
                ) : key === "phone" ? (
                  <PhoneField
                    key={key}
                    label={t("phone")}
                    value={form.phone}
                    defaultCountry={form.country}
                    onChange={(value) => setForm((f) => (f ? { ...f, phone: value } : f))}
                    error={fieldError(save.error, key)}
                  />
                ) : (
                  <TextField
                    key={key}
                    label={t(key)}
                    value={form[key]}
                    onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                    error={fieldError(save.error, key)}
                  />
                ),
              )}
            </div>
            <div className="dialog-actions">
              <Button onClick={() => setForm(null)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit" busy={save.isPending}>
                {t("save")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
    </Page>
  );
}
