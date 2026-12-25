/** The public careers page: no sign-in, no session and no cookie. These pages talk to the server with
 * plain ``fetch`` (credentials omitted) instead of ``apiFetch``, which would ask for a CSRF token. */
import { Briefcase, MapPin } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, Route, Routes, useParams } from "react-router";

import { RichText } from "../components/RichText";
import { formatDate } from "../format";
import { t } from "../strings";

type Listing = {
  slug: string;
  title: string;
  department: string;
  office: string;
  location: string;
  employment_type: string;
  closing_date: string | null;
  published_on: string | null;
};
type Detail = Listing & {
  description: string;
  requirements: string;
  salary_range: string;
  accepting: boolean;
};
type Problem = { field: string | null; message: string };

const MAX_BYTES = 10 * 1024 * 1024;
const base = () => `${window.location.origin}/api/v1/careers`;

async function get<T>(path: string): Promise<T | null> {
  const response = await fetch(`${base()}/${path}`, { credentials: "omit" });
  if (response.status === 404 || response.status === 403) return null;
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as T;
}

function Shell({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="careers">
      <a className="skip-link" href="#careers-main">
        {t("skipToContent")}
      </a>
      <header className="careers-header">
        <Link to="/careers" className="careers-brand">
          {name || t("careersTitle")}
        </Link>
        <span className="muted">{t("careersTitle")}</span>
      </header>
      <main id="careers-main" className="careers-main">
        {children}
      </main>
    </div>
  );
}

const typeText = (value: string) => t(`recType.${value}` as Parameters<typeof t>[0]);

function List() {
  const [q, setQ] = useState("");
  const [state, setState] = useState<{
    name: string;
    rows: Listing[];
    loading: boolean;
    failed: boolean;
  }>({ name: "", rows: [], loading: true, failed: false });
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      get<{ organization: { name: string }; results: Listing[] }>(
        `openings${q ? `?q=${encodeURIComponent(q)}` : ""}`,
      )
        .then((body) => {
          if (live)
            setState({
              name: body?.organization.name ?? "",
              rows: body?.results ?? [],
              loading: false,
              failed: false,
            });
        })
        .catch(() => live && setState((old) => ({ ...old, loading: false, failed: true })));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [q]);
  useEffect(() => {
    document.title = `${t("careersTitle")}${state.name ? ` · ${state.name}` : ""}`;
  }, [state.name]);
  return (
    <Shell name={state.name}>
      <h1>{t("careersTitle")}</h1>
      <p className="muted">{t("careersIntro", { name: state.name || "us" })}</p>
      <div className="search-field careers-search">
        <input
          type="search"
          aria-label={t("careersSearch")}
          placeholder={t("careersSearch")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {state.loading ? <p role="status">{t("loading")}</p> : null}
      {state.failed ? <p role="alert">{t("careersUnavailable")}</p> : null}
      {!state.loading && !state.failed && state.rows.length === 0 ? (
        <p>{t("careersNone")}</p>
      ) : null}
      <ul className="careers-list">
        {state.rows.map((row) => (
          <li key={row.slug} className="careers-item">
            <h2>
              <Link to={`/careers/${row.slug}`}>{row.title}</Link>
            </h2>
            <p className="careers-meta">
              <span>
                <Briefcase size={14} aria-hidden="true" /> {row.department}
                {row.office ? `, ${row.office}` : ""}
              </span>
              {row.location ? (
                <span>
                  <MapPin size={14} aria-hidden="true" /> {row.location}
                </span>
              ) : null}
              <span>{typeText(row.employment_type)}</span>
              {row.closing_date ? (
                <span>{t("careersClosing", { date: formatDate(row.closing_date) })}</span>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
    </Shell>
  );
}

function ApplyForm({ detail, org }: { detail: Detail; org: string }) {
  const [draft, setDraft] = useState({ name: "", email: "", phone: "", cover_note: "" });
  const [cv, setCv] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  // The hidden field only a robot fills in (people never see or reach it).
  const [trap, setTrap] = useState("");
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const missing: Record<string, string> = {};
    if (!draft.name.trim()) missing.name = t("careersNeedName");
    if (!/^\S+@\S+\.\S+$/.test(draft.email.trim())) missing.email = t("careersNeedEmail");
    if (!cv) missing.cv = t("careersNeedCv");
    else if (cv.size > MAX_BYTES) missing.cv = t("careersBigFile");
    if (!consent) missing.consent = t("careersNeedConsent");
    setProblems(missing);
    setGeneral("");
    const first = Object.keys(missing)[0];
    if (first) {
      document.getElementById(`careers-${first}`)?.focus();
      return;
    }
    const form = new FormData();
    for (const [key, value] of Object.entries(draft)) form.set(key, value);
    form.set("consent", "true");
    form.set("website", trap);
    if (cv) form.set("cv", cv);
    setBusy(true);
    try {
      const response = await fetch(`${base()}/openings/${detail.slug}/apply`, {
        method: "POST",
        body: form,
        credentials: "omit",
      });
      if (response.status === 202) {
        setDone(t("careersThanks", { title: detail.title }));
        return;
      }
      const body = (await response.json().catch(() => ({}))) as {
        error?: { code?: string; message?: string; details?: Problem[] };
      };
      if (response.status === 429) setGeneral(t("careersTooMany"));
      else if (response.status === 413) setProblems({ cv: t("careersBigFile") });
      else if (response.status === 404) setGeneral(t("careersClosed"));
      else {
        const byField: Record<string, string> = {};
        for (const item of body.error?.details ?? [])
          if (item.field) byField[item.field] = item.message;
        setProblems(byField);
        setGeneral(Object.keys(byField).length ? "" : t("careersError"));
      }
    } catch {
      setGeneral(t("careersError"));
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <p role="status" className="careers-thanks">
        {done}
      </p>
    );
  const field = (
    name: string,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement>,
  ) => (
    <div className="field">
      <label htmlFor={`careers-${name}`} data-required={props.required ? "true" : undefined}>
        {label}
      </label>
      <input
        id={`careers-${name}`}
        aria-invalid={problems[name] ? true : undefined}
        aria-describedby={problems[name] ? `careers-${name}-error` : undefined}
        {...props}
      />
      {problems[name] ? (
        <small id={`careers-${name}-error`} className="field-error">
          {problems[name]}
        </small>
      ) : null}
    </div>
  );
  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="careers-form">
      <h2>{t("careersApply")}</h2>
      {general ? (
        <p role="alert" className="field-error">
          {general}
        </p>
      ) : null}
      {field("name", t("careersName"), {
        required: true,
        autoComplete: "name",
        value: draft.name,
        maxLength: 150,
        onChange: (e) => setDraft({ ...draft, name: e.target.value }),
      })}
      {field("email", t("careersEmail"), {
        required: true,
        type: "email",
        autoComplete: "email",
        value: draft.email,
        maxLength: 254,
        onChange: (e) => setDraft({ ...draft, email: e.target.value }),
      })}
      {field("phone", t("careersPhone"), {
        type: "tel",
        autoComplete: "tel",
        value: draft.phone,
        maxLength: 40,
        placeholder: "+880 1712 345678",
        onChange: (e) => setDraft({ ...draft, phone: e.target.value }),
      })}
      <div className="field">
        <label htmlFor="careers-cover_note">{t("careersCover")}</label>
        <textarea
          id="careers-cover_note"
          rows={4}
          maxLength={2000}
          value={draft.cover_note}
          onChange={(e) => setDraft({ ...draft, cover_note: e.target.value })}
        />
      </div>
      {field("cv", t("careersCv"), {
        required: true,
        type: "file",
        accept: ".pdf,.docx,application/pdf",
        onChange: (e) => setCv(e.target.files?.[0] ?? null),
      })}
      <div className="field checkbox">
        <input
          id="careers-consent"
          type="checkbox"
          checked={consent}
          aria-invalid={problems.consent ? true : undefined}
          aria-describedby={problems.consent ? "careers-consent-error" : undefined}
          onChange={(e) => setConsent(e.target.checked)}
        />
        <label htmlFor="careers-consent">{t("careersConsent", { name: org || "us" })}</label>
        {problems.consent ? (
          <small id="careers-consent-error" className="field-error">
            {problems.consent}
          </small>
        ) : null}
      </div>
      <div className="careers-trap" aria-hidden="true">
        <label htmlFor="careers-website">Website</label>
        <input
          id="careers-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={trap}
          onChange={(e) => setTrap(e.target.value)}
        />
      </div>
      <button type="submit" className="button button-primary" disabled={busy}>
        {busy ? t("careersSending") : t("careersSend")}
      </button>
    </form>
  );
}

function Opening() {
  const { slug = "" } = useParams();
  const [state, setState] = useState<{
    org: string;
    detail: Detail | null;
    loading: boolean;
  }>({ org: "", detail: null, loading: true });
  useEffect(() => {
    let live = true;
    get<{ organization: { name: string }; opening: Detail }>(`openings/${encodeURIComponent(slug)}`)
      .then((body) => {
        if (live)
          setState({
            org: body?.organization.name ?? "",
            detail: body?.opening ?? null,
            loading: false,
          });
      })
      .catch(() => live && setState({ org: "", detail: null, loading: false }));
    return () => {
      live = false;
    };
  }, [slug]);
  useEffect(() => {
    if (state.detail) document.title = `${state.detail.title} · ${state.org}`;
  }, [state]);
  const detail = state.detail;
  return (
    <Shell name={state.org}>
      <Link to="/careers" className="back-link">
        {t("careersBack")}
      </Link>
      {state.loading ? <p role="status">{t("loading")}</p> : null}
      {!state.loading && !detail ? <p role="alert">{t("careersUnavailable")}</p> : null}
      {detail ? (
        <article>
          <h1>{detail.title}</h1>
          <p className="careers-meta">
            <span>
              {detail.department}
              {detail.office ? `, ${detail.office}` : ""}
            </span>
            {detail.location ? <span>{detail.location}</span> : null}
            <span>{typeText(detail.employment_type)}</span>
            {detail.closing_date ? (
              <span>{t("careersClosing", { date: formatDate(detail.closing_date) })}</span>
            ) : null}
            {detail.salary_range ? (
              <span>
                {t("careersSalary")}: {detail.salary_range}
              </span>
            ) : null}
          </p>
          <RichText value={detail.description} />
          {detail.requirements ? (
            <>
              <h2>{t("careersRequirements")}</h2>
              <RichText value={detail.requirements} />
            </>
          ) : null}
          {detail.accepting ? (
            <ApplyForm detail={detail} org={state.org} />
          ) : (
            <p role="status" className="careers-closed">
              {t("careersClosed")}
            </p>
          )}
        </article>
      ) : null}
    </Shell>
  );
}

export function CareersRoutes() {
  return (
    <Routes>
      <Route path="/careers" element={<List />} />
      <Route path="/careers/:slug" element={<Opening />} />
    </Routes>
  );
}
