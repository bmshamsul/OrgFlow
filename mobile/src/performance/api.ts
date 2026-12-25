/** Performance calls. They use the shared client with plain paths: the bodies are typed here. */
import { client } from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import type { Draft, Page, ReviewDetail, ReviewRow, Step } from "./model";

export const PAGE_SIZE = 25;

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

const list = (url: string, query: Record<string, unknown>) =>
  pageOf(
    call<Page<ReviewRow>>(
      client.get({ url, query } as never) as unknown as Promise<Settled<Page<ReviewRow>>>,
    ),
  );

export const loadMyReviews = (page: number) =>
  list("/api/v1/performance/reviews/mine", { page, page_size: PAGE_SIZE });

export const loadAssignedReviews = (page: number, waiting: boolean) =>
  list("/api/v1/performance/reviews/assigned", {
    page,
    page_size: PAGE_SIZE,
    waiting: waiting || undefined,
  });

export const loadReview = (id: string): Promise<Outcome<ReviewDetail>> =>
  call<ReviewDetail>(
    client.get({ url: `/api/v1/performance/reviews/${id}` } as never) as unknown as Promise<
      Settled<ReviewDetail>
    >,
  );

const stepUrl = (id: string, step: Step) => `/api/v1/performance/reviews/${id}/steps/${step}`;

/** Save what was typed without sending it (every field may be empty). */
export const saveDraft = (id: string, step: Step, body: Draft): Promise<Outcome<ReviewDetail>> =>
  call<ReviewDetail>(
    client.put({
      url: stepUrl(id, step),
      body,
      headers: { "Content-Type": "application/json" },
    } as never) as unknown as Promise<Settled<ReviewDetail>>,
  );

/** Send the step. The body always carries what is on the screen (an empty body would send the
 * saved draft, which may be older). */
export const submitStep = (id: string, step: Step, body: Draft): Promise<Outcome<ReviewDetail>> =>
  call<ReviewDetail>(
    client.post({
      url: stepUrl(id, step),
      body,
      headers: { "Content-Type": "application/json" },
    } as never) as unknown as Promise<Settled<ReviewDetail>>,
  );
