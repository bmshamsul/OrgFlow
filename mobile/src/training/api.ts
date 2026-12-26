/** Training calls. They use the shared client with plain paths: the bodies are typed here. */
import { client } from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import type { Certificate, Course, Enrolment, Page, Session, TrainingRequest } from "./model";

export const PAGE_SIZE = 25;
const BASE = "/api/v1/training";

type Settled<T> = { data?: T; error?: unknown; response?: Response };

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

const list = <T>(path: string, page: number, query: Record<string, unknown> = {}) =>
  pageOf(
    call<Page<T>>(
      client.get({
        url: `${BASE}/${path}`,
        query: { page, page_size: PAGE_SIZE, ...query },
      } as never) as unknown as Promise<Settled<Page<T>>>,
    ),
  );

export const loadEnrolments = (
  page: number,
  scope: "mine" | "team",
  when?: "upcoming" | "history",
) => list<Enrolment>("enrolments", page, { scope, when });

export const loadCertificates = (page: number) =>
  list<Certificate>("certificates", page, { scope: "mine" });

export const loadCourses = (page: number, q: string) =>
  list<Course>("courses", page, { q: q || undefined, active: true });

export const loadRequests = (page: number, scope: "mine" | "team", status?: string) =>
  list<TrainingRequest>("requests", page, { scope, status });

export const loadCourseSessions = (courseId: string) =>
  list<Session>(`courses/${courseId}/sessions`, 1, { page_size: 100 });

export const loadSession = (id: string): Promise<Outcome<Session>> =>
  call<Session>(
    client.get({ url: `${BASE}/sessions/${id}` } as never) as unknown as Promise<Settled<Session>>,
  );

export const cancelEnrolment = (id: string): Promise<Outcome<Enrolment>> =>
  call<Enrolment>(
    client.post({ url: `${BASE}/enrolments/${id}/cancel` } as never) as unknown as Promise<
      Settled<Enrolment>
    >,
  );

export const sendRequest = (body: {
  course_id: string;
  session_id: string | null;
  reason: string;
}): Promise<Outcome<TrainingRequest>> =>
  call<TrainingRequest>(
    client.post({
      url: `${BASE}/requests`,
      body,
      headers: { "Content-Type": "application/json" },
    } as never) as unknown as Promise<Settled<TrainingRequest>>,
  );

export const withdrawRequest = (id: string): Promise<Outcome<TrainingRequest>> =>
  call<TrainingRequest>(
    client.post({ url: `${BASE}/requests/${id}/cancel` } as never) as unknown as Promise<
      Settled<TrainingRequest>
    >,
  );
