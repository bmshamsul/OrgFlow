import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { ApiError } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { BranchSelect, DepartmentSelect } from "../components/OrgChoice";
import { RichTextEditor } from "../components/RichTextEditor";
import { Tabs } from "../components/Tabs";
import { useToast } from "../components/Toast";
import {
  Button,
  DetailList,
  ErrorBanner,
  IconButton,
  Loading,
  Page,
  SectionCard,
  SelectField,
  Switch,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { formatDate, formatDateTime } from "../format";
import {
  EMPLOYMENT_TYPES,
  rapi,
  typeLabel,
  useOpening,
  useRecruitOn,
  type Interview,
  type Opening,
} from "../recruitData";
import { t } from "../strings";
import { Pipeline } from "./RecruitPipeline";
import { StatusBadge } from "./RecruitOpenings";
import { NotFound } from "./Status";

type Draft = {
  title: string;
  department_id: string;
  branch_id: string;
  headcount: string;
  employment_type: string;
  location_text: string;
  closing_date: string;
  show_salary: boolean;
  salary_min: string;
  salary_max: string;
  currency: string;
  description: string;
  requirements: string;
};

const draftOf = (o: Opening): Draft => ({
  title: o.title,
  department_id: o.department.id,
  branch_id: o.branch?.id ?? "",
  headcount: String(o.headcount),
  employment_type: o.employment_type,
  location_text: o.location_text,
  closing_date: o.closing_date ?? "",
  show_salary: o.show_salary,
  salary_min: o.salary_min ?? "",
  salary_max: o.salary_max ?? "",
  currency: o.currency,
  description: o.description,
  requirements: o.requirements,
});

function Details({ opening }: { opening: Opening }) {
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => draftOf(opening));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const editable = opening.status !== "closed";
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["recruitment"] });
  const save = useMutation({
    mutationFn: () =>
      rapi<Opening>(`recruitment/openings/${opening.id}`, "PATCH", {
        ...draft,
        headcount: Number(draft.headcount || "0"),
        branch_id: draft.branch_id || null,
        closing_date: draft.closing_date || null,
        salary_min: draft.salary_min || null,
        salary_max: draft.salary_max || null,
      }),
    onSuccess: async () => {
      await refresh();
      toast(t("recSaved"));
    },
  });
  const act = useMutation({
    mutationFn: ({ action }: { action: string; message: string }) =>
      rapi<Opening>(`recruitment/openings/${opening.id}/${action}`, "POST"),
    onSuccess: async (_data, { message }) => {
      await refresh();
      toast(message);
    },
  });
  const remove = useMutation({
    mutationFn: () => rapi(`recruitment/openings/${opening.id}`, "DELETE"),
    onSuccess: async () => {
      await refresh();
      navigate("/recruitment/openings");
    },
  });
  const set =
    <K extends keyof Draft>(name: K) =>
    (value: Draft[K]) =>
      setDraft((old) => ({ ...old, [name]: value }));
  const server = save.error ?? act.error ?? remove.error;
  const link = `${window.location.origin}${opening.careers_path}`;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
      noValidate
      className="stack"
    >
      <ErrorBanner error={server} />
      <SectionCard
        title={t("recTabDetails")}
        actions={
          <div className="button-row">
            {opening.status === "draft" ? (
              <Button
                kind="primary"
                onClick={() => act.mutate({ action: "publish", message: t("recPublishedToast") })}
              >
                {t("recPublish")}
              </Button>
            ) : null}
            {opening.status === "published" ? (
              <Button
                onClick={() =>
                  act.mutate({ action: "unpublish", message: t("recUnpublishedToast") })
                }
              >
                {t("recUnpublish")}
              </Button>
            ) : null}
            {opening.status !== "closed" ? (
              <Button onClick={() => act.mutate({ action: "close", message: t("recClosedToast") })}>
                {t("recClose")}
              </Button>
            ) : (
              <Button onClick={() => act.mutate({ action: "reopen", message: t("recSaved") })}>
                {t("recReopen")}
              </Button>
            )}
            {opening.status === "draft" && opening.candidate_count === 0 ? (
              <Button kind="danger" icon={Trash2} onClick={() => setConfirmDelete(true)}>
                {t("recDeleteDraft")}
              </Button>
            ) : null}
          </div>
        }
      >
        <DetailList
          rows={[
            { label: t("status"), value: <StatusBadge status={opening.status} /> },
            {
              label: t("recPublicLink"),
              value:
                opening.status === "published" ? (
                  <a href={opening.careers_path} target="_blank" rel="noreferrer">
                    {link}
                  </a>
                ) : null,
            },
            { label: t("recPublishedAt"), value: formatDate(opening.published_at) },
            { label: t("recHiringManager"), value: opening.hiring_manager?.name },
          ]}
        />
      </SectionCard>
      <SectionCard title={t("recPositionTitle")}>
        <div className="form-grid">
          <TextField
            label={t("recPositionTitle")}
            required
            disabled={!editable}
            value={draft.title}
            onChange={(e) => set("title")(e.target.value)}
            error={fieldError(server, "title")}
          />
          <DepartmentSelect
            label={t("recDepartment")}
            required
            value={draft.department_id}
            onChange={set("department_id")}
            error={fieldError(server, "department_id")}
          />
          <BranchSelect
            label={t("recOffice")}
            value={draft.branch_id}
            onChange={set("branch_id")}
            clearable
          />
          <TextField
            label={t("recHeadcount")}
            type="number"
            min={1}
            step={1}
            value={draft.headcount}
            onChange={(e) => set("headcount")(e.target.value)}
            error={fieldError(server, "headcount")}
          />
          <SelectField
            label={t("recEmploymentType")}
            value={draft.employment_type}
            onChange={(e) => set("employment_type")(e.target.value)}
            options={EMPLOYMENT_TYPES.map((value) => ({ value, label: typeLabel(value) }))}
          />
          <TextField
            label={t("recLocation")}
            value={draft.location_text}
            onChange={(e) => set("location_text")(e.target.value)}
            error={fieldError(server, "location_text")}
          />
          <TextField
            label={t("recClosing")}
            type="date"
            value={draft.closing_date}
            onChange={(e) => set("closing_date")(e.target.value)}
            error={fieldError(server, "closing_date")}
          />
        </div>
      </SectionCard>
      <SectionCard title={t("recOfferSalary")} description={t("recSalaryHint")}>
        <div className="form-grid">
          <TextField
            label={t("recSalaryMin")}
            type="number"
            value={draft.salary_min}
            onChange={(e) => set("salary_min")(e.target.value)}
            error={fieldError(server, "salary_min")}
          />
          <TextField
            label={t("recSalaryMax")}
            type="number"
            value={draft.salary_max}
            onChange={(e) => set("salary_max")(e.target.value)}
            error={fieldError(server, "salary_max")}
          />
          <TextField
            label={t("recCurrency")}
            maxLength={3}
            value={draft.currency}
            onChange={(e) => set("currency")(e.target.value)}
            error={fieldError(server, "currency")}
          />
          <div>
            <Switch
              label={t("recShowSalary")}
              checked={draft.show_salary}
              onChange={(e) => set("show_salary")(e.target.checked)}
            />
            <small className="field-hint">{t("recShowSalaryHint")}</small>
          </div>
        </div>
      </SectionCard>
      <SectionCard title={t("recDescription")}>
        <RichTextEditor
          label={t("recDescription")}
          value={draft.description}
          onChange={set("description")}
          maxLength={8000}
        />
        <small className="field-hint">{t("recDescriptionHint")}</small>
        {fieldError(server, "description") ? (
          <small className="field-error">{fieldError(server, "description")}</small>
        ) : null}
        <RichTextEditor
          label={t("recRequirements")}
          value={draft.requirements}
          onChange={set("requirements")}
          maxLength={8000}
        />
      </SectionCard>
      {editable ? (
        <div className="button-row">
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("save")}
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmDelete}
        title={t("recDeleteDraft")}
        confirmLabel={t("delete")}
        danger
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          remove.mutate();
        }}
      >
        {opening.title}
      </ConfirmDialog>
    </form>
  );
}

function OpeningInterviews({ opening }: { opening: Opening }) {
  const list = useQuery({
    queryKey: ["recruitment", "opening-interviews", opening.id],
    queryFn: () => rapi<Interview[]>(`recruitment/openings/${opening.id}/interviews`),
  });
  if (list.isLoading) return <Loading />;
  return (
    <SectionCard flush>
      <ErrorBanner error={list.error} />
      {list.data && list.data.length === 0 ? (
        <p className="muted pad">{t("recNoInterviews")}</p>
      ) : (
        <TableWrap label={t("recInterviews")}>
          <table className="table">
            <thead>
              <tr>
                <th>{t("recCandidateName")}</th>
                <th>{t("recWhen")}</th>
                <th>{t("recPlace")}</th>
                <th>{t("recScorecards")}</th>
                <th>{t("status")}</th>
              </tr>
            </thead>
            <tbody>
              {list.data?.map((row) => (
                <tr key={row.id}>
                  <td>
                    <Link to={`/recruitment/candidates/${row.candidate.id}`}>
                      {row.candidate.name}
                    </Link>
                  </td>
                  <td>{formatDateTime(row.scheduled_at)}</td>
                  <td>{row.place}</td>
                  <td>
                    {row.scorecards.filter((c) => c.submitted_at).length}/{row.scorecards.length}
                  </td>
                  <td>{row.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </SectionCard>
  );
}

function OpeningSettings({ opening }: { opening: Opening }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [stages, setStages] = useState(() =>
    opening.stages.map((s) => ({ id: s.id as string | undefined, name: s.name, kind: s.kind })),
  );
  const [criteria, setCriteria] = useState([...opening.criteria]);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["recruitment"] });
  const saveStages = useMutation({
    mutationFn: () =>
      rapi(`recruitment/openings/${opening.id}/stages`, "PUT", {
        stages: stages.map((s) => ({ id: s.id, name: s.name })),
      }),
    onSuccess: async () => {
      await refresh();
      toast(t("recSaved"));
    },
  });
  const saveCriteria = useMutation({
    mutationFn: () =>
      rapi(`recruitment/openings/${opening.id}`, "PATCH", {
        criteria: criteria.map((c) => c.trim()),
      }),
    onSuccess: async () => {
      await refresh();
      toast(t("recSaved"));
    },
  });
  const swap = (index: number, other: number) =>
    setStages((old) => {
      const copy = [...old];
      const a = copy[index];
      const b = copy[other];
      if (!a || !b) return old;
      copy[index] = b;
      copy[other] = a;
      return copy;
    });
  return (
    <div className="stack">
      <SectionCard title={t("recStagesTitle")} description={t("recStagesHint")}>
        <ErrorBanner error={saveStages.error} />
        <ul className="plain-list">
          {stages.map((stage, index) => (
            <li key={stage.id ?? `new-${index}`} className="row-edit">
              <TextField
                label={t("recStageName")}
                value={stage.name}
                onChange={(e) =>
                  setStages((old) =>
                    old.map((s, i) => (i === index ? { ...s, name: e.target.value } : s)),
                  )
                }
              />
              <IconButton
                icon={ArrowUp}
                label={t("recMoveUp", { name: stage.name })}
                onClick={() => swap(index, index - 1)}
                disabled={index === 0}
              />
              <IconButton
                icon={ArrowDown}
                label={t("recMoveDown", { name: stage.name })}
                onClick={() => swap(index, index + 1)}
                disabled={index === stages.length - 1}
              />
              {["applied", "hired", "rejected"].includes(stage.kind) ? null : (
                <IconButton
                  icon={Trash2}
                  label={t("recRemoveStage", { name: stage.name })}
                  onClick={() => setStages((old) => old.filter((_, i) => i !== index))}
                />
              )}
            </li>
          ))}
        </ul>
        <div className="button-row">
          <Button
            icon={Plus}
            onClick={() => setStages((old) => [...old, { id: undefined, name: "", kind: "other" }])}
          >
            {t("recAddStage")}
          </Button>
          <Button kind="primary" onClick={() => saveStages.mutate()} busy={saveStages.isPending}>
            {t("save")}
          </Button>
        </div>
      </SectionCard>
      <SectionCard title={t("recCriteriaTitle")} description={t("recCriteriaHint")}>
        <ErrorBanner error={saveCriteria.error} />
        <ul className="plain-list">
          {criteria.map((criterion, index) => (
            <li key={index} className="row-edit">
              <TextField
                label={t("recCriterion")}
                value={criterion}
                onChange={(e) =>
                  setCriteria((old) => old.map((c, i) => (i === index ? e.target.value : c)))
                }
              />
              <IconButton
                icon={Trash2}
                label={t("recRemoveCriterion", { name: criterion })}
                onClick={() => setCriteria((old) => old.filter((_, i) => i !== index))}
              />
            </li>
          ))}
        </ul>
        <div className="button-row">
          <Button icon={Plus} onClick={() => setCriteria((old) => [...old, ""])}>
            {t("recAddCriterion")}
          </Button>
          <Button
            kind="primary"
            onClick={() => saveCriteria.mutate()}
            busy={saveCriteria.isPending}
          >
            {t("save")}
          </Button>
        </div>
      </SectionCard>
    </div>
  );
}

export function OpeningPage() {
  const { id } = useParams();
  const on = useRecruitOn("openings");
  const opening = useOpening(on ? id : undefined);
  const [params, setParams] = useSearchParams();
  if (!on) return <NotFound />;
  if (opening.isLoading) return <Loading />;
  if (opening.error instanceof ApiError && opening.error.status === 404) return <NotFound />;
  const found = opening.data;
  if (!found) return <ErrorBanner error={opening.error} />;
  return (
    <Page
      title={found.title}
      description={`${found.department.name}${found.branch ? `, ${found.branch.name}` : ""}`}
      back={{ to: "/recruitment/openings", label: t("recOpeningsTitle") }}
      actions={<StatusBadge status={found.status} />}
    >
      <Tabs
        label={t("recSections")}
        active={params.get("tab") ?? "details"}
        onChange={(key) => setParams({ tab: key }, { replace: true })}
        tabs={[
          {
            key: "details",
            label: t("recTabDetails"),
            panel: <Details key={found.id + found.status} opening={found} />,
          },
          {
            key: "candidates",
            label: `${t("recTabCandidates")} (${found.candidate_count})`,
            panel: <Pipeline opening={found} />,
          },
          {
            key: "interviews",
            label: t("recTabInterviews"),
            panel: <OpeningInterviews opening={found} />,
          },
          {
            key: "settings",
            label: t("recTabSettings"),
            panel: <OpeningSettings key={found.stages.map((s) => s.id).join()} opening={found} />,
          },
        ]}
      />
    </Page>
  );
}
