import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";

import { isoToLocal, localToIso } from "../commData";
import { FormProblem, useFormGuard } from "../components/formFocus";
import { useToast } from "../components/Toast";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import { TextArea } from "../components/LeaveBits";
import { ListCard, RequestDialog, SessionsTable } from "../components/TrainingBits";
import {
  Button,
  ButtonLink,
  DetailList,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
  SelectField,
  StatusPill,
  Switch,
  TextField,
  fieldError,
} from "../components/ui";
import { useOrgZone } from "../attendanceData";
import { can } from "../permissions";
import { useQueryPage } from "../queryState";
import { useSession } from "../session";
import { t } from "../strings";
import {
  CATALOGUE_MANAGE,
  ENROL,
  hoursText,
  modeLabel,
  rapi,
  useTrainOn,
  type Course,
  type Page as PageOf,
  type Session,
} from "../trainingData";
import { Forbidden, NotFound } from "./Status";

const courseKey = (id: string | undefined) => ["training", "course", id] as const;

function useCourse(id: string | undefined, on: boolean) {
  return useQuery({
    enabled: on && Boolean(id),
    queryKey: courseKey(id),
    queryFn: () => rapi<Course>(`training/courses/${id}`),
  });
}

// --- one course and its sessions (everyone; HR gets the buttons) ---------------------------------

export function CoursePage() {
  const on = useTrainOn();
  const requestsOn = useTrainOn("requests");
  const { me } = useSession();
  const { id } = useParams();
  const [page, setPage] = useQueryPage();
  const [asking, setAsking] = useState<{ sessionId?: string } | null>(null);
  const manage = can(me, CATALOGUE_MANAGE);
  const hr = manage || can(me, ENROL);
  const course = useCourse(id, on);
  const sessions = useQuery({
    enabled: on && Boolean(id) && Boolean(course.data),
    queryKey: ["training", "course-sessions", id, { page }],
    queryFn: () => rapi<PageOf<Session>>(`training/courses/${id}/sessions?page=${page}`),
  });
  if (!on) return <NotFound />;
  if (course.isLoading) return <Loading />;
  const data = course.data;
  if (!data) return <NotFound />;
  const mayAsk = requestsOn && data.is_active && Boolean(me?.employee);
  return (
    <Page
      title={data.title}
      description={t("trnCoursePageDescription")}
      back={
        hr
          ? { to: "/training/admin", label: t("trnBackAdmin") }
          : { to: "/training?tab=catalogue", label: t("trnBackCatalogue") }
      }
      actions={
        <>
          {manage ? (
            <>
              <ButtonLink to={`/training/courses/${data.id}/edit`}>{t("edit")}</ButtonLink>
              <ButtonLink
                kind="primary"
                icon={Plus}
                to={`/training/courses/${data.id}/sessions/new`}
              >
                {t("trnNewSession")}
              </ButtonLink>
            </>
          ) : null}
          {mayAsk ? (
            <Button kind={manage ? "secondary" : "primary"} onClick={() => setAsking({})}>
              {t("trnRequestThis")}
            </Button>
          ) : null}
        </>
      }
    >
      <SectionCard title={t("trnCourseDetail")}>
        <DetailList
          rows={[
            ...(data.is_active
              ? []
              : [
                  {
                    label: t("status"),
                    value: <StatusPill tone="neutral">{t("trnInactive")}</StatusPill>,
                  },
                ]),
            { label: t("trnProvider"), value: data.provider || "—" },
            { label: t("trnDelivery"), value: modeLabel(data.delivery_mode) },
            { label: t("trnDuration"), value: hoursText(data.duration_hours) },
            {
              label: t("trnValidity"),
              value: data.validity_months
                ? t("trnValidityMonths", { months: data.validity_months })
                : t("trnNoExpiry"),
            },
            ...(data.cost !== null
              ? [{ label: t("trnCost"), value: `${data.currency} ${data.cost}`.trim() }]
              : []),
            { label: t("trnPrerequisites"), value: data.prerequisites || "—" },
            { label: t("trnDescription"), value: data.description || "—" },
          ]}
        />
      </SectionCard>
      <ListCard
        title={t("trnSessions")}
        list={sessions}
        empty={hr ? t("trnNoSessionsAdmin") : t("trnNoSessions")}
        icon={CalendarClock}
        page={page}
        onPage={setPage}
        render={(rows) => (
          <SessionsTable
            rows={rows}
            label={t("trnSessions")}
            onRequest={mayAsk ? (row) => setAsking({ sessionId: row.id }) : undefined}
          />
        )}
      />
      {asking ? (
        <RequestDialog course={data} sessionId={asking.sessionId} onClose={() => setAsking(null)} />
      ) : null}
    </Page>
  );
}

// --- course form --------------------------------------------------------------------------------

function CourseFormBody({ course }: { course: Course | null }) {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const guard = useFormGuard();
  const [draft, setDraft] = useState({
    title: course?.title ?? "",
    description: course?.description ?? "",
    provider: course?.provider ?? "",
    delivery_mode: course?.delivery_mode ?? "in_person",
    duration_hours: course ? String(course.duration_hours) : "",
    cost: course?.cost ?? "",
    currency: course?.currency ?? "",
    prerequisites: course?.prerequisites ?? "",
    validity_months: course?.validity_months ? String(course.validity_months) : "",
    is_active: course?.is_active ?? true,
  });
  const set = (patch: Partial<typeof draft>) => setDraft((old) => ({ ...old, ...patch }));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: draft.title.trim(),
        description: draft.description.trim(),
        provider: draft.provider.trim(),
        delivery_mode: draft.delivery_mode,
        duration_hours: draft.duration_hours,
        cost: draft.cost.trim() === "" ? null : draft.cost.trim(),
        currency: draft.currency.trim(),
        prerequisites: draft.prerequisites.trim(),
        validity_months: draft.validity_months === "" ? null : Number(draft.validity_months),
        is_active: draft.is_active,
      };
      return course
        ? rapi<Course>(`training/courses/${course.id}`, "PATCH", body)
        : rapi<Course>("training/courses", "POST", body);
    },
    onSuccess: async (made) => {
      await queryClient.invalidateQueries({ queryKey: ["training"] });
      toast(t("trnCourseSaved"));
      navigate(`/training/courses/${made.id}`);
    },
  });
  const hours = Number(draft.duration_hours);
  const months = Number(draft.validity_months);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const ok = guard.check([
      [draft.title.trim() !== "", t("trnNeedTitle")],
      [draft.duration_hours.trim() !== "" && hours > 0, t("trnNeedHours")],
      [draft.cost.trim() === "" || draft.currency.trim().length === 3, t("trnNeedCurrency")],
      [
        draft.validity_months === "" || (Number.isInteger(months) && months >= 1 && months <= 240),
        t("trnNeedValidity"),
      ],
    ]);
    if (ok) save.mutate();
  };
  const server = save.error;
  return (
    <form
      onSubmit={submit}
      noValidate
      className="form-grid"
      aria-label={course ? t("trnEditCourse") : t("trnNewCourse")}
    >
      <ErrorBanner error={server} />
      <FormProblem problem={guard.problem} />
      <SectionCard>
        <div className="form-grid">
          <TextField
            label={t("trnCourseTitle")}
            required
            maxLength={200}
            autoFocus
            value={draft.title}
            onChange={(e) => set({ title: e.target.value })}
            error={fieldError(server, "title")}
          />
          <TextField
            label={t("trnCourseProvider")}
            maxLength={150}
            value={draft.provider}
            onChange={(e) => set({ provider: e.target.value })}
            error={fieldError(server, "provider")}
          />
          <SelectField
            label={t("trnCourseMode")}
            value={draft.delivery_mode}
            onChange={(e) => set({ delivery_mode: e.target.value as "in_person" | "online" })}
            options={[
              { value: "in_person", label: modeLabel("in_person") },
              { value: "online", label: modeLabel("online") },
            ]}
            error={fieldError(server, "delivery_mode")}
          />
          <TextField
            label={t("trnCourseHours")}
            type="number"
            required
            min={0.25}
            max={1000}
            value={draft.duration_hours}
            onChange={(e) => set({ duration_hours: e.target.value })}
            error={fieldError(server, "duration_hours")}
          />
          <TextField
            label={t("trnCourseCost")}
            type="number"
            min={0}
            value={draft.cost}
            onChange={(e) => set({ cost: e.target.value })}
            error={fieldError(server, "cost")}
          />
          <TextField
            label={t("trnCourseCurrency")}
            hint={t("trnCourseCurrencyHint")}
            maxLength={3}
            value={draft.currency}
            onChange={(e) => set({ currency: e.target.value.toUpperCase() })}
            error={fieldError(server, "currency")}
          />
          <TextField
            label={t("trnCourseValidity")}
            hint={t("trnCourseValidityHint")}
            type="number"
            min={1}
            max={240}
            step={1}
            value={draft.validity_months}
            onChange={(e) => set({ validity_months: e.target.value })}
            error={fieldError(server, "validity_months")}
          />
          <TextArea
            label={t("trnCoursePrereq")}
            maxLength={1000}
            value={draft.prerequisites}
            onChange={(e) => set({ prerequisites: e.target.value })}
            error={fieldError(server, "prerequisites")}
          />
          <TextArea
            label={t("trnCourseDescription")}
            maxLength={4000}
            rows={5}
            value={draft.description}
            onChange={(e) => set({ description: e.target.value })}
            error={fieldError(server, "description")}
          />
          <Switch
            label={t("trnCourseActive")}
            checked={draft.is_active}
            onChange={(e) => set({ is_active: e.target.checked })}
          />
        </div>
      </SectionCard>
      <div className="dialog-actions">
        <ButtonLink to={course ? `/training/courses/${course.id}` : "/training/admin"}>
          {t("cancel")}
        </ButtonLink>
        <Button kind="primary" type="submit" busy={save.isPending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

export function CourseForm() {
  const on = useTrainOn();
  const { me } = useSession();
  const { id } = useParams();
  const course = useCourse(id, on && can(me, CATALOGUE_MANAGE));
  if (!on) return <NotFound />;
  if (!can(me, CATALOGUE_MANAGE)) return <Forbidden />;
  if (id && course.isLoading) return <Loading />;
  if (id && !course.data) return <NotFound />;
  return (
    <Page
      title={id ? t("trnEditCourse") : t("trnNewCourse")}
      back={{
        to: id ? `/training/courses/${id}` : "/training/admin",
        label: id ? t("trnCourseDetail") : t("trnBackAdmin"),
      }}
    >
      <CourseFormBody key={course.data?.id ?? "new"} course={course.data ?? null} />
    </Page>
  );
}

// --- session form -------------------------------------------------------------------------------

function SessionFormBody({
  course,
  session,
  zone,
}: {
  course: Course;
  session: Session | null;
  zone: string;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const guard = useFormGuard();
  const [draft, setDraft] = useState({
    starts_at: isoToLocal(session?.starts_at, zone),
    ends_at: isoToLocal(session?.ends_at, zone),
    venue: session?.venue ?? "",
    link: session?.link ?? "",
    trainer_name: session?.trainer_name ?? "",
    capacity: session?.capacity ? String(session.capacity) : "",
    enrol_deadline: isoToLocal(session?.enrol_deadline, zone),
    hours: session ? String(session.hours) : String(course.duration_hours),
  });
  const [trainer, setTrainer] = useState<PersonRef | null>(
    session?.trainer_employee_id
      ? { id: session.trainer_employee_id, employee_code: "", full_name: session.trainer_name }
      : null,
  );
  const set = (patch: Partial<typeof draft>) => setDraft((old) => ({ ...old, ...patch }));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        starts_at: localToIso(draft.starts_at, zone),
        ends_at: localToIso(draft.ends_at, zone),
        venue: draft.venue.trim(),
        link: draft.link.trim(),
        trainer_employee_id: trainer?.id ?? null,
        ...(draft.trainer_name.trim() || !trainer
          ? { trainer_name: draft.trainer_name.trim() }
          : {}),
        capacity: draft.capacity === "" ? null : Number(draft.capacity),
        enrol_deadline: draft.enrol_deadline ? localToIso(draft.enrol_deadline, zone) : null,
        hours: draft.hours,
      };
      return session
        ? rapi<Session>(`training/sessions/${session.id}`, "PATCH", body)
        : rapi<Session>(`training/courses/${course.id}/sessions`, "POST", body);
    },
    onSuccess: async (made) => {
      await queryClient.invalidateQueries({ queryKey: ["training"] });
      toast(t("trnSessionSaved"));
      navigate(`/training/sessions/${made.id}`);
    },
  });
  const capacity = Number(draft.capacity);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const ok = guard.check([
      [draft.starts_at !== "", t("trnNeedStart")],
      [draft.ends_at !== "", t("trnNeedEnd")],
      [
        draft.ends_at === "" || draft.starts_at === "" || draft.ends_at >= draft.starts_at,
        t("trnEndBeforeStart"),
      ],
      [draft.link.trim() === "" || draft.link.trim().startsWith("https://"), t("trnNeedHttps")],
      [
        draft.capacity === "" || (Number.isInteger(capacity) && capacity >= 1),
        t("trnNeedCapacity"),
      ],
      [
        draft.enrol_deadline === "" ||
          draft.starts_at === "" ||
          draft.enrol_deadline < draft.starts_at,
        t("trnDeadlineAfterStart"),
      ],
      [draft.hours.trim() !== "" && Number(draft.hours) > 0, t("trnNeedHours")],
    ]);
    if (ok) save.mutate();
  };
  const server = save.error;
  return (
    <form
      onSubmit={submit}
      noValidate
      className="form-grid"
      aria-label={session ? t("trnEditSession") : t("trnNewSession")}
    >
      <ErrorBanner error={server} />
      <FormProblem problem={guard.problem} />
      <SectionCard>
        <div className="form-grid">
          <TextField
            label={t("trnSessionStarts")}
            type="datetime-local"
            required
            value={draft.starts_at}
            onChange={(e) => set({ starts_at: e.target.value })}
            error={fieldError(server, "starts_at")}
          />
          <TextField
            label={t("trnSessionEnds")}
            type="datetime-local"
            required
            value={draft.ends_at}
            onChange={(e) => set({ ends_at: e.target.value })}
            error={fieldError(server, "ends_at")}
          />
          <TextField
            label={t("trnSessionVenue")}
            maxLength={200}
            value={draft.venue}
            onChange={(e) => set({ venue: e.target.value })}
            error={fieldError(server, "venue")}
          />
          <TextField
            label={t("trnSessionLink")}
            hint={t("trnSessionLinkHint")}
            type="url"
            maxLength={500}
            value={draft.link}
            onChange={(e) => set({ link: e.target.value })}
            error={fieldError(server, "link")}
          />
          <EmployeePicker
            label={t("trnSessionTrainerPerson")}
            hint={t("trnSessionTrainerHint")}
            value={trainer}
            onChange={(person) => {
              setTrainer(person);
              if (person && !draft.trainer_name.trim()) set({ trainer_name: person.full_name });
            }}
            error={fieldError(server, "trainer_employee_id")}
          />
          <TextField
            label={t("trnSessionTrainerName")}
            maxLength={150}
            value={draft.trainer_name}
            onChange={(e) => set({ trainer_name: e.target.value })}
            error={fieldError(server, "trainer_name")}
          />
          <TextField
            label={t("trnSessionCapacity")}
            hint={t("trnSessionCapacityHint")}
            type="number"
            min={1}
            max={100000}
            step={1}
            value={draft.capacity}
            onChange={(e) => set({ capacity: e.target.value })}
            error={fieldError(server, "capacity")}
          />
          <TextField
            label={t("trnSessionDeadline")}
            type="datetime-local"
            value={draft.enrol_deadline}
            onChange={(e) => set({ enrol_deadline: e.target.value })}
            error={fieldError(server, "enrol_deadline")}
          />
          <TextField
            label={t("trnSessionHours")}
            type="number"
            required
            min={0.25}
            max={1000}
            value={draft.hours}
            onChange={(e) => set({ hours: e.target.value })}
            error={fieldError(server, "hours")}
          />
        </div>
      </SectionCard>
      <div className="dialog-actions">
        <ButtonLink
          to={session ? `/training/sessions/${session.id}` : `/training/courses/${course.id}`}
        >
          {t("cancel")}
        </ButtonLink>
        <Button kind="primary" type="submit" busy={save.isPending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

/** New session (under a course) or edit session (by session id). */
export function SessionForm() {
  const on = useTrainOn();
  const { me } = useSession();
  const zone = useOrgZone();
  const { id, courseId } = useParams();
  const allowed = can(me, CATALOGUE_MANAGE);
  const found = useQuery({
    enabled: on && allowed && Boolean(id),
    queryKey: ["training", "session", id],
    queryFn: () => rapi<Session>(`training/sessions/${id}`),
  });
  const course = useCourse(courseId ?? found.data?.course.id, on && allowed);
  if (!on) return <NotFound />;
  if (!allowed) return <Forbidden />;
  if ((id && found.isLoading) || course.isLoading) return <Loading />;
  if ((id && !found.data) || !course.data) return <NotFound />;
  return (
    <Page
      title={id ? t("trnEditSession") : t("trnNewSession")}
      description={course.data.title}
      back={{
        to: id ? `/training/sessions/${id}` : `/training/courses/${course.data.id}`,
        label: id ? t("trnSessionDetail") : t("trnCourseDetail"),
      }}
    >
      <SessionFormBody
        key={found.data?.id ?? "new"}
        course={course.data}
        session={found.data ?? null}
        zone={zone}
      />
    </Page>
  );
}
