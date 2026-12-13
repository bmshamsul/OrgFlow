import {
  roleAssignmentsCreate,
  roleAssignmentsDelete,
  roleAssignmentsList,
  roleAssignmentTargetsAdd,
  roleAssignmentTargetsRemove,
  rolesList,
  usersActivate,
  usersCreate,
  usersDeactivate,
  usersGet,
  usersLinkEmployee,
  usersList,
  usersResetPassword,
  usersRevokeSessions,
  usersUpdate,
  type RoleAssignment,
} from "@orgflow/api-client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { EffectiveAccess } from "../components/EffectiveAccess";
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

export function UserList() {
  const { me } = useSession();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["users", { q, status, page }],
    queryFn: () =>
      call(usersList({ query: { q: q || undefined, status, page, page_size: PAGE_SIZE } })),
    placeholderData: keepPreviousData,
  });
  return (
    <Page
      title={t("users")}
      actions={
        can(me, "accounts.user.create") ? (
          <Link className="button button-primary" to="/users/new">
            {t("newUser")}
          </Link>
        ) : undefined
      }
    >
      <div className="filters" role="search">
        <Field label={t("search")} value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} />
        <Select
          label={t("status")}
          value={status}
          onChange={(e) => (setStatus(e.target.value), setPage(1))}
          options={[
            { value: "all", label: t("all") },
            { value: "active", label: t("active") },
            { value: "inactive", label: t("inactive") },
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
                <th>{t("email")}</th>
                <th>{t("displayName")}</th>
                <th>{t("linkedEmployee")}</th>
                <th>{t("status")}</th>
                <th>{t("lastLogin")}</th>
              </tr>
            </thead>
            <tbody>
              {query.data?.results.map((u) => (
                <tr key={u.id}>
                  <td>
                    <Link to={`/users/${u.id}`}>{u.email}</Link>
                  </td>
                  <td>{u.display_name}</td>
                  <td>{u.employee?.full_name}</td>
                  <td>{u.is_active ? t("active") : t("inactive")}</td>
                  <td>{u.last_login_at ? new Date(u.last_login_at).toLocaleString() : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={page} pageSize={PAGE_SIZE} count={query.data?.count ?? 0} onPage={setPage} />
        </>
      )}
    </Page>
  );
}

export function UserCreate() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [employee, setEmployee] = useState<PersonRef | null>(null);
  const [created, setCreated] = useState<{ id: string; password: string } | null>(null);
  const create = useMutation({
    mutationFn: () =>
      call(
        usersCreate({
          body: { email, display_name: displayName, employee_id: employee?.id ?? null },
        }),
      ),
    onSuccess: (data) => setCreated({ id: data.user.id, password: data.temporary_password }),
  });
  if (created) {
    return (
      <Page title={t("newUser")}>
        <Notice>{t("temporaryPassword", { password: created.password })}</Notice>
        <Button kind="primary" onClick={() => navigate(`/users/${created.id}`)}>
          {t("close")}
        </Button>
      </Page>
    );
  }
  return (
    <Page title={t("newUser")}>
      <form
        className="card"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <ErrorBanner error={create.error} />
        <Field
          label={t("email")}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldError(create.error, "email")}
        />
        <Field
          label={t("displayName")}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <EmployeePicker label={t("linkedEmployee")} value={employee} onChange={setEmployee} />
        <small className="field-error">{fieldError(create.error, "employee_id")}</small>
        <div className="row-actions">
          <Button kind="primary" type="submit" busy={create.isPending}>
            {t("create")}
          </Button>
          <Link className="button" to="/users">
            {t("cancel")}
          </Link>
        </div>
      </form>
    </Page>
  );
}

function Assignments({ userId, self }: { userId: string; self: boolean }) {
  const { me } = useSession();
  const queryClient = useQueryClient();
  const manage = can(me, "accounts.user.assign_role") && !self;
  const assignments = useQuery({
    queryKey: ["assignments", userId],
    queryFn: () => call(roleAssignmentsList({ query: { user: userId, page_size: 100 } })),
  });
  const roles = useQuery({
    queryKey: ["roles"],
    queryFn: () => call(rolesList({ query: { page_size: 100 } })),
    enabled: manage,
  });
  const departments = useDepartments();
  const branches = useBranches();
  const [roleId, setRoleId] = useState("");
  const [target, setTarget] = useState<{
    assignment: string;
    kind: string;
    id: string;
    descendants: boolean;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["assignments", userId] });
  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      await refresh();
    } catch (caught) {
      setError(caught);
    }
  }
  const names = new Map([
    ...(departments.data ?? []).map((d) => [d.id, d.name] as const),
    ...(branches.data ?? []).map((b) => [b.id, b.name] as const),
  ]);
  return (
    <section className="card" aria-label={t("roleAssignments")}>
      <h2>{t("roleAssignments")}</h2>
      <ErrorBanner error={error} />
      <table>
        <thead>
          <tr>
            <th>{t("role")}</th>
            <th>{t("targets")}</th>
            {manage ? <th>{t("actions")}</th> : null}
          </tr>
        </thead>
        <tbody>
          {(assignments.data?.results ?? []).map((a: RoleAssignment) => (
            <tr key={a.id}>
              <td>
                {a.role.name}{" "}
                {a.role.is_system ? <span className="badge">{t("systemRole")}</span> : null}
              </td>
              <td>
                <ul className="tree">
                  {a.targets.map((tg) => (
                    <li key={tg.id}>
                      {tg.kind}: {names.get(tg.target_id) ?? tg.target_id}
                      {tg.kind === "department" && tg.include_descendants
                        ? ` (${t("includeDescendants")})`
                        : ""}{" "}
                      {manage ? (
                        <Button
                          onClick={() =>
                            void run(() =>
                              call(
                                roleAssignmentTargetsRemove({
                                  path: { assignment_id: a.id, target_id: tg.id },
                                }),
                              ),
                            )
                          }
                        >
                          {t("delete")}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {manage && target?.assignment === a.id ? (
                  <form
                    className="filters"
                    onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      void run(async () => {
                        await call(
                          roleAssignmentTargetsAdd({
                            path: { assignment_id: a.id },
                            body: {
                              targets: [
                                {
                                  kind: target.kind as "department" | "branch",
                                  id: target.id,
                                  include_descendants: target.descendants,
                                },
                              ],
                            },
                          }),
                        );
                        setTarget(null);
                      });
                    }}
                  >
                    <Select
                      label={t("kind")}
                      value={target.kind}
                      onChange={(e) => setTarget({ ...target, kind: e.target.value, id: "" })}
                      options={[
                        { value: "department", label: t("department") },
                        { value: "branch", label: t("branch") },
                      ]}
                    />
                    <Select
                      label={target.kind === "department" ? t("department") : t("branch")}
                      value={target.id}
                      onChange={(e) => setTarget({ ...target, id: e.target.value })}
                      options={[
                        { value: "", label: "—" },
                        ...(target.kind === "department"
                          ? departmentOptions(departments.data)
                          : (branches.data ?? [])
                              .filter((b) => b.is_active)
                              .map((b) => ({ value: b.id, label: b.name }))),
                      ]}
                    />
                    {target.kind === "department" ? (
                      <Checkbox
                        label={t("includeDescendants")}
                        checked={target.descendants}
                        onChange={(e) => setTarget({ ...target, descendants: e.target.checked })}
                      />
                    ) : null}
                    <Button kind="primary" type="submit" disabled={!target.id}>
                      {t("addTarget")}
                    </Button>
                  </form>
                ) : null}
              </td>
              {manage ? (
                <td className="row-actions">
                  <Button
                    onClick={() =>
                      setTarget({ assignment: a.id, kind: "department", id: "", descendants: true })
                    }
                  >
                    {t("addTarget")}
                  </Button>
                  <Button
                    kind="danger"
                    onClick={() =>
                      void run(() => call(roleAssignmentsDelete({ path: { assignment_id: a.id } })))
                    }
                  >
                    {t("delete")}
                  </Button>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      {manage ? (
        <form
          className="filters"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void run(async () => {
              await call(roleAssignmentsCreate({ body: { user_id: userId, role_id: roleId } }));
              setRoleId("");
            });
          }}
        >
          <Select
            label={t("assignRole")}
            value={roleId}
            onChange={(e) => setRoleId(e.target.value)}
            options={[
              { value: "", label: "—" },
              ...(roles.data?.results ?? [])
                .filter((r) => r.is_active)
                .map((r) => ({ value: r.id, label: r.name })),
            ]}
          />
          <Button kind="primary" type="submit" disabled={!roleId}>
            {t("assignRole")}
          </Button>
        </form>
      ) : null}
    </section>
  );
}

export function UserDetail() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["user", id],
    queryFn: () => call(usersGet({ path: { user_id: id } })),
    retry: false,
  });
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [linking, setLinking] = useState(false);
  const [name, setName] = useState<string | null>(null);
  async function run(action: () => Promise<string | null>) {
    setError(null);
    setMessage(null);
    try {
      setMessage(await action());
      await queryClient.invalidateQueries({ queryKey: ["user", id] });
      await queryClient.invalidateQueries({ queryKey: ["users"] });
    } catch (caught) {
      setError(caught);
    }
  }
  if (query.isPending) return <Loading />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
  if (!query.data) return <ErrorBanner error={query.error} />;
  const u = query.data;
  const self = me?.user.id === u.id;
  return (
    <Page
      title={u.email}
      actions={
        <>
          {can(me, "accounts.user.activate") && !self ? (
            <Button
              kind={u.is_active ? "danger" : "secondary"}
              onClick={() =>
                void run(async () => {
                  await call(
                    u.is_active
                      ? usersDeactivate({ path: { user_id: u.id } })
                      : usersActivate({ path: { user_id: u.id } }),
                  );
                  return t("saved");
                })
              }
            >
              {u.is_active ? t("deactivate") : t("reactivate")}
            </Button>
          ) : null}
          {can(me, "accounts.user.reset_password") && !self ? (
            <Button
              onClick={() =>
                void run(async () => {
                  const result = await call(usersResetPassword({ path: { user_id: u.id } }));
                  return t("temporaryPassword", { password: result.temporary_password });
                })
              }
            >
              {t("resetPassword")}
            </Button>
          ) : null}
          {can(me, "accounts.session.revoke") ? (
            <Button
              onClick={() =>
                void run(async () => {
                  const result = await call(usersRevokeSessions({ path: { user_id: u.id } }));
                  return t("revoked", { count: result.revoked_sessions });
                })
              }
            >
              {t("revokeSessions")}
            </Button>
          ) : null}
        </>
      }
    >
      <ErrorBanner error={error} />
      {message ? <Notice>{message}</Notice> : null}
      <dl className="card">
        <dt className="muted">{t("displayName")}</dt>
        <dd>
          {name !== null ? (
            <form
              className="row-actions"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                void run(async () => {
                  await call(
                    usersUpdate({ path: { user_id: u.id }, body: { display_name: name } }),
                  );
                  setName(null);
                  return t("saved");
                });
              }}
            >
              <Field
                label={t("displayName")}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <Button kind="primary" type="submit">
                {t("save")}
              </Button>
              <Button onClick={() => setName(null)}>{t("cancel")}</Button>
            </form>
          ) : (
            <>
              {u.display_name || "—"}{" "}
              {can(me, "accounts.user.update") ? (
                <Button onClick={() => setName(u.display_name)}>{t("edit")}</Button>
              ) : null}
            </>
          )}
        </dd>
        <dt className="muted">{t("status")}</dt>
        <dd>{u.is_active ? t("active") : t("inactive")}</dd>
        <dt className="muted">{t("mustChangePassword")}</dt>
        <dd>{u.must_change_password ? t("yes") : t("no")}</dd>
        <dt className="muted">{t("linkedEmployee")}</dt>
        <dd>
          {u.employee ? `${u.employee.full_name} (${u.employee.employee_code})` : t("none")}{" "}
          {can(me, "accounts.user.link_employee") ? (
            u.employee ? (
              <Button
                onClick={() =>
                  void run(
                    async () => (
                      await call(
                        usersLinkEmployee({ path: { user_id: u.id }, body: { employee_id: null } }),
                      ),
                      t("saved")
                    ),
                  )
                }
              >
                {t("unlink")}
              </Button>
            ) : (
              <Button onClick={() => setLinking(true)}>{t("link")}</Button>
            )
          ) : null}
        </dd>
      </dl>
      {linking ? (
        <div className="card">
          <EmployeePicker
            label={t("linkedEmployee")}
            value={null}
            onChange={(employee) => {
              setLinking(false);
              if (employee)
                void run(
                  async () => (
                    await call(
                      usersLinkEmployee({
                        path: { user_id: u.id },
                        body: { employee_id: employee.id },
                      }),
                    ),
                    t("saved")
                  ),
                );
            }}
          />
        </div>
      ) : null}
      <Assignments userId={u.id} self={self} />
      {can(me, "accounts.role.view") ? <EffectiveAccess userId={u.id} /> : null}
    </Page>
  );
}
