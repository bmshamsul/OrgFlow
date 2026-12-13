import {
  employeesCreate,
  employeesDeactivate,
  employeesGet,
  employeesList,
  employeesReactivate,
  employeesTransfer,
  employeesUpdate,
  type Employee,
} from "@orgflow/api-client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  Building2,
  CalendarDays,
  ChevronLeft,
  Ellipsis,
  Mail,
  MapPin,
  Network,
  Pencil,
  Phone,
  UserCheck,
  UserCog,
  UserPlus,
  UserRoundCheck,
  UserX,
  Users,
  UsersRound,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { ApiError, call } from "../api";
import { Avatar, PersonCell } from "../components/Avatar";
import { ConfirmDialog } from "../components/Dialog";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import { Menu, MenuItem } from "../components/Menu";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  ButtonLink,
  Checkbox,
  Chip,
  DetailList,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SearchField,
  Segmented,
  SectionCard,
  SelectField,
  SkeletonRows,
  TableWrap,
  TextField,
  fieldError,
  rowOpener,
} from "../components/ui";
import { departmentOptions, useBranches, useDepartments } from "../data";
import { formatDate } from "../format";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 25;

export function EmployeeList() {
  const { me } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const departments = useDepartments();
  const branches = useBranches();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [department, setDepartment] = useState("");
  const [subDepartments, setSubDepartments] = useState(false);
  const [branch, setBranch] = useState("");
  const [status, setStatus] = useState("active");
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["employees", { q, department, subDepartments, branch, status, page }],
    queryFn: () =>
      call(
        employeesList({
          query: {
            q: q || undefined,
            department: department || undefined,
            include_sub_departments: department && subDepartments ? true : undefined,
            branch: branch || undefined,
            status,
            page,
            page_size: PAGE_SIZE,
          },
        }),
      ),
    placeholderData: keepPreviousData,
  });
  const reset = (apply: () => void) => {
    apply();
    setPage(1);
  };
  const filtered = Boolean(q || department || branch || status !== "active");
  const rows = query.data?.results ?? [];
  return (
    <Page
      title={t("people")}
      description={t("peopleDescription")}
      actions={
        can(me, "people.employee.create") ? (
          <ButtonLink kind="primary" icon={UserPlus} to="/employees/new">
            {t("newEmployee")}
          </ButtonLink>
        ) : undefined
      }
    >
      <SectionCard flush>
        <div className="toolbar" role="search">
          <SearchField
            label={t("search")}
            placeholder={t("searchEmployees")}
            value={q}
            onChange={(e) => reset(() => setQ(e.target.value))}
          />
          <FilterSelect
            label={t("department")}
            value={department}
            onChange={(e) => reset(() => setDepartment(e.target.value))}
            options={[
              { value: "", label: t("anyDepartment") },
              ...departmentOptions(departments.data),
            ]}
          />
          <FilterSelect
            label={t("branch")}
            value={branch}
            onChange={(e) => reset(() => setBranch(e.target.value))}
            options={[
              { value: "", label: t("anyBranch") },
              ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
            ]}
          />
          <Segmented
            label={t("status")}
            name="status"
            value={status}
            onChange={(value) => reset(() => setStatus(value))}
            options={[
              { value: "active", label: t("active") },
              { value: "inactive", label: t("inactive") },
              { value: "all", label: t("all") },
            ]}
          />
          {department ? (
            <Checkbox
              label={t("includeSubDepartments")}
              checked={subDepartments}
              onChange={(e) => reset(() => setSubDepartments(e.target.checked))}
            />
          ) : null}
          <p className="toolbar-count" role="status">
            {query.data ? t("peopleCount", { count: query.data.count }) : ""}
          </p>
        </div>
        <ErrorBanner error={query.error} />
        <TableWrap label={t("people")}>
          <table className="data-table table-clickable">
            <thead>
              <tr>
                <th scope="col">{t("person")}</th>
                <th scope="col">{t("jobTitle")}</th>
                <th scope="col">{t("department")}</th>
                <th scope="col">{t("branch")}</th>
                <th scope="col">{t("manager")}</th>
                <th scope="col">{t("status")}</th>
              </tr>
            </thead>
            <tbody>
              {query.isPending ? <SkeletonRows columns={6} /> : null}
              {rows.map((e) => (
                <tr key={e.id} onClick={rowOpener(() => navigate(`/employees/${e.id}`))}>
                  <td>
                    <PersonCell
                      name={e.full_name}
                      seed={e.id}
                      size={40}
                      secondary={e.work_email}
                      link={<Link to={`/employees/${e.id}`}>{e.full_name}</Link>}
                    />
                  </td>
                  <td>{e.job_title || <span className="muted">—</span>}</td>
                  <td>
                    {e.department ? (
                      <Chip>{e.department.name}</Chip>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>{e.branch?.name ?? <span className="muted">—</span>}</td>
                  <td>
                    {e.manager ? (
                      <span className="person person-inline">
                        <Avatar name={e.manager.full_name} seed={e.manager.id} size={24} />
                        {e.manager.full_name}
                      </span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    <ActivePill active={e.status === "active"} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!query.isPending && rows.length === 0 ? (
            <EmptyState
              icon={Users}
              title={t("noResults")}
              body={filtered ? t("peopleEmptyFiltered") : t("peopleEmpty")}
              action={
                !filtered && can(me, "people.employee.create") ? (
                  <ButtonLink kind="primary" icon={UserPlus} to="/employees/new">
                    {t("newEmployee")}
                  </ButtonLink>
                ) : undefined
              }
            />
          ) : null}
        </TableWrap>
        {rows.length > 0 ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={query.data?.count ?? 0} onPage={setPage} />
        ) : null}
      </SectionCard>
    </Page>
  );
}

// --- forms ---------------------------------------------------------------------------------------

type ProfileForm = {
  employee_code: string;
  first_name: string;
  last_name: string;
  job_title: string;
  work_email: string;
  work_phone: string;
  joined_on: string;
};
const PROFILE_LABELS = {
  employee_code: "employeeCode",
  first_name: "firstName",
  last_name: "lastName",
  job_title: "jobTitle",
  work_email: "workEmail",
  work_phone: "workPhone",
  joined_on: "joinedOn",
} as const;

function profileField(
  key: keyof ProfileForm,
  form: ProfileForm,
  setForm: (f: ProfileForm) => void,
  error: unknown,
) {
  return (
    <TextField
      key={key}
      label={t(PROFILE_LABELS[key])}
      type={key === "joined_on" ? "date" : key === "work_email" ? "email" : "text"}
      value={form[key]}
      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      error={fieldError(error, key)}
    />
  );
}

export function EmployeeCreate() {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const departments = useDepartments();
  const branches = useBranches();
  const [form, setForm] = useState<ProfileForm>({
    employee_code: "",
    first_name: "",
    last_name: "",
    job_title: "",
    work_email: "",
    work_phone: "",
    joined_on: "",
  });
  const [department, setDepartment] = useState("");
  const [branch, setBranch] = useState("");
  const [manager, setManager] = useState<PersonRef | null>(null);
  const create = useMutation({
    mutationFn: () =>
      call(
        employeesCreate({
          body: {
            ...form,
            joined_on: form.joined_on || null,
            department_id: department,
            branch_id: branch,
            manager_id: manager?.id ?? null,
          },
        }),
      ),
    onSuccess: async (employee) => {
      await queryClient.invalidateQueries({ queryKey: ["employees"] });
      await queryClient.invalidateQueries({ queryKey: ["employees-all"] });
      toast(t("employeeCreated"));
      navigate(`/employees/${employee.id}`);
    },
  });
  const field = (key: keyof ProfileForm) => profileField(key, form, setForm, create.error);
  return (
    <Page
      title={t("newEmployee")}
      description={t("newEmployeeDescription")}
      back={{ to: "/employees", label: t("people") }}
    >
      <form
        noValidate
        className="form-sections"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <ErrorBanner error={create.error} />
        <SectionCard title={t("sectionPersonal")}>
          <div className="form-grid">
            {field("first_name")}
            {field("last_name")}
            {field("work_email")}
            {field("work_phone")}
          </div>
        </SectionCard>
        <SectionCard title={t("sectionWork")}>
          <div className="form-grid">
            {field("employee_code")}
            {field("job_title")}
            {field("joined_on")}
          </div>
        </SectionCard>
        <SectionCard title={t("sectionPlacement")}>
          <div className="form-grid">
            <SelectField
              label={t("department")}
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              options={[{ value: "", label: "—" }, ...departmentOptions(departments.data)]}
              error={fieldError(create.error, "department_id")}
            />
            <SelectField
              label={t("branch")}
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              options={[
                { value: "", label: "—" },
                ...(branches.data ?? [])
                  .filter((b) => b.is_active)
                  .map((b) => ({ value: b.id, label: b.name })),
              ]}
              error={fieldError(create.error, "branch_id")}
            />
            <EmployeePicker
              label={t("manager")}
              value={manager}
              onChange={setManager}
              error={fieldError(create.error, "manager_id")}
            />
          </div>
        </SectionCard>
        <div className="form-actions form-actions-end">
          <ButtonLink to="/employees">{t("cancel")}</ButtonLink>
          <Button kind="primary" type="submit" icon={UserPlus} busy={create.isPending}>
            {t("create")}
          </Button>
        </div>
      </form>
    </Page>
  );
}

// --- profile -------------------------------------------------------------------------------------

function DirectReports({ id }: { id: string }) {
  const reports = useQuery({
    queryKey: ["employees", { manager: id }],
    queryFn: () => call(employeesList({ query: { manager: id, page_size: 50 } })),
    retry: false,
  });
  const rows = reports.data?.results ?? [];
  if (reports.isPending || reports.isError) return null;
  return (
    <div className="subsection">
      <h3 className="subsection-title">
        <UsersRound size={16} aria-hidden="true" />
        {t("directReports")} <span className="muted">({reports.data?.count ?? 0})</span>
      </h3>
      {rows.length === 0 ? (
        <p className="muted">{t("noDirectReports")}</p>
      ) : (
        <ul className="list">
          {rows.map((r) => (
            <li key={r.id}>
              <PersonCell
                name={r.full_name}
                seed={r.id}
                secondary={r.job_title}
                link={<Link to={`/employees/${r.id}`}>{r.full_name}</Link>}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function EmployeeDetail() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const departments = useDepartments();
  const branches = useBranches();
  const query = useQuery({
    queryKey: ["employee", id],
    queryFn: () => call(employeesGet({ path: { employee_id: id } })),
    retry: false,
  });
  const [edit, setEdit] = useState<ProfileForm | null>(null);
  const [manager, setManager] = useState<PersonRef | null | undefined>(undefined);
  const [transfer, setTransfer] = useState<{ department: string; branch: string } | null>(null);
  const [replacement, setReplacement] = useState<PersonRef | null>(null);
  const [askReplacement, setAskReplacement] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const done = async (data: Employee) => {
    queryClient.setQueryData(["employee", id], data);
    await queryClient.invalidateQueries({ queryKey: ["employees"] });
    await queryClient.invalidateQueries({ queryKey: ["employees-all"] });
  };
  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      call(employeesUpdate({ path: { employee_id: id }, body })),
    onSuccess: async (data) => {
      setEdit(null);
      setManager(undefined);
      await done(data);
      toast(t("employeeSaved"));
    },
  });
  const move = useMutation({
    mutationFn: (body: { department_id?: string; branch_id?: string }) =>
      call(employeesTransfer({ path: { employee_id: id }, body })),
    onSuccess: async (data) => {
      setTransfer(null);
      await done(data);
      toast(t("employeeTransferred"));
    },
  });
  const status = useMutation({
    mutationFn: (active: boolean) =>
      call(
        active
          ? employeesReactivate({ path: { employee_id: id } })
          : employeesDeactivate({
              path: { employee_id: id },
              body: { replacement_manager_id: replacement?.id ?? null },
            }),
      ),
    onSuccess: async (data) => {
      setAskReplacement(false);
      setConfirming(false);
      setReplacement(null);
      await done(data);
      toast(data.status === "active" ? t("employeeReactivated") : t("employeeDeactivated"));
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "DEPENDENCY_VIOLATION")
        setAskReplacement(true);
    },
  });

  if (query.isPending) return <Loading />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
  if (!query.data) return <ErrorBanner error={query.error} />;
  const e = query.data;
  const active = e.status === "active";
  const canEdit = active && can(me, "people.employee.update") && !edit;
  const canTransfer = active && can(me, "people.employee.transfer") && !transfer;
  const canStatus = can(me, "people.employee.deactivate");
  return (
    <section className="page" aria-labelledby="page-title">
      <Link className="back-link" to="/employees">
        <ChevronLeft size={16} aria-hidden="true" />
        {t("people")}
      </Link>
      <div className="card profile-card">
        <div className="profile-header">
          <Avatar name={e.full_name} seed={e.id} size={80} />
          <div className="profile-heading">
            <h1 id="page-title" className="profile-name">
              {e.full_name}
            </h1>
            <p className="profile-sub">{e.job_title || t("noJobTitle")}</p>
            <div className="chip-row">
              {e.department ? <Chip icon={Network}>{e.department.name}</Chip> : null}
              {e.branch ? <Chip icon={MapPin}>{e.branch.name}</Chip> : null}
              <ActivePill active={active} />
            </div>
          </div>
          <div className="page-actions">
            {canEdit ? (
              <Button
                icon={Pencil}
                onClick={() =>
                  setEdit({
                    employee_code: e.employee_code,
                    first_name: e.first_name,
                    last_name: e.last_name,
                    job_title: e.job_title,
                    work_email: e.work_email,
                    work_phone: e.work_phone,
                    joined_on: e.joined_on ?? "",
                  })
                }
              >
                {t("edit")}
              </Button>
            ) : null}
            {canTransfer ? (
              <Button
                icon={ArrowLeftRight}
                onClick={() =>
                  setTransfer({ department: e.department?.id ?? "", branch: e.branch?.id ?? "" })
                }
              >
                {t("transfer")}
              </Button>
            ) : null}
            {canStatus ? (
              <Menu label={t("moreActions")} trigger={<Ellipsis size={18} aria-hidden="true" />}>
                {active ? (
                  <MenuItem icon={UserX} danger onSelect={() => setConfirming(true)}>
                    {t("deactivate")}
                  </MenuItem>
                ) : (
                  <MenuItem icon={UserCheck} onSelect={() => status.mutate(true)}>
                    {t("reactivate")}
                  </MenuItem>
                )}
              </Menu>
            ) : null}
          </div>
        </div>
      </div>
      <ErrorBanner error={update.error ?? move.error ?? (askReplacement ? null : status.error)} />
      {edit ? (
        <SectionCard title={t("editEmployee")}>
          <form
            noValidate
            className="form-stack"
            onSubmit={(ev: FormEvent) => {
              ev.preventDefault();
              const body: Record<string, unknown> = { ...edit, joined_on: edit.joined_on || null };
              if (manager !== undefined) body.manager_id = manager?.id ?? null;
              update.mutate(body);
            }}
          >
            <div className="form-grid">
              {(Object.keys(PROFILE_LABELS) as (keyof ProfileForm)[]).map((key) =>
                profileField(key, edit, setEdit, update.error),
              )}
              <EmployeePicker
                label={t("manager")}
                value={manager === undefined ? (e.manager ?? null) : manager}
                onChange={setManager}
                exclude={e.id}
              />
            </div>
            <div className="form-actions form-actions-end">
              <Button
                onClick={() => {
                  setEdit(null);
                  setManager(undefined);
                }}
              >
                {t("cancel")}
              </Button>
              <Button kind="primary" type="submit" busy={update.isPending}>
                {t("save")}
              </Button>
            </div>
          </form>
        </SectionCard>
      ) : null}
      {transfer ? (
        <SectionCard title={t("transfer")} description={t("transferHelp")}>
          <form
            className="form-stack"
            onSubmit={(ev: FormEvent) => {
              ev.preventDefault();
              move.mutate({
                department_id:
                  transfer.department !== e.department?.id ? transfer.department : undefined,
                branch_id: transfer.branch !== e.branch?.id ? transfer.branch : undefined,
              });
            }}
          >
            <div className="form-grid">
              <SelectField
                label={t("department")}
                value={transfer.department}
                onChange={(ev) => setTransfer({ ...transfer, department: ev.target.value })}
                options={departmentOptions(departments.data)}
              />
              <SelectField
                label={t("branch")}
                value={transfer.branch}
                onChange={(ev) => setTransfer({ ...transfer, branch: ev.target.value })}
                options={(branches.data ?? [])
                  .filter((b) => b.is_active)
                  .map((b) => ({ value: b.id, label: b.name }))}
              />
            </div>
            <div className="form-actions form-actions-end">
              <Button onClick={() => setTransfer(null)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit" icon={ArrowLeftRight} busy={move.isPending}>
                {t("transfer")}
              </Button>
            </div>
          </form>
        </SectionCard>
      ) : null}
      <div className="grid-2 grid-2-wide">
        <SectionCard title={t("workDetails")}>
          <DetailList
            rows={[
              { label: t("employeeCode"), value: e.employee_code, icon: UserRoundCheck },
              { label: t("jobTitle"), value: e.job_title, icon: Building2 },
              { label: t("department"), value: e.department?.name, icon: Network },
              { label: t("branch"), value: e.branch?.name, icon: MapPin },
              {
                label: t("workEmail"),
                value: e.work_email ? <a href={`mailto:${e.work_email}`}>{e.work_email}</a> : null,
                icon: Mail,
              },
              {
                label: t("workPhone"),
                value: e.work_phone ? <a href={`tel:${e.work_phone}`}>{e.work_phone}</a> : null,
                icon: Phone,
              },
              {
                label: t("joinedOn"),
                value: e.joined_on ? formatDate(e.joined_on) : null,
                icon: CalendarDays,
              },
              ...(e.left_on
                ? [{ label: t("leftOn"), value: formatDate(e.left_on), icon: CalendarDays }]
                : []),
            ]}
          />
        </SectionCard>
        <SectionCard title={t("reportingLine")}>
          <div className="subsection">
            <h3 className="subsection-title">
              <UserRoundCheck size={16} aria-hidden="true" />
              {t("reportsTo")}
            </h3>
            {e.manager ? (
              <PersonCell
                name={e.manager.full_name}
                seed={e.manager.id}
                secondary={e.manager.employee_code}
                link={<Link to={`/employees/${e.manager.id}`}>{e.manager.full_name}</Link>}
              />
            ) : (
              <p className="muted">{t("noManager")}</p>
            )}
          </div>
          <DirectReports id={e.id} />
          {e.user_id ? (
            <div className="subsection">
              <h3 className="subsection-title">
                <UserCog size={16} aria-hidden="true" />
                {t("linkedAccount")}
              </h3>
              <Link to={`/users/${e.user_id}`}>{t("openAccount")}</Link>
            </div>
          ) : null}
        </SectionCard>
      </div>
      <ConfirmDialog
        open={confirming}
        danger
        title={t("deactivateEmployeeTitle", { name: e.full_name })}
        body={askReplacement ? t("replacementManagerBody") : t("deactivateEmployeeBody")}
        confirmLabel={t("deactivate")}
        busy={status.isPending}
        error={<ErrorBanner error={askReplacement ? null : status.error} />}
        onCancel={() => {
          setConfirming(false);
          setAskReplacement(false);
          setReplacement(null);
        }}
        onConfirm={() => {
          if (askReplacement && !replacement) return;
          status.mutate(false);
        }}
      >
        {askReplacement ? (
          <EmployeePicker
            label={t("replacementManager")}
            value={replacement}
            onChange={setReplacement}
            exclude={e.id}
          />
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
