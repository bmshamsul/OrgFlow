import { orgYear } from "../orgDate";
import {
  holidaysCreate,
  holidaysDelete,
  holidaysUpdate,
  leaveTypesCreate,
  leaveTypesDelete,
  leaveTypesUpdate,
  type Holiday,
  type LeaveType,
} from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { TypeDot } from "../components/LeaveBits";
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
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { formatDate } from "../format";
import { formatDays, useHolidays, useLeaveOn, useLeaveTypes } from "../leaveData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

type TypeForm = {
  id: string | null;
  name: string;
  code: string;
  paid: boolean;
  annual_days: string;
  carry_forward_max: string;
  allows_half_day: boolean;
  allow_negative: boolean;
  requires_attachment: boolean;
  color: number;
  is_active: boolean;
};

const blankType: TypeForm = {
  id: null,
  name: "",
  code: "",
  paid: true,
  annual_days: "0",
  carry_forward_max: "0",
  allows_half_day: false,
  allow_negative: false,
  requires_attachment: false,
  color: 0,
  is_active: true,
};

const fromType = (x: LeaveType): TypeForm => ({
  id: x.id,
  name: x.name,
  code: x.code,
  paid: x.paid,
  annual_days: formatDays(x.annual_days),
  carry_forward_max: formatDays(x.carry_forward_max),
  allows_half_day: x.allows_half_day,
  allow_negative: x.allow_negative,
  requires_attachment: x.requires_attachment,
  color: x.color,
  is_active: x.is_active,
});

function ColorChoice({ value, onChange }: { value: number; onChange: (color: number) => void }) {
  return (
    <fieldset className="color-choice">
      <legend>{t("leaveColor")}</legend>
      <div className="color-row">
        {Array.from({ length: 8 }, (_, color) => (
          <label key={color} className="color-option">
            <input
              type="radio"
              name="leave-color"
              checked={value === color}
              onChange={() => onChange(color)}
            />
            <span className={`color-swatch type-color-${color}`} aria-hidden="true" />
            <span className="sr-only">{t("colorNumber", { number: color + 1 })}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function LeaveTypes() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const types = useLeaveTypes(true);
  const [form, setForm] = useState<TypeForm | null>(null);
  const [removing, setRemoving] = useState<LeaveType | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["leave"] });
  const save = useMutation({
    mutationFn: (f: TypeForm) => {
      const body = {
        name: f.name.trim(),
        code: f.code.trim(),
        paid: f.paid,
        annual_days: f.annual_days || "0",
        carry_forward_max: f.carry_forward_max || "0",
        allows_half_day: f.allows_half_day,
        allow_negative: f.allow_negative,
        requires_attachment: f.requires_attachment,
        color: f.color,
        ...(f.id ? { is_active: f.is_active } : {}),
      };
      return call(
        f.id ? leaveTypesUpdate({ path: { type_id: f.id }, body }) : leaveTypesCreate({ body }),
      );
    },
    onSuccess: () => {
      toast(form?.id ? t("leaveTypeSaved") : t("leaveTypeAdded"));
      setForm(null);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => call(leaveTypesDelete({ path: { type_id: id } })),
    onSuccess: () => {
      toast(t("leaveTypeDeleted"));
      setRemoving(null);
      void refresh();
    },
  });
  const rows = types.data ?? [];
  const set = <K extends keyof TypeForm>(key: K, value: TypeForm[K]) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));
  return (
    <SectionCard
      title={t("leaveTypes")}
      description={t("leaveTypesDescription")}
      flush
      actions={
        <Button
          kind="primary"
          icon={Plus}
          onClick={() => {
            save.reset();
            setForm(blankType);
          }}
        >
          {t("addLeaveType")}
        </Button>
      }
    >
      <ErrorBanner error={types.error} />
      {types.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={CalendarDays} title={t("noLeaveTypes")} body={t("noLeaveTypesBody")} />
      ) : (
        <TableWrap label={t("leaveTypes")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("name")}</th>
                <th scope="col">{t("code")}</th>
                <th scope="col">{t("daysPerYear")}</th>
                <th scope="col">{t("carryForward")}</th>
                <th scope="col">{t("rules")}</th>
                <th scope="col">{t("status")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.id}>
                  <td>
                    <span className="type-label">
                      <TypeDot color={x.color} />
                      {x.name}
                    </span>
                  </td>
                  <td>{x.code}</td>
                  <td>{formatDays(x.annual_days)}</td>
                  <td>{formatDays(x.carry_forward_max)}</td>
                  <td>
                    {[
                      x.paid ? t("paid") : t("unpaid"),
                      x.allows_half_day ? t("halfDaysAllowed") : null,
                      x.allow_negative ? t("negativeAllowed") : null,
                      x.requires_attachment ? t("attachmentNeeded") : null,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </td>
                  <td>
                    <ActivePill active={x.is_active} />
                  </td>
                  <td className="cell-end">
                    <Button
                      icon={Pencil}
                      aria-label={t("editNamed", { name: x.name })}
                      onClick={() => {
                        save.reset();
                        setForm(fromType(x));
                      }}
                    />
                    <Button
                      icon={Trash2}
                      aria-label={t("deleteNamed", { name: x.name })}
                      onClick={() => {
                        remove.reset();
                        setRemoving(x);
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal
        open={form !== null}
        wide
        title={form?.id ? t("editLeaveType") : t("addLeaveType")}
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
                label={t("name")}
                value={form.name}
                maxLength={100}
                onChange={(event) => set("name", event.target.value)}
                error={fieldError(save.error, "name")}
              />
              <TextField
                label={t("code")}
                value={form.code}
                maxLength={20}
                onChange={(event) => set("code", event.target.value)}
                error={fieldError(save.error, "code")}
              />
              <TextField
                label={t("daysPerYear")}
                type="number"
                min="0"
                step="0.5"
                value={form.annual_days}
                onChange={(event) => set("annual_days", event.target.value)}
                error={fieldError(save.error, "annual_days")}
              />
              <TextField
                label={t("carryForwardMax")}
                type="number"
                min="0"
                step="0.5"
                value={form.carry_forward_max}
                onChange={(event) => set("carry_forward_max", event.target.value)}
                error={fieldError(save.error, "carry_forward_max")}
              />
            </div>
            <div className="check-stack">
              <Checkbox
                label={t("paidLeave")}
                checked={form.paid}
                onChange={(event) => set("paid", event.target.checked)}
              />
              <Checkbox
                label={t("allowHalfDays")}
                checked={form.allows_half_day}
                onChange={(event) => set("allows_half_day", event.target.checked)}
              />
              <Checkbox
                label={t("allowNegative")}
                checked={form.allow_negative}
                onChange={(event) => set("allow_negative", event.target.checked)}
              />
              <Checkbox
                label={t("requireAttachment")}
                checked={form.requires_attachment}
                onChange={(event) => set("requires_attachment", event.target.checked)}
              />
              {form.id ? (
                <Checkbox
                  label={t("leaveTypeInUse")}
                  checked={form.is_active}
                  onChange={(event) => set("is_active", event.target.checked)}
                />
              ) : null}
            </div>
            <ColorChoice value={form.color} onChange={(color) => set("color", color)} />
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
        danger
        title={t("deleteLeaveTypeTitle", { name: removing?.name ?? "" })}
        body={t("deleteLeaveTypeBody")}
        confirmLabel={t("delete")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </SectionCard>
  );
}

type HolidayForm = { id: string | null; date: string; name: string };

function Holidays() {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [year, setYear] = useState(orgYear(me));
  const holidays = useHolidays(year);
  const [form, setForm] = useState<HolidayForm | null>(null);
  const [removing, setRemoving] = useState<Holiday | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["leave"] });
  const save = useMutation({
    mutationFn: (f: HolidayForm) => {
      const body = { date: f.date, name: f.name.trim() };
      return call(
        f.id ? holidaysUpdate({ path: { holiday_id: f.id }, body }) : holidaysCreate({ body }),
      );
    },
    onSuccess: () => {
      toast(form?.id ? t("holidaySaved") : t("holidayAdded"));
      setForm(null);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => call(holidaysDelete({ path: { holiday_id: id } })),
    onSuccess: () => {
      toast(t("holidayDeleted"));
      setRemoving(null);
      void refresh();
    },
  });
  const rows = [...(holidays.data ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <SectionCard
      title={t("holidays")}
      description={t("holidaysDescription")}
      flush
      actions={
        <>
          <div className="year-switch" role="group" aria-label={t("holidayYear")}>
            <Button
              icon={ChevronLeft}
              aria-label={t("previousYear")}
              onClick={() => setYear(year - 1)}
            />
            <span className="year-value">{year}</span>
            <Button
              icon={ChevronRight}
              aria-label={t("nextYear")}
              onClick={() => setYear(year + 1)}
            />
          </div>
          <Button
            kind="primary"
            icon={Plus}
            onClick={() => {
              save.reset();
              setForm({ id: null, date: "", name: "" });
            }}
          >
            {t("addHoliday")}
          </Button>
        </>
      }
    >
      <ErrorBanner error={holidays.error} />
      {holidays.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={t("noHolidays", { year })}
          body={t("noHolidaysBody")}
        />
      ) : (
        <TableWrap label={t("holidays")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("date")}</th>
                <th scope="col">{t("name")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((h) => (
                <tr key={h.id}>
                  <td>{formatDate(h.date)}</td>
                  <td>{h.name}</td>
                  <td className="cell-end">
                    <Button
                      icon={Pencil}
                      aria-label={t("editNamed", { name: h.name })}
                      onClick={() => {
                        save.reset();
                        setForm({ id: h.id, date: h.date, name: h.name });
                      }}
                    />
                    <Button
                      icon={Trash2}
                      aria-label={t("deleteNamed", { name: h.name })}
                      onClick={() => {
                        remove.reset();
                        setRemoving(h);
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal
        open={form !== null}
        title={form?.id ? t("editHoliday") : t("addHoliday")}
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
            <TextField
              label={t("date")}
              type="date"
              value={form.date}
              onChange={(event) => setForm({ ...form, date: event.target.value })}
              error={fieldError(save.error, "date")}
            />
            <TextField
              label={t("name")}
              value={form.name}
              maxLength={100}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              error={fieldError(save.error, "name")}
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
        open={removing !== null}
        danger
        title={t("deleteHolidayTitle", { name: removing?.name ?? "" })}
        body={t("deleteHolidayBody")}
        confirmLabel={t("delete")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </SectionCard>
  );
}

export function LeaveSettings() {
  const on = useLeaveOn("types");
  const { me } = useSession();
  if (!on || !can(me, "leave.type.manage")) return <NotFound />;
  return (
    <Page title={t("leaveSettings")} description={t("leaveSettingsDescription")}>
      <LeaveTypes />
      <Holidays />
    </Page>
  );
}
