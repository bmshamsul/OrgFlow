/** The Exit tab of an employee profile: start an exit, see its dates and the private notes, and
 * follow the offboarding checklist and the final settlement (delivery B). */
import {
  hrEmployeeExitCancel,
  hrEmployeeExitStart,
  hrEmployeeExitUpdate,
} from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LogOut, Pencil } from "lucide-react";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { formatDate } from "../format";
import { statusLabel, useEmployeeExit, useExitTypes, type ExitRow } from "../offboardingData";
import { canFor } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { ConfirmDialog, Modal } from "./Dialog";
import { EmployeePicker, type PersonRef } from "./EmployeePicker";
import { FormProblem, useFormGuard } from "./formFocus";
import { OnboardingPanel } from "./HrTabs";
import { TextArea } from "./LeaveBits";
import { useToast } from "./Toast";
import {
  Button,
  ButtonLink,
  EmptyState,
  ErrorBanner,
  Loading,
  SectionCard,
  SelectField,
  StatusPill,
  Switch,
  TextField,
  fieldError,
} from "./ui";

const REHIRE = [
  { value: "", label: "exitRehireUnknown" },
  { value: "yes", label: "exitRehireYes" },
  { value: "no", label: "exitRehireNo" },
] as const;

const rehireValue = (value: boolean | null | undefined): string =>
  value === true ? "yes" : value === false ? "no" : "";

function ExitDialog({
  employeeId,
  exit,
  onClose,
}: {
  employeeId: string;
  exit: ExitRow | null;
  onClose: () => void;
}) {
  const formGuard = useFormGuard();
  const toast = useToast();
  const { me } = useSession();
  const queryClient = useQueryClient();
  const types = useExitTypes(true);
  const mayWritePrivate = canFor(me, "hr.private.update", employeeId);
  const [type, setType] = useState(exit?.exit_type.key ?? "");
  const [notice, setNotice] = useState(exit?.notice_given_on ?? "");
  const [lastDay, setLastDay] = useState(exit?.last_working_day ?? "");
  const [rehire, setRehire] = useState(rehireValue(exit?.rehire_eligible));
  const [deactivate, setDeactivate] = useState(exit?.deactivate_account ?? true);
  const [reason, setReason] = useState(exit?.reason ?? "");
  const [notes, setNotes] = useState(exit?.interview_notes ?? "");
  const [replacement, setReplacement] = useState<PersonRef | null>(null);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        exit_type: type,
        notice_given_on: notice || null,
        last_working_day: lastDay,
        rehire_eligible: rehire === "" ? null : rehire === "yes",
        deactivate_account: deactivate,
        ...(mayWritePrivate ? { reason: reason.trim(), interview_notes: notes.trim() } : {}),
      };
      return exit
        ? call(hrEmployeeExitUpdate({ path: { employee_id: employeeId }, body }))
        : call(
            hrEmployeeExitStart({
              path: { employee_id: employeeId },
              body: { ...body, ...(replacement ? { replacement_manager_id: replacement.id } : {}) },
            }),
          );
    },
    onSuccess: async () => {
      toast(exit ? t("exitSaved") : t("exitStarted"));
      await queryClient.invalidateQueries({ queryKey: ["hr"] });
      await queryClient.invalidateQueries({ queryKey: ["employee"] });
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (
      !formGuard.check([
        [!!type, t("exitTypeRequired")],
        [!!lastDay, t("exitDayRequired")],
      ])
    )
      return;
    save.mutate();
  };
  const choices = (types.data ?? [])
    .filter((x) => x.is_active || x.key === exit?.exit_type.key)
    .map((x) => ({ value: x.key, label: x.name }));
  return (
    <Modal open wide title={exit ? t("exitTab") : t("exitStartTitle")} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={submit}>
        {exit ? null : <p className="muted">{t("exitIntro")}</p>}
        <ErrorBanner error={save.error} />
        <div className="form-grid">
          <SelectField
            label={t("exitType")}
            value={type}
            required
            onChange={(event) => setType(event.target.value)}
            options={[{ value: "", label: t("choose") }, ...choices]}
            error={fieldError(save.error, "exit_type")}
          />
          <TextField
            label={t("exitLastDay")}
            type="date"
            required
            value={lastDay}
            disabled={exit?.status === "ended"}
            onChange={(event) => setLastDay(event.target.value)}
            error={fieldError(save.error, "last_working_day")}
          />
          <TextField
            label={t("exitNoticeGiven")}
            type="date"
            value={notice}
            onChange={(event) => setNotice(event.target.value)}
            error={fieldError(save.error, "notice_given_on")}
          />
          <SelectField
            label={t("exitRehire")}
            value={rehire}
            onChange={(event) => setRehire(event.target.value)}
            options={REHIRE.map((o) => ({ value: o.value, label: t(o.label) }))}
          />
        </div>
        <Switch
          label={t("exitDeactivate")}
          checked={deactivate}
          onChange={(event) => setDeactivate(event.target.checked)}
        />
        {exit ? null : (
          <EmployeePicker
            label={t("exitReplacement")}
            value={replacement}
            exclude={employeeId}
            onChange={setReplacement}
          />
        )}
        {mayWritePrivate ? (
          <>
            <TextArea
              label={t("exitReason")}
              value={reason}
              maxLength={1000}
              onChange={(event) => setReason(event.target.value)}
              error={fieldError(save.error, "reason")}
            />
            <TextArea
              label={t("exitInterviewNotes")}
              value={notes}
              maxLength={4000}
              onChange={(event) => setNotes(event.target.value)}
              error={fieldError(save.error, "interview_notes")}
            />
          </>
        ) : null}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <FormProblem problem={formGuard.problem} />
          <Button kind="primary" type="submit" busy={save.isPending}>
            {exit ? t("exitSave") : t("exitStart")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ExitPanel({ employeeId, active }: { employeeId: string; active: boolean }) {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const exit = useEmployeeExit(employeeId);
  const [dialog, setDialog] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancel = useMutation({
    mutationFn: () => call(hrEmployeeExitCancel({ path: { employee_id: employeeId } })),
    onSuccess: async () => {
      setCancelling(false);
      toast(t("exitCancelled"));
      await queryClient.invalidateQueries({ queryKey: ["hr"] });
    },
  });
  const data = exit.data;
  const maySettle = canFor(me, "payroll.settlement.manage", employeeId);
  return (
    <div className="tab-stack">
      <SectionCard
        title={t("exitTab")}
        actions={
          !data && active ? (
            <Button kind="primary" icon={LogOut} onClick={() => setDialog(true)}>
              {t("exitStart")}
            </Button>
          ) : data && data.status !== "cancelled" ? (
            <>
              <Button icon={Pencil} onClick={() => setDialog(true)}>
                {t("edit")}
              </Button>
              {data.status === "planned" ? (
                <Button kind="ghost" onClick={() => setCancelling(true)}>
                  {t("exitCancel")}
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      >
        {exit.isPending ? (
          <Loading />
        ) : exit.error ? (
          <ErrorBanner error={exit.error} />
        ) : !data ? (
          <EmptyState
            icon={LogOut}
            title={t("exitNoExit")}
            body={active ? t("exitIntro") : undefined}
          />
        ) : (
          <dl className="detail-list" data-testid="exit-details">
            <div>
              <dt>{t("exitType")}</dt>
              <dd>
                {data.exit_type.name}{" "}
                <StatusPill tone={data.status === "ended" ? "neutral" : "warning"}>
                  {data.status === "ended"
                    ? t("exitStatusEnded")
                    : data.status === "cancelled"
                      ? t("exitStatusCancelled")
                      : t("exitStatusPlanned")}
                </StatusPill>
              </dd>
            </div>
            <div>
              <dt>{t("exitNoticeGiven")}</dt>
              <dd>{data.notice_given_on ? formatDate(data.notice_given_on) : "—"}</dd>
            </div>
            <div>
              <dt>{t("exitLastDay")}</dt>
              <dd>
                {formatDate(data.last_working_day)}
                {data.status === "planned"
                  ? ` · ${t("exitEndsOn", { date: formatDate(data.last_working_day) })}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>{t("exitRehire")}</dt>
              <dd>
                {t(
                  REHIRE.find((o) => o.value === rehireValue(data.rehire_eligible))?.label ??
                    "exitRehireUnknown",
                )}
              </dd>
            </div>
            {data.can_see_private ? (
              <>
                <div>
                  <dt>{t("exitReason")}</dt>
                  <dd>{data.reason || "—"}</dd>
                </div>
                <div>
                  <dt>{t("exitInterviewNotes")}</dt>
                  <dd>{data.interview_notes || "—"}</dd>
                </div>
              </>
            ) : (
              <div>
                <dt>{t("exitReason")}</dt>
                <dd className="muted">{t("exitPrivateHidden")}</dd>
              </div>
            )}
            <div>
              <dt>{t("exitSettlement")}</dt>
              <dd>
                {data.settlement_status
                  ? statusLabel(data.settlement_status)
                  : t("exitSettlementNone")}
                {maySettle ? (
                  <>
                    {" "}
                    <ButtonLink to="/payroll/settlements">{t("exitSettlementOpen")}</ButtonLink>
                  </>
                ) : null}
              </dd>
            </div>
          </dl>
        )}
      </SectionCard>
      {data && data.status !== "cancelled" && canFor(me, "hr.onboarding.view", employeeId) ? (
        <OnboardingPanel employeeId={employeeId} active={active} purpose="offboarding" />
      ) : null}
      {dialog ? (
        <ExitDialog employeeId={employeeId} exit={data ?? null} onClose={() => setDialog(false)} />
      ) : null}
      <ConfirmDialog
        open={cancelling}
        danger
        title={t("exitCancelTitle")}
        body={t("exitCancelBody")}
        confirmLabel={t("exitCancel")}
        busy={cancel.isPending}
        error={<ErrorBanner error={cancel.error} />}
        onCancel={() => {
          setCancelling(false);
          cancel.reset();
        }}
        onConfirm={() => cancel.mutate()}
      />
    </div>
  );
}
