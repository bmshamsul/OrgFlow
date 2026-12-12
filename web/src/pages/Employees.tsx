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
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import {
  Button,
  Checkbox,
  ErrorBanner,
  Field,
  Loading,
  Notice,
  Page,
  Pager,
  Select,
  fieldError,
} from "../components/ui";
import { departmentOptions, useBranches, useDepartments } from "../data";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 25;

export function EmployeeList() {
  const { me } = useSession();
  const departments = useDepartments();
  const branches = useBranches();
  const [q, setQ] = useState("");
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
  return (
    <Page
      title={t("employees")}
      actions={
        can(me, "people.employee.create") ? (
          <Link className="button button-primary" to="/employees/new">
            {t("newEmployee")}
          </Link>
        ) : undefined
      }
    >
      <div className="filters" role="search">
        <Field
          label={t("search")}
          placeholder={t("searchEmployees")}
          value={q}
          onChange={(e) => reset(() => setQ(e.target.value))}
        />
        <Select
          label={t("department")}
          value={department}
          onChange={(e) => reset(() => setDepartment(e.target.value))}
          options={[
            { value: "", label: t("anyDepartment") },
            ...departmentOptions(departments.data),
          ]}
        />
        <Checkbox
          label={t("includeSubDepartments")}
          checked={subDepartments}
          onChange={(e) => reset(() => setSubDepartments(e.target.checked))}
        />
        <Select
          label={t("branch")}
          value={branch}
          onChange={(e) => reset(() => setBranch(e.target.value))}
          options={[
            { value: "", label: t("anyBranch") },
            ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        <Select
          label={t("status")}
          value={status}
          onChange={(e) => reset(() => setStatus(e.target.value))}
          options={[
            { value: "active", label: t("active") },
            { value: "inactive", label: t("inactive") },
            { value: "all", label: t("all") },
          ]}
        />
      </div>
      <ErrorBanner error={query.error} />
      {query.isPending ? (
        <Loading />
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>{t("name")}</th>
                <th>{t("employeeCode")}</th>
                <th>{t("jobTitle")}</th>
                <th>{t("department")}</th>
                <th>{t("branch")}</th>
                <th>{t("manager")}</th>
                <th>{t("status")}</th>
              </tr>
            </thead>
            <tbody>
              {query.data?.results.map((e) => (
                <tr key={e.id}>
                  <td>
                    <Link to={`/employees/${e.id}`}>{e.full_name}</Link>
                  </td>
                  <td>{e.employee_code}</td>
                  <td>{e.job_title}</td>
                  <td>{e.department?.name}</td>
                  <td>{e.branch?.name}</td>
                  <td>{e.manager?.full_name}</td>
                  <td>{e.status === "active" ? t("active") : t("inactive")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {query.data?.results.length ? null : <p className="muted">{t("noResults")}</p>}
          <Pager page={page} pageSize={PAGE_SIZE} count={query.data?.count ?? 0} onPage={setPage} />
        </>
      )}
    </Page>
  );
}

type ProfileForm = {
  employee_code: string;
  first_name: string;
  last_name: string;
  job_title: string;
  work_email: string;
  work_phone: string;
  joined_on: string;
};
const PROFILE_KEYS = [
  "employee_code",
  "first_name",
  "last_name",
  "job_title",
  "work_email",
  "work_phone",
  "joined_on",
] as const;
const PROFILE_LABELS = {
  employee_code: "employeeCode",
  first_name: "firstName",
  last_name: "lastName",
  job_title: "jobTitle",
  work_email: "workEmail",
  work_phone: "workPhone",
  joined_on: "joinedOn",
} as const;

function ProfileFields({
  form,
  setForm,
  error,
}: {
  form: ProfileForm;
  setForm: (f: ProfileForm) => void;
  error: unknown;
}) {
  return (
    <div className="grid">
      {PROFILE_KEYS.map((key) => (
        <Field
          key={key}
          label={t(PROFILE_LABELS[key])}
          type={key === "joined_on" ? "date" : key === "work_email" ? "email" : "text"}
          value={form[key]}
          onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          error={fieldError(error, key)}
        />
      ))}
    </div>
  );
}

export function EmployeeCreate() {
  const navigate = useNavigate();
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
    onSuccess: (employee) => navigate(`/employees/${employee.id}`),
  });
  return (
    <Page title={t("newEmployee")}>
      <form
        className="card"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <ErrorBanner error={create.error} />
        <ProfileFields form={form} setForm={setForm} error={create.error} />
        <div className="grid">
          <Select
            label={t("department")}
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            options={[{ value: "", label: "—" }, ...departmentOptions(departments.data)]}
            error={fieldError(create.error, "department_id")}
          />
          <Select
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
        </div>
        <EmployeePicker label={t("manager")} value={manager} onChange={setManager} />
        <div className="row-actions">
          <Button kind="primary" type="submit" busy={create.isPending}>
            {t("create")}
          </Button>
          <Link className="button" to="/employees">
            {t("cancel")}
          </Link>
        </div>
      </form>
    </Page>
  );
}

export function EmployeeDetail() {
  const { id = "" } = useParams();
  const { me } = useSession();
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
  const done = async (data: Employee) => {
    queryClient.setQueryData(["employee", id], data);
    await queryClient.invalidateQueries({ queryKey: ["employees"] });
  };
  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      call(employeesUpdate({ path: { employee_id: id }, body })),
    onSuccess: async (data) => {
      setEdit(null);
      setManager(undefined);
      await done(data);
    },
  });
  const move = useMutation({
    mutationFn: (body: { department_id?: string; branch_id?: string }) =>
      call(employeesTransfer({ path: { employee_id: id }, body })),
    onSuccess: async (data) => {
      setTransfer(null);
      await done(data);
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
      await done(data);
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
  const rows: [string, string | null | undefined][] = [
    [t("employeeCode"), e.employee_code],
    [t("jobTitle"), e.job_title],
    [t("department"), e.department?.name],
    [t("branch"), e.branch?.name],
    [t("manager"), e.manager?.full_name],
    [t("workEmail"), e.work_email],
    [t("workPhone"), e.work_phone],
    [t("joinedOn"), e.joined_on],
    [t("leftOn"), e.left_on],
    [t("status"), active ? t("active") : t("inactive")],
  ];
  return (
    <Page
      title={e.full_name}
      actions={
        <>
          {active && can(me, "people.employee.update") && !edit ? (
            <Button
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
          {active && can(me, "people.employee.transfer") && !transfer ? (
            <Button
              onClick={() =>
                setTransfer({ department: e.department?.id ?? "", branch: e.branch?.id ?? "" })
              }
            >
              {t("transfer")}
            </Button>
          ) : null}
          {can(me, "people.employee.deactivate") ? (
            <Button
              kind={active ? "danger" : "secondary"}
              busy={status.isPending}
              onClick={() => status.mutate(!active)}
            >
              {active ? t("deactivate") : t("reactivate")}
            </Button>
          ) : null}
        </>
      }
    >
      <ErrorBanner error={status.error ?? update.error ?? move.error} />
      {askReplacement ? (
        <div className="card">
          <EmployeePicker
            label={t("replacementManager")}
            value={replacement}
            onChange={setReplacement}
            exclude={e.id}
          />
          <Button kind="danger" disabled={!replacement} onClick={() => status.mutate(false)}>
            {t("deactivate")}
          </Button>
        </div>
      ) : null}
      {edit ? (
        <form
          className="card"
          noValidate
          onSubmit={(ev: FormEvent) => {
            ev.preventDefault();
            const body: Record<string, unknown> = { ...edit, joined_on: edit.joined_on || null };
            if (manager !== undefined) body.manager_id = manager?.id ?? null;
            update.mutate(body);
          }}
        >
          <ProfileFields form={edit} setForm={setEdit} error={update.error} />
          <EmployeePicker
            label={t("manager")}
            value={manager === undefined ? (e.manager ?? null) : manager}
            onChange={setManager}
            exclude={e.id}
          />
          <div className="row-actions">
            <Button kind="primary" type="submit" busy={update.isPending}>
              {t("save")}
            </Button>
            <Button onClick={() => setEdit(null)}>{t("cancel")}</Button>
          </div>
        </form>
      ) : null}
      {transfer ? (
        <form
          className="card"
          onSubmit={(ev: FormEvent) => {
            ev.preventDefault();
            move.mutate({
              department_id:
                transfer.department !== e.department?.id ? transfer.department : undefined,
              branch_id: transfer.branch !== e.branch?.id ? transfer.branch : undefined,
            });
          }}
        >
          <div className="grid">
            <Select
              label={t("department")}
              value={transfer.department}
              onChange={(ev) => setTransfer({ ...transfer, department: ev.target.value })}
              options={departmentOptions(departments.data)}
            />
            <Select
              label={t("branch")}
              value={transfer.branch}
              onChange={(ev) => setTransfer({ ...transfer, branch: ev.target.value })}
              options={(branches.data ?? [])
                .filter((b) => b.is_active)
                .map((b) => ({ value: b.id, label: b.name }))}
            />
          </div>
          <div className="row-actions">
            <Button kind="primary" type="submit" busy={move.isPending}>
              {t("transfer")}
            </Button>
            <Button onClick={() => setTransfer(null)}>{t("cancel")}</Button>
          </div>
        </form>
      ) : null}
      {update.isSuccess || move.isSuccess ? <Notice>{t("saved")}</Notice> : null}
      <dl className="card">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="muted">{label}</dt>
            <dd>{value || "—"}</dd>
          </div>
        ))}
        {e.user_id ? (
          <div>
            <dt className="muted">{t("users")}</dt>
            <dd>
              <Link to={`/users/${e.user_id}`}>{t("users")}</Link>
            </dd>
          </div>
        ) : null}
      </dl>
    </Page>
  );
}
