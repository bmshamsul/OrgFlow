import {
  attendanceGeofenceRemove,
  attendanceGeofenceSet,
  attendanceGeofencesList,
  attendanceSettingsGet,
  attendanceSettingsUpdate,
  attendanceShiftAssignmentsCreate,
  attendanceShiftAssignmentsDelete,
  attendanceShiftAssignmentsEnd,
  attendanceShiftAssignmentsList,
  attendanceShiftsCreate,
  attendanceShiftsDelete,
  attendanceShiftsList,
  attendanceShiftsUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, MapPin, Pencil, Plus, Trash2, X } from "lucide-react";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import { useToast } from "../components/Toast";
import { Tabs } from "../components/Tabs";
import {
  ActivePill,
  Button,
  Checkbox,
  Chip,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  Pager,
  SectionCard,
  SelectField,
  Switch,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import {
  WEEKDAYS,
  as,
  dayTitle,
  shiftHours,
  useAttendanceOn,
  useOrgZone,
  zonedDate,
  type AttAssignment,
  type AttGeofence,
  type AttShift,
} from "../attendanceData";
import { useBranches } from "../data";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";
import { useSearchParams } from "react-router";

type Settings = {
  web_checkin_enabled: boolean;
  late_after_minutes: number;
  early_leave_minutes: number;
  auto_close_after_hours: number;
  default_shift_id: string | null;
};

const dayName = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

// --- settings -------------------------------------------------------------------------------------

function SettingsPanel({ mayShifts }: { mayShifts: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: ["attendance", "settings"],
    queryFn: () => call(attendanceSettingsGet()).then((r) => as<Settings>(r)),
  });
  const shifts = useQuery({
    enabled: mayShifts,
    queryKey: ["attendance", "shifts"],
    queryFn: () => call(attendanceShiftsList()).then((r) => as<AttShift[]>(r)),
  });
  if (settings.isPending) return <Loading />;
  if (!settings.data) return <ErrorBanner error={settings.error} />;
  return (
    <SettingsForm
      key={JSON.stringify(settings.data)}
      initial={settings.data}
      shifts={mayShifts ? (shifts.data ?? []) : null}
      onSaved={() => {
        toast(t("attSettingsSaved"));
        void queryClient.invalidateQueries({ queryKey: ["attendance"] });
      }}
    />
  );
}

function SettingsForm({
  initial,
  shifts,
  onSaved,
}: {
  initial: Settings;
  shifts: AttShift[] | null;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    web: initial.web_checkin_enabled,
    late: String(initial.late_after_minutes),
    early: String(initial.early_leave_minutes),
    close: String(initial.auto_close_after_hours),
    shift: initial.default_shift_id ?? "",
  });
  const save = useMutation({
    mutationFn: () =>
      call(
        attendanceSettingsUpdate({
          body: {
            web_checkin_enabled: form.web,
            late_after_minutes: Number(form.late),
            early_leave_minutes: Number(form.early),
            auto_close_after_hours: Number(form.close),
            ...(shifts ? { default_shift_id: form.shift || null } : {}),
          } as never,
        }),
      ),
    onSuccess: onSaved,
  });
  const number = (key: "late" | "early" | "close") => ({
    type: "number" as const,
    min: key === "close" ? 1 : 0,
    max: key === "close" ? 48 : 240,
    step: 1,
    value: form[key],
    onChange: (event: { target: { value: string } }) =>
      setForm((current) => ({ ...current, [key]: event.target.value })),
  });
  return (
    <SectionCard title={t("attSettingsTitle")} description={t("attSettingsDescription")}>
      <form
        noValidate
        className="form-stack att-settings"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <ErrorBanner error={save.error} />
        <div className="att-switch-row">
          <Switch
            label={t("attWebCheckin")}
            checked={form.web}
            onChange={(event) => setForm({ ...form, web: event.target.checked })}
          />
          <p className="muted">{t("attWebCheckinHelp")}</p>
        </div>
        <div className="form-grid">
          <TextField
            label={t("attLateAfter")}
            hint={t("attLateAfterHelp")}
            error={fieldError(save.error, "late_after_minutes")}
            {...number("late")}
          />
          <TextField
            label={t("attEarlyLeave")}
            hint={t("attEarlyLeaveHelp")}
            error={fieldError(save.error, "early_leave_minutes")}
            {...number("early")}
          />
          <TextField
            label={t("attAutoClose")}
            hint={t("attAutoCloseHelp")}
            error={fieldError(save.error, "auto_close_after_hours")}
            {...number("close")}
          />
          {shifts ? (
            <SelectField
              label={t("attDefaultShift")}
              value={form.shift}
              onChange={(event) => setForm({ ...form, shift: event.target.value })}
              options={[
                { value: "", label: t("attNoDefaultShift") },
                ...shifts
                  .filter((s) => s.is_active)
                  .map((s) => ({ value: s.id, label: `${s.name} (${shiftHours(s)})` })),
              ]}
              error={fieldError(save.error, "default_shift_id")}
            />
          ) : null}
        </div>
        <div className="form-actions">
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </SectionCard>
  );
}

// --- shifts ---------------------------------------------------------------------------------------

type ShiftForm = {
  id?: string;
  name: string;
  start: string;
  end: string;
  crosses: boolean;
  breakMinutes: string;
  days: string[];
  active: boolean;
};

const blankShift: ShiftForm = {
  name: "",
  start: "09:00",
  end: "18:00",
  crosses: false,
  breakMinutes: "60",
  days: [],
  active: true,
};

function fromShift(shift: AttShift): ShiftForm {
  return {
    id: shift.id,
    name: shift.name,
    start: shift.start_time,
    end: shift.end_time,
    crosses: shift.crosses_midnight,
    breakMinutes: String(shift.break_minutes),
    days: shift.weekdays ?? [],
    active: shift.is_active,
  };
}

function ShiftsPanel() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ShiftForm | null>(null);
  const [removing, setRemoving] = useState<AttShift | null>(null);
  const shifts = useQuery({
    queryKey: ["attendance", "shifts"],
    queryFn: () => call(attendanceShiftsList()).then((r) => as<AttShift[]>(r)),
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["attendance"] });
  const save = useMutation({
    mutationFn: (shift: ShiftForm) => {
      const body = {
        name: shift.name.trim(),
        start_time: shift.start,
        end_time: shift.end,
        crosses_midnight: shift.crosses,
        break_minutes: Number(shift.breakMinutes || 0),
        weekdays: shift.days.length > 0 ? shift.days : null,
        is_active: shift.active,
      };
      return shift.id
        ? call(attendanceShiftsUpdate({ path: { shift_id: shift.id }, body }))
        : call(attendanceShiftsCreate({ body }));
    },
    onSuccess: () => {
      toast(t("attShiftSaved"));
      setForm(null);
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (shift: AttShift) => call(attendanceShiftsDelete({ path: { shift_id: shift.id } })),
    onSuccess: () => {
      toast(t("attShiftDeleted"));
      setRemoving(null);
      refresh();
    },
  });
  const rows = shifts.data ?? [];
  const set = <K extends keyof ShiftForm>(key: K, value: ShiftForm[K]) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));
  return (
    <div className="tab-stack">
      <SectionCard
        title={t("attShifts")}
        description={t("attShiftsDescription")}
        actions={
          <Button
            kind="primary"
            icon={Plus}
            onClick={() => {
              save.reset();
              setForm(blankShift);
            }}
          >
            {t("attAddShift")}
          </Button>
        }
      >
        <ErrorBanner error={shifts.error} />
        {shifts.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={CalendarDays} title={t("attNoShifts")} body={t("attNoShiftsBody")} />
        ) : (
          <TableWrap label={t("attShifts")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("name")}</th>
                  <th scope="col">{t("attColShift")}</th>
                  <th scope="col">{t("attWorkingDays")}</th>
                  <th scope="col">{t("status")}</th>
                  <th scope="col">
                    <span className="sr-only">{t("actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((shift) => (
                  <tr key={shift.id}>
                    <td>
                      {shift.name}{" "}
                      {shift.is_default ? <Chip tone="primary">{t("attDefaultBadge")}</Chip> : null}
                    </td>
                    <td>
                      {shiftHours(shift)}
                      <span className="muted att-sub">
                        {t("attBreakMinutes")}: {shift.break_minutes}
                      </span>
                    </td>
                    <td>
                      {shift.weekdays
                        ? shift.weekdays.map((d) => dayName(d).slice(0, 3)).join(", ")
                        : "—"}
                    </td>
                    <td>
                      <ActivePill active={shift.is_active} />
                    </td>
                    <td className="cell-end">
                      <Button
                        icon={Pencil}
                        aria-label={t("attEditShiftNamed", { name: shift.name })}
                        onClick={() => {
                          save.reset();
                          setForm(fromShift(shift));
                        }}
                      />
                      <Button
                        icon={Trash2}
                        aria-label={t("attDeleteShiftNamed", { name: shift.name })}
                        onClick={() => {
                          remove.reset();
                          setRemoving(shift);
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </SectionCard>
      <AssignmentsPanel shifts={rows} />
      <Modal
        open={form !== null}
        wide
        title={form?.id ? t("attEditShift") : t("attAddShift")}
        onClose={() => setForm(null)}
      >
        {form ? (
          <form
            noValidate
            className="form-stack"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              save.mutate(form);
            }}
          >
            <ErrorBanner error={save.error} />
            <div className="form-grid">
              <TextField
                label={t("attShiftName")}
                value={form.name}
                maxLength={100}
                onChange={(event) => set("name", event.target.value)}
                error={fieldError(save.error, "name")}
              />
              <TextField
                label={t("attBreakMinutes")}
                hint={t("attBreakHelp")}
                type="number"
                min={0}
                max={480}
                value={form.breakMinutes}
                onChange={(event) => set("breakMinutes", event.target.value)}
                error={fieldError(save.error, "break_minutes")}
              />
              <TextField
                label={t("attStartTime")}
                type="time"
                value={form.start}
                onChange={(event) => set("start", event.target.value)}
                error={fieldError(save.error, "start_time")}
              />
              <TextField
                label={t("attEndTime")}
                type="time"
                value={form.end}
                onChange={(event) => set("end", event.target.value)}
                error={fieldError(save.error, "end_time")}
              />
            </div>
            <Checkbox
              label={t("attCrossesMidnight")}
              checked={form.crosses}
              onChange={(event) => set("crosses", event.target.checked)}
            />
            <fieldset className="att-days">
              <legend>{t("attWorkingDays")}</legend>
              <p className="muted">{t("attWorkingDaysHelp")}</p>
              <div className="check-stack att-days-grid">
                {WEEKDAYS.map((day) => (
                  <Checkbox
                    key={day}
                    label={dayName(day)}
                    checked={form.days.includes(day)}
                    onChange={(event) =>
                      set(
                        "days",
                        event.target.checked
                          ? WEEKDAYS.filter((d) => d === day || form.days.includes(d))
                          : form.days.filter((d) => d !== day),
                      )
                    }
                  />
                ))}
              </div>
              {fieldError(save.error, "weekdays") ? (
                <small className="field-error">{fieldError(save.error, "weekdays")}</small>
              ) : null}
            </fieldset>
            {form.id ? (
              <Checkbox
                label={t("attShiftActive")}
                checked={form.active}
                onChange={(event) => set("active", event.target.checked)}
              />
            ) : null}
            <div className="dialog-actions">
              <Button onClick={() => setForm(null)}>{t("cancel")}</Button>
              <Button
                kind="primary"
                type="submit"
                busy={save.isPending}
                disabled={!form.name.trim() || !form.start || !form.end}
              >
                {t("save")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        danger
        title={t("attDeleteShiftTitle", { name: removing?.name ?? "" })}
        body={t("attDeleteShiftBody")}
        confirmLabel={t("delete")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </div>
  );
}

// --- assignments ----------------------------------------------------------------------------------

const ASSIGN_PAGE = 20;

function AssignmentsPanel({ shifts }: { shifts: AttShift[] }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const zone = useOrgZone();
  const today = zonedDate(new Date().toISOString(), zone);
  const [page, setPage] = useState(1);
  const [assigning, setAssigning] = useState(false);
  const [people, setPeople] = useState<PersonRef[]>([]);
  const [shiftId, setShiftId] = useState("");
  const [from, setFrom] = useState(today);
  const [until, setUntil] = useState("");
  const [ending, setEnding] = useState<AttAssignment | null>(null);
  const [lastDay, setLastDay] = useState("");
  const [removing, setRemoving] = useState<AttAssignment | null>(null);
  const list = useQuery({
    queryKey: ["attendance", "assignments", page],
    queryFn: () =>
      call(
        attendanceShiftAssignmentsList({ query: { current: true, page, page_size: ASSIGN_PAGE } }),
      ),
    placeholderData: (previous) => previous,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["attendance"] });
  const assign = useMutation({
    mutationFn: () =>
      call(
        attendanceShiftAssignmentsCreate({
          body: {
            employee_ids: people.map((p) => p.id),
            shift_id: shiftId,
            valid_from: from,
            ...(until ? { valid_to: until } : {}),
          },
        }),
      ),
    onSuccess: () => {
      toast(t("attAssignmentSaved"));
      setAssigning(false);
      refresh();
    },
  });
  const end = useMutation({
    mutationFn: (assignment: AttAssignment) =>
      call(
        attendanceShiftAssignmentsEnd({
          path: { assignment_id: assignment.id },
          body: { valid_to: lastDay },
        }),
      ),
    onSuccess: () => {
      toast(t("attAssignmentEnded"));
      setEnding(null);
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (assignment: AttAssignment) =>
      call(attendanceShiftAssignmentsDelete({ path: { assignment_id: assignment.id } })),
    onSuccess: () => {
      toast(t("attAssignmentRemoved"));
      setRemoving(null);
      refresh();
    },
  });
  const rows = as<AttAssignment[]>(list.data?.results ?? []);
  return (
    <SectionCard
      title={t("attAssignments")}
      description={t("attAssignmentsDescription")}
      actions={
        <Button
          icon={Plus}
          disabled={shifts.filter((s) => s.is_active).length === 0}
          onClick={() => {
            assign.reset();
            setPeople([]);
            setShiftId(shifts.find((s) => s.is_active)?.id ?? "");
            setFrom(today);
            setUntil("");
            setAssigning(true);
          }}
        >
          {t("attAssignShift")}
        </Button>
      }
    >
      <ErrorBanner error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={t("attNoAssignments")}
          body={t("attNoAssignmentsBody")}
        />
      ) : (
        <TableWrap label={t("attAssignments")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("attColEmployee")}</th>
                <th scope="col">{t("attColShift")}</th>
                <th scope="col">{t("attColFrom")}</th>
                <th scope="col">{t("attColUntil")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.employee.full_name}</td>
                  <td>{row.shift ? `${row.shift.name} (${shiftHours(row.shift)})` : "—"}</td>
                  <td>{dayTitle(row.valid_from)}</td>
                  <td>{row.valid_to ? dayTitle(row.valid_to) : t("attOngoing")}</td>
                  <td className="cell-end">
                    {row.valid_from > today ? (
                      <Button
                        icon={Trash2}
                        aria-label={t("attRemoveAssignmentNamed", { name: row.employee.full_name })}
                        onClick={() => {
                          remove.reset();
                          setRemoving(row);
                        }}
                      />
                    ) : (
                      <Button
                        aria-label={t("attEndAssignmentNamed", { name: row.employee.full_name })}
                        onClick={() => {
                          end.reset();
                          setLastDay(today);
                          setEnding(row);
                        }}
                      >
                        {t("attEndAssignment")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {list.data && list.data.count > ASSIGN_PAGE ? (
        <Pager page={page} pageSize={ASSIGN_PAGE} count={list.data.count} onPage={setPage} />
      ) : null}
      <Modal open={assigning} wide title={t("attAssignTitle")} onClose={() => setAssigning(false)}>
        {assigning ? (
          <form
            noValidate
            className="form-stack"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              assign.mutate();
            }}
          >
            <ErrorBanner error={assign.error} />
            <EmployeePicker
              label={t("attAssignPeople")}
              hint={t("attAssignPeopleHelp")}
              value={null}
              clearable={false}
              onChange={(person) => {
                if (person && !people.some((p) => p.id === person.id))
                  setPeople([...people, person]);
              }}
              error={fieldError(assign.error, "employee_ids")}
            />
            {people.length === 0 ? (
              <p className="muted">{t("attNoPeopleChosen")}</p>
            ) : (
              <ul className="chip-list" aria-label={t("attAssignPeople")}>
                {people.map((person) => (
                  <li key={person.id} className="chip chip-quiet">
                    {person.full_name}
                    <button
                      type="button"
                      className="chip-remove"
                      aria-label={t("attRemovePerson", { name: person.full_name })}
                      onClick={() => setPeople(people.filter((p) => p.id !== person.id))}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <SelectField
              label={t("attAssignShiftField")}
              value={shiftId}
              onChange={(event) => setShiftId(event.target.value)}
              options={shifts
                .filter((s) => s.is_active)
                .map((s) => ({ value: s.id, label: `${s.name} (${shiftHours(s)})` }))}
              error={fieldError(assign.error, "shift_id")}
            />
            <div className="form-grid">
              <TextField
                label={t("attValidFrom")}
                type="date"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
                error={fieldError(assign.error, "valid_from")}
              />
              <TextField
                label={t("attValidTo")}
                type="date"
                value={until}
                min={from || undefined}
                onChange={(event) => setUntil(event.target.value)}
                error={fieldError(assign.error, "valid_to")}
              />
            </div>
            <div className="dialog-actions">
              <Button onClick={() => setAssigning(false)}>{t("cancel")}</Button>
              <Button
                kind="primary"
                type="submit"
                busy={assign.isPending}
                disabled={people.length === 0 || !shiftId || !from}
              >
                {t("attAssignShift")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
      <Modal open={ending !== null} title={t("attEndTitle")} onClose={() => setEnding(null)}>
        {ending ? (
          <form
            noValidate
            className="form-stack"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              end.mutate(ending);
            }}
          >
            <p className="dialog-text">{t("attEndBody")}</p>
            <ErrorBanner error={end.error} />
            <TextField
              label={t("attLastDay")}
              type="date"
              value={lastDay}
              min={ending.valid_from}
              onChange={(event) => setLastDay(event.target.value)}
              error={fieldError(end.error, "valid_to")}
            />
            <div className="dialog-actions">
              <Button onClick={() => setEnding(null)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit" busy={end.isPending} disabled={!lastDay}>
                {t("attEndAssignment")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        danger
        title={t("attRemoveAssignmentNamed", { name: removing?.employee.full_name ?? "" })}
        confirmLabel={t("delete")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </SectionCard>
  );
}

// --- check-in areas -------------------------------------------------------------------------------

function AreasPanel() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const branches = useBranches();
  const fences = useQuery({
    queryKey: ["attendance", "geofences"],
    queryFn: () => call(attendanceGeofencesList()).then((r) => as<AttGeofence[]>(r)),
  });
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [form, setForm] = useState({ latitude: "", longitude: "", radius: "200" });
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["attendance"] });
  const save = useMutation({
    mutationFn: (branch: { id: string }) =>
      call(
        attendanceGeofenceSet({
          path: { branch_id: branch.id },
          body: {
            latitude: Number(form.latitude),
            longitude: Number(form.longitude),
            radius_m: Math.round(Number(form.radius)),
          },
        }),
      ),
    onSuccess: () => {
      toast(t("attAreaSaved"));
      setEditing(null);
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (branch: { id: string }) =>
      call(attendanceGeofenceRemove({ path: { branch_id: branch.id } })),
    onSuccess: () => {
      toast(t("attAreaRemoved"));
      setRemoving(null);
      refresh();
    },
  });
  const byBranch = new Map((fences.data ?? []).map((f) => [f.branch.id, f]));
  const rows = (branches.data ?? []).filter((b) => b.is_active);
  return (
    <SectionCard title={t("attAreas")} description={t("attAreasDescription")}>
      <ErrorBanner error={fences.error ?? branches.error} />
      {branches.isPending || fences.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={MapPin} title={t("attNoBranches")} body={t("attNoBranchesBody")} />
      ) : (
        <TableWrap label={t("attAreas")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("attColBranch")}</th>
                <th scope="col" className="num">
                  {t("attColLatitude")}
                </th>
                <th scope="col" className="num">
                  {t("attColLongitude")}
                </th>
                <th scope="col" className="num">
                  {t("attColRadius")}
                </th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((branch) => {
                const fence = byBranch.get(branch.id);
                return (
                  <tr key={branch.id}>
                    <td>{branch.name}</td>
                    {fence ? (
                      <>
                        <td className="num">{fence.latitude}</td>
                        <td className="num">{fence.longitude}</td>
                        <td className="num">{fence.radius_m}</td>
                      </>
                    ) : (
                      <td colSpan={3} className="muted">
                        {t("attNoArea")}
                      </td>
                    )}
                    <td className="cell-end">
                      <Button
                        icon={fence ? Pencil : Plus}
                        aria-label={t(fence ? "attEditAreaNamed" : "attSetAreaNamed", {
                          name: branch.name,
                        })}
                        onClick={() => {
                          save.reset();
                          setForm({
                            latitude: fence?.latitude ?? "",
                            longitude: fence?.longitude ?? "",
                            radius: String(fence?.radius_m ?? 200),
                          });
                          setEditing({ id: branch.id, name: branch.name });
                        }}
                      />
                      {fence ? (
                        <Button
                          icon={Trash2}
                          aria-label={t("attRemoveAreaNamed", { name: branch.name })}
                          onClick={() => {
                            remove.reset();
                            setRemoving({ id: branch.id, name: branch.name });
                          }}
                        />
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal
        open={editing !== null}
        title={t("attAreaFor", { name: editing?.name ?? "" })}
        onClose={() => setEditing(null)}
      >
        {editing ? (
          <form
            noValidate
            className="form-stack"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              save.mutate(editing);
            }}
          >
            <ErrorBanner error={save.error} />
            <TextField
              label={t("attLatitude")}
              hint={t("attLatitudeHelp")}
              type="number"
              step="any"
              inputMode="decimal"
              min={-90}
              max={90}
              value={form.latitude}
              onChange={(event) => setForm({ ...form, latitude: event.target.value })}
              error={fieldError(save.error, "latitude")}
            />
            <TextField
              label={t("attLongitude")}
              hint={t("attLongitudeHelp")}
              type="number"
              step="any"
              inputMode="decimal"
              min={-180}
              max={180}
              value={form.longitude}
              onChange={(event) => setForm({ ...form, longitude: event.target.value })}
              error={fieldError(save.error, "longitude")}
            />
            <TextField
              label={t("attRadius")}
              hint={t("attRadiusHelp")}
              type="number"
              step={1}
              min={10}
              max={50000}
              value={form.radius}
              onChange={(event) => setForm({ ...form, radius: event.target.value })}
              error={fieldError(save.error, "radius_m")}
            />
            <div className="dialog-actions">
              <Button onClick={() => setEditing(null)}>{t("cancel")}</Button>
              <Button
                kind="primary"
                type="submit"
                busy={save.isPending}
                disabled={!form.latitude || !form.longitude || !form.radius}
              >
                {t("save")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        danger
        title={t("attRemoveAreaTitle", { name: removing?.name ?? "" })}
        body={t("attRemoveAreaBody")}
        confirmLabel={t("attRemoveArea")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </SectionCard>
  );
}

// --- page -----------------------------------------------------------------------------------------

export function AttendanceSettings() {
  const { me } = useSession();
  const on = useAttendanceOn();
  const shiftsOn = useAttendanceOn("shifts");
  const checkinOn = useAttendanceOn("checkin");
  const [params, setParams] = useSearchParams();
  const maySettings = can(me, "attendance.settings.manage");
  const mayShifts = can(me, "attendance.shift.manage");
  if (!on || !(maySettings || (mayShifts && shiftsOn))) return <NotFound />;
  const tabs = [
    ...(maySettings
      ? [
          {
            key: "settings",
            label: t("attTabSettings"),
            panel: <SettingsPanel mayShifts={mayShifts && shiftsOn} />,
          },
        ]
      : []),
    ...(mayShifts && shiftsOn
      ? [{ key: "shifts", label: t("attTabShifts"), panel: <ShiftsPanel /> }]
      : []),
    ...(maySettings && checkinOn
      ? [{ key: "areas", label: t("attTabAreas"), panel: <AreasPanel /> }]
      : []),
  ];
  return (
    <Page title={t("attSettings")}>
      <Tabs
        label={t("attSettingsTabs")}
        tabs={tabs}
        active={params.get("tab") ?? tabs[0]?.key ?? "settings"}
        onChange={(key) => setParams({ tab: key }, { replace: true })}
      />
    </Page>
  );
}
