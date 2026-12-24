/**
 * Choice lists the organization maintains (departments, branches) with "add new" inline, the way
 * the job title field works: type a name that is not there and the last row offers to add it. The
 * row opens a small form; on save the new item is created, the lists reload and it is selected.
 * Only people who may manage departments or branches are offered the row.
 */
import {
  branchesCreate,
  departmentsCreate,
  type Branch,
  type Department,
} from "@orgflow/api-client";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { createPortal } from "react-dom";

import { call } from "../api";
import {
  branchOptions,
  countryOptions,
  departmentComboOptions,
  useBranches,
  useDepartments,
  useOrganizationCountry,
  useReferenceData,
} from "../data";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { Combobox, type ComboOption } from "./Combobox";
import { Modal } from "./Dialog";
import { useToast } from "./Toast";
import { Button, ErrorBanner, TextField, fieldError } from "./ui";

// The dialog is a child of the page form in the React tree; stop its events there.
const own = (handler: () => void) => (event: FormEvent) => {
  event.preventDefault();
  event.stopPropagation();
  handler();
};

function NewDepartmentDialog({
  name,
  onClose,
  onCreated,
}: {
  name: string;
  onClose: () => void;
  onCreated: (department: Department) => void;
}) {
  const queryClient = useQueryClient();
  const departments = useDepartments();
  const [draft, setDraft] = useState({ name, parent: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!draft.name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const made = await call(
        departmentsCreate({
          body: { name: draft.name.trim(), parent_id: draft.parent || null },
        }),
      );
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
      onCreated(made);
    } catch (caught) {
      setError(caught);
    }
    setBusy(false);
  }
  return createPortal(
    <Modal open title={t("newDepartmentDialog")} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={own(() => void save())}>
        <ErrorBanner error={error} />
        <TextField
          label={t("name")}
          value={draft.name}
          autoFocus
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          error={
            fieldError(error, "name") ??
            (draft.name.trim() ? undefined : t("departmentNameRequired"))
          }
        />
        <Combobox
          label={t("parentOptional")}
          value={draft.parent}
          onChange={(value) => setDraft({ ...draft, parent: value })}
          options={departmentComboOptions(departments.data)}
          placeholder={t("noParent")}
          clearable
          error={fieldError(error, "parent_id")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={busy}>
            {t("createAndUse")}
          </Button>
        </div>
      </form>
    </Modal>,
    document.body,
  );
}

function NewBranchDialog({
  name,
  onClose,
  onCreated,
}: {
  name: string;
  onClose: () => void;
  onCreated: (branch: Branch) => void;
}) {
  const queryClient = useQueryClient();
  const reference = useReferenceData();
  const organizationCountry = useOrganizationCountry();
  const [draft, setDraft] = useState<{ name: string; city: string; country: string | null }>({
    name,
    city: "",
    country: null,
  });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const country = draft.country ?? organizationCountry ?? "";
  async function save() {
    if (!draft.name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const made = await call(
        branchesCreate({
          body: { name: draft.name.trim(), city: draft.city.trim(), country },
        }),
      );
      await queryClient.invalidateQueries({ queryKey: ["branches"] });
      onCreated(made);
    } catch (caught) {
      setError(caught);
    }
    setBusy(false);
  }
  return createPortal(
    <Modal open title={t("newBranchDialog")} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={own(() => void save())}>
        <ErrorBanner error={error} />
        <TextField
          label={t("name")}
          value={draft.name}
          autoFocus
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          error={
            fieldError(error, "name") ?? (draft.name.trim() ? undefined : t("branchNameRequired"))
          }
        />
        <TextField
          label={t("city")}
          value={draft.city}
          onChange={(e) => setDraft({ ...draft, city: e.target.value })}
          error={fieldError(error, "city")}
        />
        <Combobox
          label={t("country")}
          value={country}
          onChange={(value) => setDraft({ ...draft, country: value })}
          options={countryOptions(reference.data)}
          placeholder={t("selectCountry")}
          clearable
          error={fieldError(error, "country")}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={busy}>
            {t("createAndUse")}
          </Button>
        </div>
      </form>
    </Modal>,
    document.body,
  );
}

type SelectProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
  placeholder?: string;
  clearable?: boolean;
  required?: boolean;
};

export function DepartmentSelect({
  extra = [],
  exclude,
  ...props
}: SelectProps & { extra?: ComboOption[]; exclude?: string }) {
  const { me } = useSession();
  const toast = useToast();
  const departments = useDepartments();
  const [adding, setAdding] = useState<string | null>(null);
  const mayAdd = can(me, "organization.department.manage");
  const options = [
    ...extra,
    ...departmentComboOptions(departments.data).filter((o) => o.value !== exclude),
  ];
  return (
    <>
      <Combobox
        {...props}
        options={options}
        placeholder={props.placeholder ?? t("selectDepartment")}
        createLabel={mayAdd ? (text) => t("addDepartmentNamed", { name: text }) : undefined}
        onCreate={mayAdd ? setAdding : undefined}
      />
      {adding !== null ? (
        <NewDepartmentDialog
          name={adding}
          onClose={() => setAdding(null)}
          onCreated={(made) => {
            setAdding(null);
            props.onChange(made.id);
            toast(t("departmentAddedAndChosen"));
          }}
        />
      ) : null}
    </>
  );
}

export function BranchSelect(props: SelectProps) {
  const { me } = useSession();
  const toast = useToast();
  const branches = useBranches();
  const [adding, setAdding] = useState<string | null>(null);
  const mayAdd = can(me, "organization.branch.manage");
  return (
    <>
      <Combobox
        {...props}
        options={branchOptions(branches.data)}
        placeholder={props.placeholder ?? t("selectBranch")}
        createLabel={mayAdd ? (text) => t("addBranchNamed", { name: text }) : undefined}
        onCreate={mayAdd ? setAdding : undefined}
      />
      {adding !== null ? (
        <NewBranchDialog
          name={adding}
          onClose={() => setAdding(null)}
          onCreated={(made) => {
            setAdding(null);
            props.onChange(made.id);
            toast(t("branchAddedAndChosen"));
          }}
        />
      ) : null}
    </>
  );
}
