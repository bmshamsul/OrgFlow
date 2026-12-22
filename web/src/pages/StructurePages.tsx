import {
  branchesDeactivate,
  branchesGet,
  branchesReactivate,
  branchesUpdate,
  departmentsCreate,
  departmentsDeactivate,
  departmentsGet,
  departmentsReactivate,
  departmentsUpdate,
  employeesGet,
  employeesList,
  type Branch,
  type Department,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, MapPin, Network, Plus, Power, PowerOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router";

import { ApiError, call } from "../api";
import { PersonCell } from "../components/Avatar";
import { Combobox } from "../components/Combobox";
import { DepartmentSelect } from "../components/OrgChoice";
import { PhoneField } from "../components/PhoneField";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import { Menu, MenuItem } from "../components/Menu";
import { PeopleTable } from "../components/PeopleTable";
import { Tabs } from "../components/Tabs";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  Chip,
  DetailList,
  EmptyState,
  ErrorBanner,
  Loading,
  SectionCard,
  TextField,
  fieldError,
} from "../components/ui";
import { countryOptions, useDepartments, useReferenceData } from "../data";
import { callingCountries, formatPhone } from "../phone";
import { can, moduleOn } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

function useCount(filter: { department?: string; branch?: string }, enabled: boolean) {
  return useQuery({
    queryKey: ["employees", { ...filter, count: true }],
    queryFn: () =>
      call(
        employeesList({
          query: {
            ...filter,
            include_sub_departments: filter.department ? true : undefined,
            page_size: 1,
          },
        }),
      ),
    enabled,
    select: (page) => page.count,
    retry: false,
  });
}

function PageHead({
  icon: Icon,
  name,
  code,
  active,
  facts,
  actions,
  back,
}: {
  icon: typeof Network;
  name: string;
  code: string;
  active: boolean;
  facts: React.ReactNode;
  actions: React.ReactNode;
  back: { to: string; label: string };
}) {
  return (
    <>
      <Link className="back-link" to={back.to}>
        {back.label}
      </Link>
      <div className="card profile-card">
        <div className="profile-header">
          <span className="icon-circle icon-circle-large" aria-hidden="true">
            <Icon size={26} />
          </span>
          <div className="profile-heading">
            <h1 id="page-title" className="profile-name">
              {name}
            </h1>
            <div className="chip-row">
              {code ? <code className="code-tag">{code}</code> : null}
              <ActivePill active={active} />
            </div>
            <div className="fact-row">{facts}</div>
          </div>
          <div className="page-actions">{actions}</div>
        </div>
      </div>
    </>
  );
}

// --- department ----------------------------------------------------------------------------------

type DepartmentForm = {
  name: string;
  code: string;
  description: string;
  parent_id: string;
};

export function DepartmentPage() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const manage = can(me, "organization.department.manage");
  const browse = moduleOn(me, "people") && can(me, "people.employee.view");
  const query = useQuery({
    queryKey: ["department", id],
    queryFn: () => call(departmentsGet({ path: { department_id: id } })),
    retry: false,
  });
  const all = useDepartments(true, manage);
  const people = useCount({ department: id }, browse);
  const head = useQuery({
    queryKey: ["employee", query.data?.head_id],
    queryFn: () => call(employeesGet({ path: { employee_id: query.data?.head_id ?? "" } })),
    enabled: Boolean(query.data?.head_id) && browse,
    retry: false,
  });
  const [form, setForm] = useState<(DepartmentForm & { head: PersonRef | null }) | null>(null);
  const [sub, setSub] = useState<DepartmentForm | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["department", id] });
    await queryClient.invalidateQueries({ queryKey: ["departments"] });
  };
  const save = useMutation({
    mutationFn: (f: DepartmentForm & { head: PersonRef | null }) =>
      call(
        departmentsUpdate({
          path: { department_id: id },
          body: {
            name: f.name,
            code: f.code,
            description: f.description,
            parent_id: f.parent_id || null,
            head_id: f.head?.id ?? null,
          },
        }),
      ),
    onSuccess: async () => {
      setForm(null);
      await refresh();
      toast(t("detailsSaved"));
    },
  });
  const addSub = useMutation({
    mutationFn: (f: DepartmentForm) =>
      call(
        departmentsCreate({
          body: { name: f.name, code: f.code, description: f.description, parent_id: id },
        }),
      ),
    onSuccess: async () => {
      setSub(null);
      await refresh();
      toast(t("departmentCreated"));
    },
  });
  async function setActive(active: boolean, confirmed = false) {
    setActionError(null);
    try {
      if (active) await call(departmentsReactivate({ path: { department_id: id } }));
      else
        await call(
          departmentsDeactivate({
            path: { department_id: id },
            body: confirmed ? { confirm: true } : {},
          }),
        );
      setConfirm(false);
      await refresh();
      toast(active ? t("departmentReactivated") : t("departmentDeactivated"));
    } catch (error) {
      const needs =
        error instanceof ApiError && error.details.some((x) => x.code === "CONFIRMATION_REQUIRED");
      if (needs && !confirmed) setConfirm(true);
      else {
        setConfirm(false);
        setActionError(error);
      }
    }
  }

  if (query.isPending) return <Loading />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
  if (!query.data) return <ErrorBanner error={query.error} />;
  const d: Department = query.data;
  const children = (all.data ?? []).filter((x) => x.parent_id === d.id);
  const parent = d.parent_id ? (all.data ?? []).find((x) => x.id === d.parent_id) : undefined;
  const tab = params.get("tab") ?? (browse ? "people" : "details");
  const startEdit = () => {
    save.reset();
    setForm({
      name: d.name,
      code: d.code,
      description: d.description,
      parent_id: d.parent_id ?? "",
      head: head.data ?? null,
    });
  };

  const details = (
    <SectionCard
      title={t("tabDetails")}
      actions={
        manage && d.can_manage && d.is_active && !form ? (
          <Button kind="ghost" onClick={startEdit}>
            {t("editDetails")}
          </Button>
        ) : undefined
      }
    >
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
            <DepartmentSelect
              label={t("parent")}
              value={form.parent_id}
              onChange={(value) => setForm({ ...form, parent_id: value })}
              exclude={d.id}
              placeholder={t("noParent")}
              clearable
              error={fieldError(save.error, "parent_id")}
            />
            {browse ? (
              <EmployeePicker
                label={t("headPicker")}
                value={form.head}
                onChange={(person) => setForm({ ...form, head: person })}
                error={fieldError(save.error, "head_id")}
              />
            ) : null}
          </div>
          <div className="form-actions form-actions-end">
            <Button onClick={() => setForm(null)}>{t("cancel")}</Button>
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      ) : (
        <DetailList
          rows={[
            { label: t("name"), value: d.name },
            { label: t("code"), value: d.code },
            { label: t("description"), value: d.description },
            {
              label: t("parentDepartment"),
              value: parent ? <Link to={`/departments/${parent.id}`}>{parent.name}</Link> : null,
            },
            {
              label: t("headOf"),
              value: head.data ? (
                <Link to={`/employees/${head.data.id}`}>{head.data.full_name}</Link>
              ) : d.head_id ? null : (
                t("noHead")
              ),
            },
          ]}
        />
      )}
    </SectionCard>
  );

  const subs = (
    <SectionCard
      title={t("tabSubDepartments")}
      actions={
        manage && d.can_manage && d.is_active ? (
          <Button
            icon={Plus}
            onClick={() => {
              addSub.reset();
              setSub({ name: "", code: "", description: "", parent_id: d.id });
            }}
          >
            {t("addSubDepartment")}
          </Button>
        ) : undefined
      }
      flush
    >
      {children.length === 0 ? (
        <EmptyState icon={Network} title={t("noResults")} body={t("noSubDepartments")} />
      ) : (
        <ul className="link-rows">
          {children.map((c) => (
            <li key={c.id}>
              <Link to={`/departments/${c.id}`}>
                <span className="icon-circle icon-circle-small" aria-hidden="true">
                  <Network size={14} />
                </span>
                <span className="link-row-name">{c.name}</span>
                {c.code ? <code className="code-tag">{c.code}</code> : null}
                {!c.is_active ? <ActivePill active={false} /> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );

  const tabs = [
    ...(browse
      ? [
          {
            key: "people",
            label: t("tabPeople"),
            panel: (
              <SectionCard title={t("peopleInDepartment")} flush>
                <PeopleTable department={d.id} label={t("tabPeople")} />
              </SectionCard>
            ),
          },
        ]
      : []),
    { key: "sub", label: t("tabSubDepartments"), panel: subs },
    { key: "details", label: t("tabDetails"), panel: details },
  ];

  return (
    <section className="page" aria-labelledby="page-title">
      <PageHead
        icon={Network}
        name={d.name}
        code={d.code}
        active={d.is_active}
        back={{ to: "/departments", label: t("departments") }}
        facts={
          <>
            {browse ? <Chip>{t("peopleCountLabel", { count: people.data ?? 0 })}</Chip> : null}
            <Chip>{t("subDepartmentsCount", { count: children.length })}</Chip>
            {head.data ? (
              <PersonCell
                name={head.data.full_name}
                seed={head.data.id}
                size={24}
                secondary={t("headOf")}
              />
            ) : null}
          </>
        }
        actions={
          manage && d.can_manage ? (
            <Menu label={t("moreActions")} trigger={<Ellipsis size={18} aria-hidden="true" />}>
              {d.is_active ? (
                <MenuItem icon={PowerOff} danger onSelect={() => void setActive(false)}>
                  {t("deactivate")}
                </MenuItem>
              ) : (
                <MenuItem icon={Power} onSelect={() => void setActive(true)}>
                  {t("reactivate")}
                </MenuItem>
              )}
            </Menu>
          ) : null
        }
      />
      <ErrorBanner error={actionError} />
      <Tabs
        label={t("departmentTab")}
        tabs={tabs}
        active={tab}
        onChange={(key) => setParams({ tab: key }, { replace: true })}
      />
      <Modal open={sub !== null} title={t("addSubDepartment")} onClose={() => setSub(null)}>
        {sub ? (
          <form
            noValidate
            className="form-stack"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              addSub.mutate(sub);
            }}
          >
            <ErrorBanner error={addSub.error} />
            <TextField
              label={t("name")}
              value={sub.name}
              onChange={(e) => setSub({ ...sub, name: e.target.value })}
              error={fieldError(addSub.error, "name")}
            />
            <TextField
              label={t("code")}
              value={sub.code}
              onChange={(e) => setSub({ ...sub, code: e.target.value })}
              error={fieldError(addSub.error, "code")}
            />
            <div className="dialog-actions">
              <Button onClick={() => setSub(null)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit" busy={addSub.isPending}>
                {t("save")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={confirm}
        danger
        title={t("deactivateDepartmentTitle", { name: d.name })}
        body={t("confirmDeactivate")}
        confirmLabel={t("deactivate")}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void setActive(false, true)}
      />
    </section>
  );
}

// --- branch --------------------------------------------------------------------------------------

type BranchForm = {
  name: string;
  code: string;
  city: string;
  country: string;
  address: string;
  phone: string;
};

export function BranchPage() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const manage = can(me, "organization.branch.manage");
  const browse = moduleOn(me, "people") && can(me, "people.employee.view");
  const reference = useReferenceData();
  const query = useQuery({
    queryKey: ["branch", id],
    queryFn: () => call(branchesGet({ path: { branch_id: id } })),
    retry: false,
  });
  const people = useCount({ branch: id }, browse);
  const head = useQuery({
    queryKey: ["employee", query.data?.head_id],
    queryFn: () => call(employeesGet({ path: { employee_id: query.data?.head_id ?? "" } })),
    enabled: Boolean(query.data?.head_id) && browse,
    retry: false,
  });
  const [form, setForm] = useState<(BranchForm & { head: PersonRef | null }) | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["branch", id] });
    await queryClient.invalidateQueries({ queryKey: ["branches"] });
  };
  const save = useMutation({
    mutationFn: ({ head: chosen, ...rest }: BranchForm & { head: PersonRef | null }) =>
      call(
        branchesUpdate({ path: { branch_id: id }, body: { ...rest, head_id: chosen?.id ?? null } }),
      ),
    onSuccess: async () => {
      setForm(null);
      await refresh();
      toast(t("detailsSaved"));
    },
  });
  async function setActive(active: boolean) {
    setActionError(null);
    try {
      await call(
        active
          ? branchesReactivate({ path: { branch_id: id } })
          : branchesDeactivate({ path: { branch_id: id } }),
      );
      await refresh();
      toast(active ? t("branchReactivated") : t("branchDeactivated"));
    } catch (error) {
      setActionError(error);
    }
  }
  if (query.isPending) return <Loading />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
  if (!query.data) return <ErrorBanner error={query.error} />;
  const b: Branch = query.data;
  const countryName =
    reference.data?.countries.find((c) => c.code === b.country)?.name ?? b.country;
  const tab = params.get("tab") ?? (browse ? "people" : "details");
  const fields = ["name", "code", "city", "address"] as const;

  const details = (
    <SectionCard
      title={t("tabDetails")}
      actions={
        manage && b.can_manage && b.is_active && !form ? (
          <Button
            kind="ghost"
            onClick={() => {
              save.reset();
              setForm({
                name: b.name,
                code: b.code,
                city: b.city,
                country: b.country,
                address: b.address,
                phone: b.phone,
                head: head.data ?? null,
              });
            }}
          >
            {t("editDetails")}
          </Button>
        ) : undefined
      }
    >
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
            {fields.map((key) => (
              <TextField
                key={key}
                label={t(key)}
                value={form[key]}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                error={fieldError(save.error, key)}
              />
            ))}
            <PhoneField
              label={t("phone")}
              value={form.phone}
              defaultCountry={form.country}
              onChange={(value) => setForm((f) => (f ? { ...f, phone: value } : f))}
              error={fieldError(save.error, "phone")}
            />
            <Combobox
              label={t("country")}
              value={form.country}
              onChange={(value) => setForm({ ...form, country: value })}
              options={countryOptions(reference.data)}
              selected={form.country ? { value: form.country, label: form.country } : null}
              placeholder={t("selectCountry")}
              clearable
              error={fieldError(save.error, "country")}
            />
            {browse ? (
              <EmployeePicker
                label={t("branchHeadPicker")}
                value={form.head}
                onChange={(person) => setForm({ ...form, head: person })}
                error={fieldError(save.error, "head_id")}
              />
            ) : null}
          </div>
          <div className="form-actions form-actions-end">
            <Button onClick={() => setForm(null)}>{t("cancel")}</Button>
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      ) : (
        <DetailList
          rows={[
            { label: t("name"), value: b.name },
            { label: t("code"), value: b.code },
            { label: t("address"), value: b.address },
            { label: t("city"), value: b.city },
            { label: t("country"), value: countryName },
            {
              label: t("branchHead"),
              value: head.data ? (
                <Link to={`/employees/${head.data.id}`}>{head.data.full_name}</Link>
              ) : b.head_id ? null : (
                t("noBranchHead")
              ),
            },
            {
              label: t("phone"),
              value: b.phone ? (
                <a href={`tel:${b.phone}`}>
                  {formatPhone(b.phone, callingCountries(reference.data))}
                </a>
              ) : null,
            },
          ]}
        />
      )}
    </SectionCard>
  );

  const tabs = [
    ...(browse
      ? [
          {
            key: "people",
            label: t("tabPeople"),
            panel: (
              <SectionCard title={t("peopleInBranch")} flush>
                <PeopleTable branch={b.id} label={t("tabPeople")} />
              </SectionCard>
            ),
          },
        ]
      : []),
    { key: "details", label: t("tabDetails"), panel: details },
  ];
  return (
    <section className="page" aria-labelledby="page-title">
      <PageHead
        icon={MapPin}
        name={b.name}
        code={b.code}
        active={b.is_active}
        back={{ to: "/branches", label: t("branches") }}
        facts={
          <>
            {browse ? <Chip>{t("peopleCountLabel", { count: people.data ?? 0 })}</Chip> : null}
            {b.city || countryName ? (
              <Chip icon={MapPin}>{[b.city, countryName].filter(Boolean).join(", ")}</Chip>
            ) : null}
            {head.data ? (
              <PersonCell
                name={head.data.full_name}
                seed={head.data.id}
                size={24}
                secondary={t("branchHead")}
              />
            ) : null}
          </>
        }
        actions={
          manage && b.can_manage ? (
            <Menu label={t("moreActions")} trigger={<Ellipsis size={18} aria-hidden="true" />}>
              {b.is_active ? (
                <MenuItem icon={PowerOff} danger onSelect={() => void setActive(false)}>
                  {t("deactivate")}
                </MenuItem>
              ) : (
                <MenuItem icon={Power} onSelect={() => void setActive(true)}>
                  {t("reactivate")}
                </MenuItem>
              )}
            </Menu>
          ) : null
        }
      />
      <ErrorBanner error={actionError} />
      <Tabs
        label={t("departmentTab")}
        tabs={tabs}
        active={tab}
        onChange={(key) => setParams({ tab: key }, { replace: true })}
      />
    </section>
  );
}
