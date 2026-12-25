/** Equipment issued to an employee: the Equipment tab, the dialogs to add and return an item, and
 * the helpers the onboarding tasks use (PO decision 2026-12-21). */
import { useToday } from "../financeData";
import {
  hrEmployeeEquipmentCreate,
  hrEmployeeEquipmentList,
  hrEmployeeEquipmentUpdate,
  hrMyEquipmentList,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CreditCard,
  IdCard,
  Laptop,
  Monitor,
  Package,
  Plus,
  Smartphone,
  type LucideIcon,
} from "lucide-react";
import { useState, type FormEvent } from "react";

import { ApiError, call } from "../api";
import { formatDate } from "../format";
import { as, EQUIPMENT_CONDITIONS, EQUIPMENT_KINDS, type HrEquipment } from "../hrData";
import { t, type MessageKey } from "../strings";
import { Modal } from "./Dialog";
import { TextArea } from "./LeaveBits";
import { useToast } from "./Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  SectionCard,
  SelectField,
  StatusPill,
  TextField,
  fieldError,
} from "./ui";

const ICONS: Record<string, LucideIcon> = {
  laptop: Laptop,
  desktop: Monitor,
  phone: Smartphone,
  sim: CreditCard,
  id_card: IdCard,
  access_card: IdCard,
  other: Package,
};

export function kindLabel(kind: string): string {
  return t(`hrEquipmentKind_${kind}` as MessageKey);
}

function useInvalidateEquipment() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: ["hr", "equipment"] });
    // An equipment task finishes by itself, so the checklists and task lists are stale too.
    await queryClient.invalidateQueries({ queryKey: ["hr", "onboarding"] });
    await queryClient.invalidateQueries({ queryKey: ["hr", "my-tasks"] });
    await queryClient.invalidateQueries({ queryKey: ["hr", "profile"] });
  };
}

/** Add equipment for an employee; ``kind`` preselects the kind (from an onboarding task). */
export function AddEquipmentDialog({
  employeeId,
  kind,
  onClose,
}: {
  employeeId: string;
  kind?: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const invalidate = useInvalidateEquipment();
  const [chosen, setChosen] = useState(kind && kind in ICONS ? kind : "laptop");
  const [model, setModel] = useState("");
  const [serial, setSerial] = useState("");
  const today = useToday();
  const [issued, setIssued] = useState(today);
  const [condition, setCondition] = useState("new");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () =>
      call(
        hrEmployeeEquipmentCreate({
          path: { employee_id: employeeId },
          body: {
            kind: chosen,
            make_model: model.trim(),
            serial_or_tag: serial.trim(),
            issued_on: issued,
            condition,
            ...(note.trim() ? { note: note.trim() } : {}),
          },
        }),
      ),
    onSuccess: async () => {
      await invalidate();
      toast(t("hrEquipmentAdded"));
      onClose();
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    const issues: Record<string, string> = {};
    if (!model.trim()) issues.make_model = t("hrEquipmentMakeRequired");
    if (!serial.trim()) issues.serial_or_tag = t("hrEquipmentSerialRequired");
    if (!issued) issues.issued_on = t("hrEquipmentDateRequired");
    setProblem(issues);
    if (Object.keys(issues).length === 0) create.mutate();
  }
  const message = (name: string) => problem[name] ?? fieldError(create.error, name);
  return (
    <Modal open title={t("hrAddEquipment")} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={submit}>
        <ErrorBanner
          error={
            create.error instanceof ApiError && create.error.details.length ? null : create.error
          }
        />
        <SelectField
          label={t("hrEquipmentKind")}
          value={chosen}
          onChange={(event) => setChosen(event.target.value)}
          options={EQUIPMENT_KINDS.map((k) => ({ value: k, label: kindLabel(k) }))}
          error={message("kind")}
        />
        <TextField
          label={t("hrEquipmentMakeModel")}
          value={model}
          maxLength={150}
          onChange={(event) => setModel(event.target.value)}
          error={message("make_model")}
        />
        <TextField
          label={t("hrEquipmentSerial")}
          value={serial}
          maxLength={100}
          spellCheck={false}
          autoCapitalize="characters"
          onChange={(event) => setSerial(event.target.value)}
          error={message("serial_or_tag")}
        />
        <div className="form-grid">
          <TextField
            label={t("hrEquipmentIssuedOn")}
            type="date"
            value={issued}
            onChange={(event) => setIssued(event.target.value)}
            error={message("issued_on")}
          />
          <SelectField
            label={t("hrEquipmentCondition")}
            value={condition}
            onChange={(event) => setCondition(event.target.value)}
            options={EQUIPMENT_CONDITIONS.map((c) => ({
              value: c,
              label: t(`hrCondition_${c}` as MessageKey),
            }))}
            error={message("condition")}
          />
        </div>
        <TextArea
          label={t("hrEquipmentNote")}
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
          error={message("note")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={create.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ReturnDialog({
  item,
  employeeId,
  onClose,
}: {
  item: HrEquipment;
  employeeId: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const invalidate = useInvalidateEquipment();
  const todayDate = useToday();
  const [returned, setReturned] = useState(todayDate);
  const [note, setNote] = useState("");
  const update = useMutation({
    mutationFn: () =>
      call(
        hrEmployeeEquipmentUpdate({
          path: { employee_id: employeeId, equipment_id: item.id },
          body: { returned_on: returned, return_note: note.trim() },
        }),
      ),
    onSuccess: async () => {
      await invalidate();
      toast(t("hrEquipmentReturnedToast"));
      onClose();
    },
  });
  return (
    <Modal open title={t("hrReturnTitle", { name: item.make_model })} onClose={onClose}>
      <form
        noValidate
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (returned) update.mutate();
        }}
      >
        <ErrorBanner
          error={
            update.error instanceof ApiError && update.error.details.length ? null : update.error
          }
        />
        <TextField
          label={t("hrReturnedOn")}
          type="date"
          min={item.issued_on}
          value={returned}
          onChange={(event) => setReturned(event.target.value)}
          error={fieldError(update.error, "returned_on")}
        />
        <TextArea
          label={t("hrReturnNote")}
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
          error={fieldError(update.error, "return_note")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={update.isPending}>
            {t("hrMarkReturned")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Equipment of one employee (``who``), or of the signed-in person (``"me"``, read only). */
export function EquipmentPanel({
  who,
  canManage,
  canAdd = canManage,
}: {
  who: string;
  canManage: boolean;
  /** Recording new equipment (a person who has left can still hand equipment back). */
  canAdd?: boolean;
}) {
  const mine = who === "me";
  const [adding, setAdding] = useState(false);
  const [returning, setReturning] = useState<HrEquipment | null>(null);
  const list = useQuery({
    queryKey: ["hr", "equipment", who],
    retry: false,
    queryFn: async () =>
      as<HrEquipment[]>(
        await call(
          mine ? hrMyEquipmentList() : hrEmployeeEquipmentList({ path: { employee_id: who } }),
        ),
      ),
  });
  const rows = list.data ?? [];
  return (
    <SectionCard
      title={t("hrEquipmentTitle")}
      actions={
        canAdd && !mine ? (
          <Button icon={Plus} onClick={() => setAdding(true)}>
            {t("hrAddEquipment")}
          </Button>
        ) : undefined
      }
    >
      <p className="muted">{t(mine ? "hrEquipmentMineIntro" : "hrEquipmentIntro")}</p>
      {list.isPending ? (
        <Loading />
      ) : list.error ? (
        <ErrorBanner error={list.error} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Package}
          title={t("hrEquipmentEmpty")}
          body={mine ? undefined : t("hrEquipmentEmptyBody")}
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">{t("hrEquipmentTable")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("hrEquipmentItem")}</th>
                <th scope="col">{t("hrEquipmentIssuedOn")}</th>
                <th scope="col">{t("hrEquipmentCondition")}</th>
                <th scope="col">{t("hrEquipmentStatus")}</th>
                {canManage && !mine ? (
                  <th scope="col">
                    <span className="sr-only">{t("actions")}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => {
                const Icon = ICONS[item.kind] ?? Package;
                return (
                  <tr key={item.id}>
                    <td>
                      <div className="hr-equipment-item">
                        <Icon size={18} aria-hidden="true" />
                        <span>
                          <strong>{item.make_model}</strong>
                          <span className="muted hr-equipment-serial">
                            {kindLabel(item.kind)} · {item.serial_or_tag}
                          </span>
                          {item.note ? <span className="muted">{item.note}</span> : null}
                        </span>
                      </div>
                    </td>
                    <td>{formatDate(item.issued_on)}</td>
                    <td>{t(`hrCondition_${item.condition}` as MessageKey)}</td>
                    <td>
                      {item.status === "returned" && item.returned_on ? (
                        <>
                          <StatusPill tone="neutral">
                            {t("hrEquipmentReturned", { date: formatDate(item.returned_on) })}
                          </StatusPill>
                          {item.return_note ? (
                            <span className="muted hr-equipment-serial">{item.return_note}</span>
                          ) : null}
                        </>
                      ) : (
                        <StatusPill tone="success">{t("hrEquipmentIssued")}</StatusPill>
                      )}
                    </td>
                    {canManage && !mine ? (
                      <td>
                        {item.status === "issued" ? (
                          <Button kind="ghost" onClick={() => setReturning(item)}>
                            {t("hrMarkReturned")}
                            <span className="sr-only"> {item.make_model}</span>
                          </Button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {adding ? <AddEquipmentDialog employeeId={who} onClose={() => setAdding(false)} /> : null}
      {returning ? (
        <ReturnDialog item={returning} employeeId={who} onClose={() => setReturning(null)} />
      ) : null}
    </SectionCard>
  );
}
