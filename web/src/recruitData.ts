/** Recruitment: the shapes the server sends and the calls the pages make. The generated client
 * types these bodies as free-form maps, so the real shapes are written here; calls go through
 * ``apiFetch`` (session cookie and CSRF token as everywhere else). */
import type { Me } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";

import { ApiError, apiFetch, type FieldError } from "./api";
import { moduleOn, featureOn } from "./permissions";
import { useSession } from "./session";
import { t } from "./strings";

export type Ref = { id: string; name: string };
export type Stage = { id: string; name: string; kind: string; order: number };
export type PositionRequest = {
  id: string;
  title: string;
  department: Ref;
  branch: Ref | null;
  headcount: number;
  employment_type: string;
  reason: string;
  wanted_start: string | null;
  requester: Ref;
  status: string;
  approval_request_id: string | null;
  opening_id: string | null;
  created_at: string;
  can_cancel: boolean;
  salary_min: string | null;
  salary_max: string | null;
  currency: string;
};
export type Opening = {
  id: string;
  title: string;
  slug: string;
  status: "draft" | "published" | "closed";
  department: Ref;
  branch: Ref | null;
  headcount: number;
  employment_type: string;
  description: string;
  requirements: string;
  location_text: string;
  closing_date: string | null;
  published_at: string | null;
  show_salary: boolean;
  salary_min: string | null;
  salary_max: string | null;
  currency: string;
  hiring_manager: Ref | null;
  criteria: string[];
  stages: Stage[];
  candidate_count: number;
  stage_counts: Record<string, number>;
  position_request_id: string | null;
};
export type Scorecard = {
  id: string;
  interviewer: Ref;
  mine: boolean;
  submitted_at: string | null;
  ratings: Record<string, number> | null;
  recommendation: string | null;
  note: string | null;
};
export type Interview = {
  id: string;
  candidate: Ref;
  opening: { id: string; title: string };
  scheduled_at: string;
  duration_minutes: number;
  place: string;
  status: string;
  criteria: string[];
  scorecards: Scorecard[];
};
export type Offer = {
  id: string;
  salary: string | null;
  currency: string;
  start_date: string | null;
  notes: string;
  status: string;
};
export type Candidate = {
  id: string;
  name: string;
  opening: { id: string; title: string };
  stage: { id: string; name: string; kind: string };
  level: "manage" | "interview";
  created_at: string;
  anonymized: boolean;
  email: string;
  phone: string;
  source: string;
  withdrawn: boolean;
  rejection_reason: string;
  employee_id: string | null;
  cover_note?: string;
  consent_at?: string | null;
  cv?: {
    id: string;
    name: string;
    size?: number;
    content_type?: string;
    previewable?: boolean;
    can_download?: boolean;
  }[];
  history?: { from_stage: string; to_stage: string; note: string; by_name: string; at: string }[];
  offer?: Offer | null;
  interviews?: Interview[];
  employee?: { id: string; name: string; code: string; created: boolean };
};
export type Page<T> = { count: number; page: number; page_size: number; results: T[] };
export type Addon = {
  enabled: boolean;
  origins: string[];
  key: string;
  public_url: string;
  max_origins: number;
  script_url: string;
  embed_url: string;
  snippet: string;
  iframe_snippet: string;
};
export type RecruitSettings = {
  retention_months: number;
  stages: { name: string; kind: string }[];
  criteria: string[];
  removed_total: number;
};

async function failure(response: Response): Promise<ApiError> {
  let body: { error?: { code?: string; message?: string; details?: FieldError[] } } = {};
  try {
    body = (await response.json()) as typeof body;
  } catch {
    // a body that is not JSON: the status says enough
  }
  const retry = Number(response.headers.get("Retry-After") ?? "") || undefined;
  return new ApiError(
    response.status,
    body.error?.code ?? `HTTP_${response.status}`,
    body.error?.message ?? "",
    body.error?.details ?? [],
    retry,
  );
}

/** One JSON call to ``/api/v1/<path>``; an error becomes an ``ApiError``. */
export async function rapi<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await apiFetch(`${window.location.origin}/api/v1/${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "NETWORK", t("error.NETWORK"));
  }
  if (!response.ok) throw await failure(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Upload a CV for the ``recruitment.cv`` purpose; returns the file id. */
export async function uploadCv(file: File): Promise<string> {
  const form = new FormData();
  form.set("file", file);
  form.set("purpose", "recruitment.cv");
  let response: Response;
  try {
    response = await apiFetch(`${window.location.origin}/api/v1/files`, {
      method: "POST",
      body: form,
    });
  } catch {
    throw new ApiError(0, "NETWORK", t("error.NETWORK"));
  }
  if (!response.ok) throw await failure(response);
  return ((await response.json()) as { id: string }).id;
}

export const recruitOn = (me: Me | null | undefined, feature?: string): boolean =>
  moduleOn(me, "recruitment") && (feature ? featureOn(me, "recruitment", feature) : true);

export const MANAGE = "recruitment.hiring.manage";
export const INTERVIEW = "recruitment.interview.conduct";
export const REQUEST = "recruitment.position.request";

export function useRecruitOn(feature?: string): boolean {
  const { me } = useSession();
  return recruitOn(me, feature);
}

export const queryString = (values: Record<string, string | number | boolean | undefined>) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== "" && value !== false) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
};

export function useOpening(id: string | undefined) {
  return useQuery({
    enabled: Boolean(id),
    queryKey: ["recruitment", "opening", id],
    queryFn: () => rapi<Opening>(`recruitment/openings/${id}`),
  });
}

export const EMPLOYMENT_TYPES = [
  "full_time",
  "part_time",
  "contract",
  "intern",
  "temporary",
] as const;
export const typeLabel = (value: string) => t(`recType.${value}` as Parameters<typeof t>[0]);
export const statusLabel = (value: string) => t(`recStatus.${value}` as Parameters<typeof t>[0]);
