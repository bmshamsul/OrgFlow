import { orgYear } from "../orgDate";
import {
  filesUpload,
  leaveApplicationsCancel,
  leaveApplicationsGet,
  leaveMyApplicationsCancel,
  leaveMyApplicationsCreate,
  leaveMyApplicationsGet,
  leaveMyApplicationsList,
  leaveMyApplicationsResubmit,
  leaveMyBalances,
  leaveMyPreview,
  type LeaveApplication,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, ChevronLeft, ChevronRight, Paperclip, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { ApiError, call } from "../api";
import { sizeLimit } from "../commData";
import { Combobox } from "../components/Combobox";
import { ConfirmDialog } from "../components/Dialog";
import { PrintButton } from "../components/PrintPdf";
import {
  DayRangeCalendar,
  describeSelection,
  parseDay,
  type BookedDay,
} from "../components/DayRangeCalendar";
import {
  AttachmentList,
  RequestStatus,
  TextArea,
  TypeDot,
  TypeLabel,
} from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  Button,
  ButtonLink,
  Checkbox,
  DetailList,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Notice,
  Page,
  Pager,
  SectionCard,
  SkeletonRows,
  TableWrap,
  fieldError,
  rowOpener,
} from "../components/ui";
import { formatDateTime } from "../format";
import {
  as,
  formatDays,
  formatRange,
  isoDate,
  useHolidays,
  useLeaveOn,
  useLeaveTypes,
  type Attachment,
  type PersonBrief,
  type Problem,
  type TypeRef,
  type YearPreview,
} from "../leaveData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";
import { FormProblem, useFormGuard } from "../components/formFocus";
import { useQueryPage } from "../queryState";

const PAGE_SIZE = 10;

function missingEmployee(error: unknown): boolean {
  return error instanceof ApiError && error.details.some((detail) => detail.code === "NO_EMPLOYEE");
}

function useRefreshLeave() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["leave"] });
    void queryClient.invalidateQueries({ queryKey: ["approvals"] });
    void queryClient.invalidateQueries({ queryKey: ["notifications"] });
  };
}

// --- my leave -----------------------------------------------------------------------------------

function Balances() {
  const { me } = useSession();
  const thisYear = orgYear(me);
  const [year, setYear] = useState(thisYear);
  const list = useQuery({
    queryKey: ["leave", "balances", year],
    queryFn: () => call(leaveMyBalances({ query: { year } })),
    retry: false,
  });
  return (
    <SectionCard
      title={t("myBalances")}
      actions={
        <div className="year-switch" role="group" aria-label={t("leaveYear")}>
          <Button
            icon={ChevronLeft}
            aria-label={t("previousYear")}
            onClick={() => setYear(year - 1)}
          />
          <span className="year-value" aria-live="polite">
            {year}
          </span>
          <Button
            icon={ChevronRight}
            aria-label={t("nextYear")}
            onClick={() => setYear(year + 1)}
          />
        </div>
      }
    >
      <ErrorBanner error={missingEmployee(list.error) ? null : list.error} />
      {list.isPending ? (
        <Loading />
      ) : (list.data ?? []).length === 0 ? (
        <p className="muted">{t("noBalances")}</p>
      ) : (
        <ul className="balance-grid">
          {(list.data ?? []).map((b) => {
            const type = as<TypeRef>(b.leave_type);
            const total = Number(b.entitlement) + Number(b.carried) + Number(b.adjusted);
            return (
              <li key={type.id} className="balance-card" aria-label={type.name}>
                <p className="balance-type">
                  <TypeDot color={type.color} />
                  {type.name}
                </p>
                <p className="balance-value">
                  <span className="balance-number">{formatDays(b.available)}</span>
                  <span className="balance-unit"> {t("daysAvailable")}</span>
                </p>
                <p className="muted balance-detail">
                  {t("usedOfTotal", { used: formatDays(b.used), total: formatDays(total) })}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

function Applications() {
  const refresh = useRefreshLeave();
  const toast = useToast();
  const navigate = useNavigate();
  const [status, setStatus] = useState("");
  const [page, setPage] = useQueryPage("apps.");
  const [cancelling, setCancelling] = useState<LeaveApplication | null>(null);
  const list = useQuery({
    queryKey: ["leave", "mine", { status, page }],
    queryFn: () =>
      call(
        leaveMyApplicationsList({
          query: { page, page_size: PAGE_SIZE, status: status || undefined },
        }),
      ),
    retry: false,
  });
  const cancel = useMutation({
    mutationFn: (id: string) => call(leaveMyApplicationsCancel({ path: { application_id: id } })),
    onSuccess: () => {
      setCancelling(null);
      toast(t("leaveCancelled"));
      refresh();
    },
  });
  const rows = list.data?.results ?? [];
  return (
    <SectionCard title={t("myApplications")} flush>
      <div className="toolbar">
        <FilterSelect
          label={t("filterByStatus")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: t("allStatuses") },
            { value: "pending", label: t("status.pending") },
            { value: "approved", label: t("status.approved") },
            { value: "rejected", label: t("status.rejected") },
            { value: "cancelled", label: t("status.cancelled") },
          ]}
        />
      </div>
      <ErrorBanner error={missingEmployee(list.error) ? null : list.error} />
      {!list.isPending && rows.length === 0 ? (
        <EmptyState
          icon={CalendarPlus}
          title={t("noApplications")}
          body={t("noApplicationsBody")}
        />
      ) : (
        <TableWrap label={t("myApplications")}>
          <table className="data-table table-clickable">
            <thead>
              <tr>
                <th scope="col">{t("leaveType")}</th>
                <th scope="col">{t("dates")}</th>
                <th scope="col">{t("days")}</th>
                <th scope="col">{t("status")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.isPending ? <SkeletonRows columns={5} /> : null}
              {rows.map((a) => {
                const type = as<TypeRef>(a.leave_type);
                return (
                  <tr key={a.id} onClick={rowOpener(() => navigate(`/leave/applications/${a.id}`))}>
                    <td>
                      <TypeLabel type={type} />
                    </td>
                    <td>
                      <Link to={`/leave/applications/${a.id}`}>
                        {formatRange(a.start_date, a.end_date)}
                      </Link>
                      {a.half_day ? <span className="muted"> ({t("halfDay")})</span> : null}
                    </td>
                    <td>{formatDays(a.days)}</td>
                    <td>
                      <RequestStatus status={a.status} notice={a.is_notice} />
                    </td>
                    <td className="cell-end">
                      {a.can_cancel ? (
                        <Button
                          onClick={() => {
                            cancel.reset();
                            setCancelling(a);
                          }}
                        >
                          {t("cancelLeave")}
                          <span className="sr-only">
                            : {type.name}, {formatRange(a.start_date, a.end_date)}
                          </span>
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
      {list.data && list.data.count > PAGE_SIZE ? (
        <Pager page={page} pageSize={PAGE_SIZE} count={list.data.count} onPage={setPage} />
      ) : null}
      <ConfirmDialog
        open={cancelling !== null}
        danger
        title={t("cancelLeaveTitle")}
        body={
          cancelling
            ? t("cancelLeaveBody", {
                dates: formatRange(cancelling.start_date, cancelling.end_date),
              })
            : ""
        }
        confirmLabel={t("cancelLeave")}
        busy={cancel.isPending}
        error={<ErrorBanner error={cancel.error} />}
        onCancel={() => setCancelling(null)}
        onConfirm={() => cancelling && cancel.mutate(cancelling.id)}
      />
    </SectionCard>
  );
}

export function MyLeave() {
  const on = useLeaveOn("applications");
  const { me } = useSession();
  const probe = useQuery({
    enabled: on && can(me, "leave.application.apply"),
    queryKey: ["leave", "balances", "probe"],
    queryFn: () => call(leaveMyBalances()),
    retry: false,
  });
  if (!on || !can(me, "leave.application.apply")) return <NotFound />;
  const unlinked = missingEmployee(probe.error);
  return (
    <Page
      title={t("myLeave")}
      description={t("myLeaveDescription")}
      actions={
        unlinked ? undefined : (
          <ButtonLink kind="primary" icon={CalendarPlus} to="/leave/request">
            {t("requestLeave")}
          </ButtonLink>
        )
      }
    >
      {unlinked ? (
        <SectionCard>
          <EmptyState
            icon={CalendarPlus}
            title={t("noLinkedProfile")}
            body={t("noLinkedProfileBody")}
          />
        </SectionCard>
      ) : (
        <>
          <Balances />
          <Applications />
        </>
      )}
    </Page>
  );
}

// --- request leave ------------------------------------------------------------------------------

const ALLOWED = ".pdf,.png,.jpg,.jpeg,.webp,.gif,.docx,.xlsx,.txt,.mp4,.webm,.mp3,.m4a,.ogg,.wav";

export function LeaveRequest() {
  const formGuard = useFormGuard();
  const on = useLeaveOn("applications");
  const { me } = useSession();
  const limit = me?.files_max_bytes ?? 0;
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useRefreshLeave();
  const types = useLeaveTypes();
  const [typeId, setTypeId] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [half, setHalf] = useState(false);
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<Attachment | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  // "Apply again" (BR-65): the rejected application is the starting point of the new one.
  const again = useSearchParams()[0].get("again") ?? "";
  const previous = useQuery({
    enabled: on && Boolean(again),
    queryKey: ["leave", "application-again", again],
    retry: false,
    queryFn: () => call(leaveMyApplicationsGet({ path: { application_id: again } })),
  });
  const [prefilled, setPrefilled] = useState(false);
  const old = previous.data;
  if (old && !prefilled) {
    // Adopted once, while rendering, the moment the rejected application arrives.
    setPrefilled(true);
    setTypeId(as<TypeRef>(old.leave_type).id);
    setStart(old.start_date);
    setEnd(old.end_date);
    setHalf(old.half_day);
    setReason(old.reason);
  }

  const type = (types.data ?? []).find((x) => x.id === typeId);
  const range = Boolean(typeId && start && end && end >= start);
  const halfAllowed = Boolean(type?.allows_half_day && start && start === end);
  const halfDay = half && halfAllowed;
  const body = {
    leave_type_id: typeId,
    start_date: start,
    end_date: end,
    half_day: halfDay,
  };
  const preview = useQuery({
    enabled: on && range,
    queryKey: ["leave", "preview", body],
    queryFn: () => call(leaveMyPreview({ body })),
    retry: false,
  });
  const notice = Boolean(preview.data?.notice_only);
  // What the calendar marks: weekly days off, holidays (the years the calendar can show) and the
  // days of my pending and approved applications.
  const weeklyOff = useMemo(
    () => new Set(me?.organization?.weekly_off_days ?? []),
    [me?.organization?.weekly_off_days],
  );
  const shownYear = start ? Number(start.slice(0, 4)) : orgYear(me);
  const holidayYears = [shownYear - 1, shownYear, shownYear + 1];
  const holidayLists = [
    useHolidays(holidayYears[0], on),
    useHolidays(holidayYears[1], on),
    useHolidays(holidayYears[2], on),
  ];
  const holidayNames = useMemo(
    () => new Map(holidayLists.flatMap((q) => q.data ?? []).map((h) => [h.date, h.name] as const)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [holidayLists.map((q) => q.dataUpdatedAt).join()],
  );
  const mine = useQuery({
    enabled: on,
    queryKey: ["leave", "mine", "calendar"],
    queryFn: () => call(leaveMyApplicationsList({ query: { page_size: 100 } })),
    retry: false,
  });
  const booked = useMemo(() => {
    const marks = new Map<string, BookedDay>();
    for (const a of mine.data?.results ?? []) {
      if (a.status !== "pending" && a.status !== "approved") continue;
      if (again && a.id === again) continue;
      for (
        let day = parseDay(a.start_date), guard = 0;
        isoDate(day) <= a.end_date && guard < 400;
        day.setDate(day.getDate() + 1), guard += 1
      ) {
        const key = isoDate(day);
        if (marks.get(key) !== "approved") marks.set(key, a.status as BookedDay);
      }
    }
    return marks;
  }, [mine.data, again]);
  const submit = useMutation({
    mutationFn: () => {
      const data = { ...body, reason: reason.trim(), attachment_file_id: file?.id ?? null };
      return call(
        again
          ? leaveMyApplicationsResubmit({ path: { application_id: again }, body: data })
          : leaveMyApplicationsCreate({ body: data }),
      );
    },
    onSuccess: () => {
      toast(t(notice ? "leaveNoticeRecorded" : "leaveRequested"));
      refresh();
      navigate("/leave");
    },
  });

  if (!on || !can(me, "leave.application.apply")) return <NotFound />;
  if (again && (previous.isPending || previous.isFetching) && !prefilled) return <Loading />;
  if (again && (previous.error || (previous.data && !previous.data.can_resubmit)))
    return <NotFound />;

  const problems = as<Problem[]>(preview.data?.problems ?? []);
  const years = as<YearPreview[]>(preview.data?.years ?? []);
  const hasFieldErrors = submit.error instanceof ApiError && submit.error.details.length > 0;
  const attachmentMissing = Boolean(type?.requires_attachment && !file);
  const typeOptions = (types.data ?? [])
    .filter((x) => x.is_active)
    .map((x) => ({ value: x.id, label: x.name, keywords: x.code }));
  const problemFor = (field: string) => problems.find((p) => p.field === field)?.message;
  const dateError =
    fieldError(submit.error, "start_date") ??
    fieldError(submit.error, "end_date") ??
    problemFor("start_date") ??
    problemFor("end_date");

  async function upload(chosen: File | undefined) {
    if (!chosen) return;
    setUploadError(null);
    if (limit > 0 && chosen.size > limit) {
      setUploadError(t("attachmentTooLarge", { size: sizeLimit(limit) }));
      return;
    }
    setUploading(true);
    try {
      const saved = await call(
        filesUpload({ body: { file: chosen as unknown as string, purpose: "leave.attachment" } }),
      );
      setFile({ id: saved.id, name: saved.name, size: saved.size });
    } catch (error) {
      setUploadError(error instanceof ApiError ? error.text : t("error.UNKNOWN"));
    } finally {
      setUploading(false);
    }
  }

  return (
    <Page
      title={again ? t("applyAgain") : notice ? t("leaveNoticeTitle") : t("requestLeave")}
      description={again ? t("applyAgainDescription") : t("requestLeaveDescription")}
      back={{ to: "/leave", label: t("myLeave") }}
    >
      <form
        className="card leave-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (
            !formGuard.check([
              [!!range, t("needDates")],
              [!attachmentMissing, t("needAttachment")],
              [!!preview.data?.ok, t("needValidRequest")],
            ])
          )
            return;
          submit.mutate();
        }}
        noValidate
      >
        <ErrorBanner error={hasFieldErrors ? null : submit.error} />
        <div className="form-grid">
          <Combobox
            label={t("leaveType")}
            options={typeOptions}
            value={typeId}
            onChange={(value) => {
              setTypeId(value);
              setHalf(false);
            }}
            placeholder={t("choose")}
            error={fieldError(submit.error, "leave_type_id") ?? problemFor("leave_type_id")}
          />
        </div>
        <div className="field" role="group" aria-labelledby="leave-days-label">
          <span className="field-label" id="leave-days-label">
            {t("chooseDays")}
          </span>
          <small className="field-hint" id="leave-days-hint">
            {t("chooseDaysHint")}
          </small>
          <DayRangeCalendar
            start={start}
            end={end}
            label={t("chooseDays")}
            describedBy="leave-days-hint"
            weeklyOff={weeklyOff}
            holidays={holidayNames}
            booked={booked}
            invalid={Boolean(dateError)}
            onChange={(first, last) => {
              setStart(first);
              setEnd(last);
            }}
          />
          {dateError ? (
            <small className="field-error" role="alert">
              {dateError}
            </small>
          ) : null}
        </div>
        {type?.allows_half_day && halfAllowed ? (
          <Checkbox
            label={t("halfDayOnly")}
            checked={halfDay}
            onChange={(event) => setHalf(event.target.checked)}
          />
        ) : null}
        {type?.allows_half_day && !halfAllowed ? (
          <small className="field-hint">{t("halfDayHint")}</small>
        ) : null}

        <div className="leave-preview" role="status" aria-live="polite" aria-atomic="true">
          {preview.isFetching && range ? (
            <span className="muted">{t("calculating")}</span>
          ) : preview.data && range ? (
            <>
              <p>
                <strong>{describeSelection(start, end)}</strong>,{" "}
                <strong>
                  {t(Number(preview.data.days) === 1 ? "previewDay" : "previewDays", {
                    days: formatDays(preview.data.days),
                  })}
                </strong>
              </p>
              {years.map((y) => (
                <p key={y.year} className="muted">
                  {t("previewBalance", {
                    year: y.year,
                    after: formatDays(y.balance_after),
                    before: formatDays(y.balance_before),
                  })}
                </p>
              ))}
            </>
          ) : (
            <span className="muted">{t("previewHint")}</span>
          )}
        </div>
        {notice ? <Notice>{t("leaveNoticeNote")}</Notice> : null}
        {problems.length > 0 ? (
          <ul className="problem-list" role="alert">
            {problems.map((p) => (
              <li key={`${p.code}-${p.field}`}>{p.message}</li>
            ))}
          </ul>
        ) : null}

        <TextArea
          label={t("reason")}
          value={reason}
          maxLength={1000}
          onChange={(event) => setReason(event.target.value)}
          error={fieldError(submit.error, "reason")}
        />

        <div className="field">
          <label htmlFor="leave-attachment">
            {type?.requires_attachment ? t("attachmentRequired") : t("attachmentOptional")}
          </label>
          {file ? (
            <p className="attached">
              <Paperclip size={14} aria-hidden="true" />
              <span>{file.name}</span>
              <Button
                icon={X}
                aria-label={t("removeAttachment", { name: file.name })}
                onClick={() => setFile(null)}
              />
            </p>
          ) : (
            <input
              id="leave-attachment"
              type="file"
              accept={ALLOWED}
              disabled={uploading}
              onChange={(event) => {
                void upload(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          )}
          <small className="field-hint">{t("attachmentHint", { size: sizeLimit(limit) })}</small>
          {uploading ? <small className="muted">{t("uploading")}</small> : null}
          {uploadError || fieldError(submit.error, "attachment_file_id") ? (
            <small className="field-error" role="alert">
              {uploadError ?? fieldError(submit.error, "attachment_file_id")}
            </small>
          ) : null}
        </div>

        <FormProblem problem={formGuard.problem} />
        <div className="form-actions form-actions-end">
          <ButtonLink to="/leave">{t("cancel")}</ButtonLink>
          <Button type="submit" kind="primary" busy={submit.isPending} disabled={uploading}>
            {notice ? t("submitNotice") : t("submitRequest")}
          </Button>
        </div>
      </form>
    </Page>
  );
}

// --- one application ----------------------------------------------------------------------------

export function LeaveApplicationPage() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const on = useLeaveOn("applications");
  const toast = useToast();
  const refresh = useRefreshLeave();
  const [cancelling, setCancelling] = useState(false);
  const mayApply = can(me, "leave.application.apply");
  const mayView = can(me, "leave.application.view");
  const query = useQuery({
    enabled: on && (mayApply || mayView),
    queryKey: ["leave", "application", id],
    retry: false,
    queryFn: async (): Promise<{ data: LeaveApplication; own: boolean }> => {
      if (mayApply) {
        try {
          return {
            data: await call(leaveMyApplicationsGet({ path: { application_id: id } })),
            own: true,
          };
        } catch (error) {
          if (!mayView || !(error instanceof ApiError) || ![403, 404].includes(error.status))
            throw error;
        }
      }
      return {
        data: await call(leaveApplicationsGet({ path: { application_id: id } })),
        own: false,
      };
    },
  });
  const cancel = useMutation({
    mutationFn: () =>
      call(
        query.data?.own
          ? leaveMyApplicationsCancel({ path: { application_id: id } })
          : leaveApplicationsCancel({ path: { application_id: id } }),
      ),
    onSuccess: () => {
      setCancelling(false);
      toast(t("leaveCancelled"));
      refresh();
    },
  });
  if (!on || (!mayApply && !mayView)) return <NotFound />;
  if (query.isPending) return <Loading />;
  if (query.error instanceof ApiError && [403, 404].includes(query.error.status))
    return <NotFound />;
  if (!query.data) return <ErrorBanner error={query.error} />;
  const a = query.data.data;
  const type = as<TypeRef>(a.leave_type);
  const person = as<PersonBrief | undefined>((a as { employee?: unknown }).employee);
  const own = query.data.own;
  return (
    <Page
      title={`${type.name}: ${formatRange(a.start_date, a.end_date)}`}
      back={{ to: own ? "/leave" : "/leave/team", label: own ? t("myLeave") : t("teamLeave") }}
      actions={
        <>
          <RequestStatus status={a.status} notice={a.is_notice} />
          {a.can_resubmit ? (
            <ButtonLink kind="primary" to={`/leave/request?again=${a.id}`}>
              {t("applyAgain")}
            </ButtonLink>
          ) : null}
          {a.can_cancel ? (
            <Button
              onClick={() => {
                cancel.reset();
                setCancelling(true);
              }}
            >
              {t("cancelLeave")}
            </Button>
          ) : null}
          <PrintButton
            path={`/api/v1/leave/${own ? "me/" : ""}applications/${a.id}/pdf`}
            name={`leave-application-${String(a.id).slice(0, 8)}.pdf`}
          />
        </>
      }
    >
      <SectionCard title={t("applicationDetails")}>
        <DetailList
          rows={[
            ...(person && !own ? [{ label: t("employee"), value: person.full_name }] : []),
            { label: t("leaveType"), value: <TypeLabel type={type} /> },
            { label: t("dates"), value: formatRange(a.start_date, a.end_date) },
            {
              label: t("days"),
              value: formatDays(a.days) + (a.half_day ? ` (${t("halfDay")})` : ""),
            },
            // The server leaves the reason out for a reader without the right to see it.
            ...(a.reason ? [{ label: t("reason"), value: a.reason }] : []),
            { label: t("submitted"), value: formatDateTime(a.created_at) },
          ]}
        />
        <AttachmentList files={as<Attachment[]>(a.attachments ?? [])} />
        {a.approval_request_id && !a.is_notice ? (
          <p>
            <Link to={`/approvals/${a.approval_request_id}`}>{t("seeApprovalProgress")}</Link>
          </p>
        ) : null}
      </SectionCard>
      <ConfirmDialog
        open={cancelling}
        danger
        title={t("cancelLeaveTitle")}
        body={t("cancelLeaveBody", { dates: formatRange(a.start_date, a.end_date) })}
        confirmLabel={t("cancelLeave")}
        busy={cancel.isPending}
        error={<ErrorBanner error={cancel.error} />}
        onCancel={() => setCancelling(false)}
        onConfirm={() => cancel.mutate()}
      />
    </Page>
  );
}
