/** Recruitment calls. They use the shared client with plain paths: the bodies are typed here. */
import { client } from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import type { Candidate, Interview, Opening, Page } from "./model";

export const PAGE_SIZE = 25;

type Settled<T> = { data?: T; error?: unknown; response?: Response };
const get = <T>(url: string, query?: Record<string, unknown>): Promise<Outcome<T>> =>
  call<T>(client.get({ url, query } as never) as unknown as Promise<Settled<T>>);

/** A list reply as an array, whatever else the server (or a fake one) answered. */
async function list<T>(request: Promise<Outcome<T[]>>): Promise<Outcome<T[]>> {
  const result = await request;
  return result.ok ? { ok: true, data: Array.isArray(result.data) ? result.data : [] } : result;
}

/** A page reply with its rows and count always present. */
async function pageOf<T>(request: Promise<Outcome<Page<T>>>): Promise<Outcome<Page<T>>> {
  const result = await request;
  if (!result.ok) return result;
  const data = result.data as Partial<Page<T>> | null;
  return {
    ok: true,
    data: {
      count: data?.count ?? 0,
      page: data?.page ?? 1,
      page_size: data?.page_size ?? PAGE_SIZE,
      results: Array.isArray(data?.results) ? data.results : [],
    },
  };
}

export const loadOpenings = (page: number) =>
  pageOf(get<Page<Opening>>("/api/v1/recruitment/openings", { page, page_size: PAGE_SIZE }));

export const loadOpening = (id: string) => get<Opening>(`/api/v1/recruitment/openings/${id}`);

export const loadOpeningCandidates = (id: string, includeClosed: boolean) =>
  list(
    get<Candidate[]>(`/api/v1/recruitment/openings/${id}/candidates`, {
      include_closed: includeClosed || undefined,
    }),
  );

export const loadCandidates = (page: number, q: string) =>
  pageOf(
    get<Page<Candidate>>("/api/v1/recruitment/candidates", {
      page,
      page_size: PAGE_SIZE,
      q: q || undefined,
    }),
  );

export const loadCandidate = (id: string) => get<Candidate>(`/api/v1/recruitment/candidates/${id}`);

export const loadMyInterviews = () => list(get<Interview[]>("/api/v1/recruitment/interviews/mine"));

export const saveScorecard = (
  interviewId: string,
  body: {
    ratings: Record<string, number>;
    recommendation: string;
    note: string;
    submit: boolean;
  },
): Promise<Outcome<Interview>> =>
  call<Interview>(
    client.put({
      url: `/api/v1/recruitment/interviews/${interviewId}/scorecard`,
      body,
      headers: { "Content-Type": "application/json" },
    } as never) as unknown as Promise<Settled<Interview>>,
  );
