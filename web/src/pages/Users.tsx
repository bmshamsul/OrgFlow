import { useQueryPage, useQuerySearch, useQueryState } from "../queryState";
import {
  roleAssignmentsCreate,
  roleAssignmentsDelete,
  roleAssignmentsList,
  roleAssignmentTargetsAdd,
  roleAssignmentTargetsRemove,
  usersActivate,
  usersCreate,
  usersDeactivate,
  usersGet,
  usersLinkEmployee,
  usersList,
  usersResetPassword,
  usersTwoStepReset,
  usersRevokeSessions,
  usersUpdate,
  type RoleAssignment,
} from "@orgflow/api-client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  Ellipsis,
  KeyRound,
  ShieldOff,
  Link2,
  LogOut,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Unlink,
  UserCog,
  UserPlus,
  UserX,
  UserCheck,
  X,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { Avatar, PersonCell } from "../components/Avatar";
import { ConfirmDialog } from "../components/Dialog";
import {
  AssignLimit,
  initialLimit,
  noLimit,
  targetsOf,
  type Limit,
} from "../components/AssignLimit";
import { Combobox } from "../components/Combobox";
import { EffectiveAccess } from "../components/EffectiveAccess";
import { FullAccess } from "../components/FullAccess";
import { OneTimePassword } from "../components/OneTimePassword";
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
  Loading,
  Page,
  Pager,
  RelativeTime,
  SearchField,
  Segmented,
  SectionCard,
  SkeletonRows,
  StatusPill,
  TableWrap,
  TextField,
  fieldError,
  rowOpener,
} from "../components/ui";
import {
  branchOptions,
  departmentComboOptions,
  roleOptions,
  useBranches,
  useDepartments,
  useRoles,
  useSensitiveLevels,
} from "../data";
import { formatDateTime } from "../format";
import { OWNER_KEY, can, isOwner } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";
import { FormProblem, useFormGuard } from "../components/formFocus";

const PAGE_SIZE = 25;

const accountName = (u: { display_name: string; email: string }) => u.display_name || u.email;

export function UserList() {
  const { me } = useSession();
  const navigate = useNavigate();
  const [q, setQ] = useQuerySearch("q");
  const [status, setStatus] = useQueryState("status", "all");
  const [page, setPage] = useQueryPage();
  const query = useQuery({
    queryKey: ["users", { q, status, page }],
    queryFn: () =>
      call(usersList({ query: { q: q || undefined, status, page, page_size: PAGE_SIZE } })),
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.results ?? [];
  return (
    <Page
      title={t("users")}
      description={t("usersDescription")}
      actions={
        can(me, "accounts.user.create") ? (
          <ButtonLink kind="primary" icon={UserPlus} to="/users/new">
            {t("newUser")}
          </ButtonLink>
        ) : undefined
      }
    >
      <SectionCard flush>
        <div className="toolbar" role="search">
          <SearchField
            label={t("search")}
            placeholder={t("searchUsers")}
            value={q}
            onChange={(e) => (setQ(e.target.value), setPage(1))}
          />
          <Segmented
            label={t("status")}
            name="user-status"
            value={status}
            onChange={(value) => (setStatus(value), setPage(1))}
            options={[
              { value: "all", label: t("all") },
              { value: "active", label: t("active") },
              { value: "inactive", label: t("inactive") },
            ]}
          />
          <p className="toolbar-count" role="status">
            {query.data ? t("usersCount", { count: query.data.count }) : ""}
          </p>
        </div>
        <ErrorBanner error={query.error} />
        <TableWrap label={t("users")}>
          <table className="data-table table-clickable">
            <thead>
              <tr>
                <th scope="col">{t("accountLabel")}</th>
                <th scope="col">{t("linkedEmployee")}</th>
                <th scope="col">{t("status")}</th>
                <th scope="col">{t("lastLogin")}</th>
              </tr>
            </thead>
            <tbody>
              {query.isPending ? <SkeletonRows columns={4} /> : null}
              {rows.map((u) => (
                <tr key={u.id} onClick={rowOpener(() => navigate(`/users/${u.id}`))}>
                  <td>
                    <Link className="person-link" to={`/users/${u.id}`}>
                      <PersonCell
                        name={accountName(u)}
                        seed={u.id}
                        size={40}
                        secondary={u.display_name ? u.email : undefined}
                      />
                    </Link>
                  </td>
                  <td>
                    {u.employee ? (
                      <span className="person person-inline">
                        <Avatar name={u.employee.full_name} seed={u.employee.id} size={24} />
                        {u.employee.full_name}
                      </span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    <ActivePill active={u.is_active} />
                  </td>
                  <td>
                    {u.last_login_at ? (
                      <RelativeTime value={u.last_login_at} />
                    ) : (
                      <span className="muted">{t("neverSignedIn")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!query.isPending && rows.length === 0 ? (
            <EmptyState icon={UserCog} title={t("noResults")} body={t("usersEmpty")} />
          ) : null}
        </TableWrap>
        {rows.length > 0 ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={query.data?.count ?? 0} onPage={setPage} />
        ) : null}
      </SectionCard>
    </Page>
  );
}

export function UserCreate() {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [employee, setEmployee] = useState<PersonRef | null>(null);
  const [created, setCreated] = useState<{ id: string; password: string; email: string } | null>(
    null,
  );
  const create = useMutation({
    mutationFn: () =>
      call(
        usersCreate({
          body: { email, display_name: displayName, employee_id: employee?.id ?? null },
        }),
      ),
    onSuccess: async (data) => {
      setCreated({ id: data.user.id, password: data.temporary_password, email: data.user.email });
      await queryClient.invalidateQueries({ queryKey: ["users"] });
      toast(t("userCreated"));
    },
  });
  if (created) {
    return (
      <Page
        title={t("userCreatedTitle")}
        description={t("userCreatedBody", { email: created.email })}
      >
        <SectionCard>
          <OneTimePassword
            password={created.password}
            email={created.email}
            title={t("oneTimePassword")}
          />
          <div className="form-actions form-actions-end">
            <Button kind="primary" onClick={() => navigate(`/users/${created.id}`)}>
              {t("close")}
            </Button>
          </div>
        </SectionCard>
      </Page>
    );
  }
  return (
    <Page
      title={t("newUser")}
      description={t("newUserDescription")}
      back={{ to: "/users", label: t("users") }}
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
        <SectionCard title={t("accountLabel")} description={t("newUserHelp")}>
          <div className="form-grid">
            <TextField
              label={t("email")}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={fieldError(create.error, "email")}
            />
            <TextField
              label={t("displayName")}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
            <EmployeePicker
              label={t("linkedEmployee")}
              value={employee}
              onChange={setEmployee}
              error={fieldError(create.error, "employee_id")}
            />
          </div>
        </SectionCard>
        <div className="form-actions form-actions-end">
          <ButtonLink to="/users">{t("cancel")}</ButtonLink>
          <Button kind="primary" type="submit" icon={UserPlus} busy={create.isPending}>
            {t("create")}
          </Button>
        </div>
      </form>
    </Page>
  );
}

export function Assignments({ userId, self }: { userId: string; self: boolean }) {
  const formGuard = useFormGuard();
  const assignGuard = useFormGuard();
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const manage = can(me, "accounts.user.assign_role") && !self;
  const owner = isOwner(me); // only an Owner gives, removes or changes the Owner level
  const assignments = useQuery({
    queryKey: ["assignments", userId],
    queryFn: () => call(roleAssignmentsList({ query: { user: userId, page_size: 100 } })),
  });
  const roles = useRoles(manage);
  const lockedLevels = useSensitiveLevels(roles.data, owner);
  const departments = useDepartments();
  const branches = useBranches();
  const [roleId, setRoleId] = useState("");
  const [limit, setLimit] = useState<Limit>(noLimit());
  const chosenRole = (roles.data ?? []).find((r) => r.id === roleId);
  const [target, setTarget] = useState<{
    assignment: string;
    kind: string;
    id: string;
    descendants: boolean;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [working, setWorking] = useState(false);
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["assignments", userId] }),
      // The list of everything the person can do, and the people shown on each level.
      queryClient.invalidateQueries({ queryKey: ["access-overview", userId] }),
      queryClient.invalidateQueries({ queryKey: ["role-holders"] }),
      queryClient.invalidateQueries({ queryKey: ["roles"] }),
    ]);
  async function run(action: () => Promise<unknown>, message: string) {
    setError(null);
    setWorking(true);
    try {
      await action();
      await refresh();
      toast(message);
    } catch (caught) {
      setError(caught);
    } finally {
      setWorking(false);
    }
  }
  const names = new Map([
    ...(departments.data ?? []).map((d) => [d.id, d.name] as const),
    ...(branches.data ?? []).map((b) => [b.id, b.name] as const),
  ]);
  const rows = assignments.data?.results ?? [];
  return (
    <SectionCard title={t("roleAssignments")} description={t("roleAssignmentsHelp")} flush>
      <ErrorBanner error={error} />
      {rows.length === 0 && !assignments.isPending ? (
        <EmptyState
          icon={ShieldCheck}
          title={t("noRoleAssignments")}
          body={t("noRoleAssignmentsBody")}
        />
      ) : (
        <TableWrap label={t("roleAssignments")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("role")}</th>
                <th scope="col">{t("targets")}</th>
                {manage ? (
                  <th scope="col" className="col-actions">
                    <span className="sr-only">{t("actions")}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((a: RoleAssignment) => (
                <tr key={a.id} className="row-top">
                  <td>
                    <span className="role-name">
                      <ShieldCheck size={16} aria-hidden="true" />
                      <strong>{a.role.name}</strong>
                    </span>
                    {a.role.is_system ? (
                      <Chip tone="primary">
                        {a.role.system_key === OWNER_KEY ? t("builtIn") : t("systemRoleShort")}
                      </Chip>
                    ) : null}
                    {a.role.system_key === OWNER_KEY ? (
                      <span className="muted">{t("ownerLevelTagline")}</span>
                    ) : null}
                  </td>
                  <td>
                    <ul className="chip-row">
                      {a.targets.length === 0 ? <li className="muted">{t("noTargets")}</li> : null}
                      {a.targets.map((tg) => (
                        <li key={tg.id} className="chip chip-quiet chip-removable">
                          {tg.kind === "department" ? t("department") : t("branch")}:{" "}
                          {names.get(tg.target_id) ?? tg.target_id}
                          {tg.kind === "department" && tg.include_descendants
                            ? ` (${t("includeDescendantsShort")})`
                            : ""}
                          {manage ? (
                            <button
                              type="button"
                              className="chip-remove"
                              aria-label={t("removeTarget", {
                                name: names.get(tg.target_id) ?? tg.target_id,
                              })}
                              onClick={() =>
                                void run(
                                  () =>
                                    call(
                                      roleAssignmentTargetsRemove({
                                        path: { assignment_id: a.id, target_id: tg.id },
                                      }),
                                    ),
                                  t("targetRemoved"),
                                )
                              }
                            >
                              <X size={12} aria-hidden="true" />
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                    {manage && target?.assignment === a.id && !a.role.is_system ? (
                      <form
                        className="inline-form"
                        onSubmit={(e: FormEvent) => {
                          e.preventDefault();
                          if (!formGuard.check([[!!target.id, t("needTarget")]])) return;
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
                          }, t("targetAdded"));
                        }}
                      >
                        <Segmented
                          label={t("kind")}
                          name={`target-kind-${a.id}`}
                          value={target.kind}
                          onChange={(kind) => setTarget({ ...target, kind, id: "" })}
                          options={[
                            { value: "department", label: t("department") },
                            { value: "branch", label: t("branch") },
                          ]}
                        />
                        <Combobox
                          label={target.kind === "department" ? t("department") : t("branch")}
                          value={target.id}
                          onChange={(id) => setTarget({ ...target, id })}
                          options={
                            target.kind === "department"
                              ? departmentComboOptions(departments.data)
                              : branchOptions(branches.data)
                          }
                          placeholder={t(
                            target.kind === "department" ? "selectDepartment" : "selectBranch",
                          )}
                        />
                        {target.kind === "department" ? (
                          <Checkbox
                            label={t("includeDescendants")}
                            checked={target.descendants}
                            onChange={(e) =>
                              setTarget({ ...target, descendants: e.target.checked })
                            }
                          />
                        ) : null}
                        <FormProblem problem={formGuard.problem} />
                        <div className="inline-form-actions">
                          <Button kind="primary" type="submit" busy={working}>
                            {t("addTarget")}
                          </Button>
                          <Button kind="ghost" onClick={() => setTarget(null)}>
                            {t("cancel")}
                          </Button>
                        </div>
                      </form>
                    ) : null}
                  </td>
                  {manage ? (
                    <td className="col-actions col-actions-wide">
                      {!a.role.is_system ? (
                        <Button
                          icon={Plus}
                          onClick={() =>
                            setTarget({
                              assignment: a.id,
                              kind: "department",
                              id: "",
                              descendants: true,
                            })
                          }
                        >
                          {t("addTarget")}
                        </Button>
                      ) : null}
                      {owner || a.role.system_key !== OWNER_KEY ? (
                        <Button
                          kind="danger"
                          icon={Trash2}
                          aria-label={t("removeAssignment", { name: a.role.name })}
                          onClick={() =>
                            void run(
                              () => call(roleAssignmentsDelete({ path: { assignment_id: a.id } })),
                              t("assignmentRemoved"),
                            )
                          }
                        >
                          {t("delete")}
                        </Button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {manage ? (
        <form
          className="assign-bar"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            const missingTargets =
              !chosenRole?.is_system &&
              ((limit.mode === "branches" && limit.branchIds.length === 0) ||
                (limit.mode === "departments" && limit.departmentIds.length === 0));
            if (
              !assignGuard.check([
                [!!roleId, t("needLevel")],
                [!missingTargets, t("needLimitTargets")],
              ])
            )
              return;
            const targets = chosenRole && !chosenRole.is_system ? targetsOf(limit) : [];
            void run(async () => {
              const made = await call(
                roleAssignmentsCreate({ body: { user_id: userId, role_id: roleId } }),
              );
              if (targets.length)
                await call(
                  roleAssignmentTargetsAdd({ path: { assignment_id: made.id }, body: { targets } }),
                );
              setRoleId("");
              setLimit(noLimit());
            }, t("roleAssigned"));
          }}
        >
          <Combobox
            label={t("accessLevelPick")}
            value={roleId}
            onChange={(id) => {
              setRoleId(id);
              setLimit(initialLimit((roles.data ?? []).find((r) => r.id === id)));
            }}
            options={roleOptions(roles.data, owner, lockedLevels)}
            placeholder={t("choose")}
          />
          {chosenRole && !chosenRole.is_system ? (
            <AssignLimit
              role={chosenRole}
              value={limit}
              onChange={setLimit}
              branches={branches.data ?? []}
              departments={departments.data ?? []}
            />
          ) : null}
          <FormProblem problem={assignGuard.problem} />
          <Button kind="primary" type="submit" icon={Plus} busy={working}>
            {t("assignRole")}
          </Button>
        </form>
      ) : null}
    </SectionCard>
  );
}

type PendingAction = "deactivate" | "reset" | "two-step" | null;

export function UserDetail() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["user", id],
    queryFn: () => call(usersGet({ path: { user_id: id } })),
    retry: false,
  });
  const [error, setError] = useState<unknown>(null);
  const [issued, setIssued] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction>(null);
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<string | null>, onDone?: () => void) {
    setError(null);
    setBusy(true);
    try {
      const message = await action();
      if (message) toast(message);
      await queryClient.invalidateQueries({ queryKey: ["user", id] });
      await queryClient.invalidateQueries({ queryKey: ["users"] });
      onDone?.();
    } catch (caught) {
      setError(caught);
      setPending(null);
    } finally {
      setBusy(false);
    }
  }
  if (query.isPending) return <Loading />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
  if (!query.data) return <ErrorBanner error={query.error} />;
  const u = query.data;
  const self = me?.user.id === u.id;
  const title = accountName(u);
  // ``can_manage``: the Owner, sensitive-level and Administrator rules allow the action on this
  // account (the server refuses it otherwise).
  const manageable = u.can_manage === true;
  const canActivate = can(me, "accounts.user.activate") && !self && manageable;
  const canReset = can(me, "accounts.user.reset_password") && !self && manageable;
  const canRevoke = can(me, "accounts.session.revoke") && manageable;
  const canResetTwoStep = isOwner(me) && !self && manageable;
  return (
    <section className="page" aria-labelledby="page-title">
      <Link className="back-link" to="/users">
        <ChevronLeft size={16} aria-hidden="true" />
        {t("users")}
      </Link>
      <div className="card profile-card">
        <div className="profile-header">
          <Avatar name={title} seed={u.id} size={56} />
          <div className="profile-heading">
            <h1 id="page-title" className="profile-name">
              {title}
            </h1>
            <p className="profile-sub">{u.display_name ? u.email : t("accountLabel")}</p>
            <div className="chip-row">
              <ActivePill active={u.is_active} />
              {u.must_change_password ? (
                <StatusPill tone="warning">{t("mustChangePassword")}</StatusPill>
              ) : null}
            </div>
          </div>
          <div className="page-actions">
            {can(me, "accounts.user.update") && name === null ? (
              <Button icon={Pencil} onClick={() => setName(u.display_name)}>
                {t("edit")}
              </Button>
            ) : null}
            {canActivate || canReset || canRevoke || canResetTwoStep ? (
              <Menu label={t("moreActions")} trigger={<Ellipsis size={18} aria-hidden="true" />}>
                {canReset ? (
                  <MenuItem icon={KeyRound} onSelect={() => setPending("reset")}>
                    {t("resetPassword")}
                  </MenuItem>
                ) : null}
                {canResetTwoStep ? (
                  <MenuItem icon={ShieldOff} onSelect={() => setPending("two-step")}>
                    {t("tsReset")}
                  </MenuItem>
                ) : null}
                {canRevoke ? (
                  <MenuItem
                    icon={LogOut}
                    onSelect={() =>
                      void run(async () => {
                        const result = await call(usersRevokeSessions({ path: { user_id: u.id } }));
                        return t("revoked", { count: result.revoked_sessions });
                      })
                    }
                  >
                    {t("revokeSessions")}
                  </MenuItem>
                ) : null}
                {canActivate ? (
                  u.is_active ? (
                    <MenuItem icon={UserX} danger onSelect={() => setPending("deactivate")}>
                      {t("deactivate")}
                    </MenuItem>
                  ) : (
                    <MenuItem
                      icon={UserCheck}
                      onSelect={() =>
                        void run(async () => {
                          await call(usersActivate({ path: { user_id: u.id } }));
                          return t("userReactivated");
                        })
                      }
                    >
                      {t("reactivate")}
                    </MenuItem>
                  )
                ) : null}
              </Menu>
            ) : null}
          </div>
        </div>
      </div>
      <ErrorBanner error={error} />
      {issued ? (
        <SectionCard>
          <OneTimePassword password={issued} email={u.email} title={t("newOneTimePassword")} />
          <div className="form-actions form-actions-end">
            <Button onClick={() => setIssued(null)}>{t("close")}</Button>
          </div>
        </SectionCard>
      ) : null}
      <div className="grid-2 grid-2-wide">
        <SectionCard title={t("accountDetails")}>
          {name !== null ? (
            <form
              className="form-stack"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                void run(async () => {
                  await call(
                    usersUpdate({ path: { user_id: u.id }, body: { display_name: name } }),
                  );
                  setName(null);
                  return t("displayNameSaved");
                });
              }}
            >
              <TextField
                label={t("displayName")}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <div className="form-actions form-actions-end">
                <Button onClick={() => setName(null)}>{t("cancel")}</Button>
                <Button kind="primary" type="submit" busy={busy}>
                  {t("save")}
                </Button>
              </div>
            </form>
          ) : (
            <DetailList
              rows={[
                { label: t("email"), value: u.email },
                { label: t("displayName"), value: u.display_name },
                { label: t("status"), value: <ActivePill active={u.is_active} /> },
                {
                  label: t("mustChangePassword"),
                  value: u.must_change_password ? t("yes") : t("no"),
                },
                { label: t("lastLogin"), value: <RelativeTime value={u.last_login_at} /> },
                { label: t("createdAt"), value: formatDateTime(u.created_at) },
              ]}
            />
          )}
        </SectionCard>
        <SectionCard
          title={t("linkedEmployee")}
          description={t("linkedEmployeeHelp")}
          actions={
            can(me, "accounts.user.link_employee") && !self && u.employee ? (
              <Button
                kind="ghost"
                icon={Unlink}
                onClick={() =>
                  void run(async () => {
                    await call(
                      usersLinkEmployee({ path: { user_id: u.id }, body: { employee_id: null } }),
                    );
                    return t("employeeUnlinked");
                  })
                }
              >
                {t("unlink")}
              </Button>
            ) : undefined
          }
        >
          {u.employee ? (
            <PersonCell
              name={u.employee.full_name}
              seed={u.employee.id}
              size={40}
              secondary={u.employee.employee_code}
              link={<Link to={`/employees/${u.employee.id}`}>{u.employee.full_name}</Link>}
            />
          ) : linking ? (
            <EmployeePicker
              label={t("linkedEmployee")}
              value={null}
              onChange={(employee) => {
                setLinking(false);
                if (employee)
                  void run(async () => {
                    await call(
                      usersLinkEmployee({
                        path: { user_id: u.id },
                        body: { employee_id: employee.id },
                      }),
                    );
                    return t("employeeLinked");
                  });
              }}
            />
          ) : (
            <div className="empty-inline">
              <p className="muted">{t("noLinkedEmployee")}</p>
              {can(me, "accounts.user.link_employee") && !self ? (
                <Button icon={Link2} onClick={() => setLinking(true)}>
                  {t("link")}
                </Button>
              ) : null}
            </div>
          )}
        </SectionCard>
      </div>
      <Assignments userId={u.id} self={self} />
      {can(me, "accounts.role.view") ? <FullAccess userId={u.id} /> : null}
      {can(me, "accounts.role.view") ? <EffectiveAccess userId={u.id} /> : null}
      <ConfirmDialog
        open={pending === "deactivate"}
        danger
        title={t("deactivateUserTitle", { name: title })}
        body={t("deactivateUserBody")}
        confirmLabel={t("deactivate")}
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() =>
          void run(
            async () => {
              await call(usersDeactivate({ path: { user_id: u.id } }));
              return t("userDeactivated");
            },
            () => setPending(null),
          )
        }
      />
      <ConfirmDialog
        open={pending === "two-step"}
        title={t("tsResetTitle", { name: title })}
        body={t("tsResetBody")}
        confirmLabel={t("tsReset")}
        danger
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() =>
          void run(
            async () => {
              await call(usersTwoStepReset({ path: { user_id: u.id } }));
              return t("tsResetDone");
            },
            () => setPending(null),
          )
        }
      />
      <ConfirmDialog
        open={pending === "reset"}
        title={t("resetPasswordTitle", { name: title })}
        body={t("resetPasswordBody")}
        confirmLabel={t("resetPassword")}
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() =>
          void run(
            async () => {
              const result = await call(usersResetPassword({ path: { user_id: u.id } }));
              setIssued(result.temporary_password);
              return null;
            },
            () => setPending(null),
          )
        }
      />
    </section>
  );
}
