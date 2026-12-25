/** The shapes the recruitment API sends (the generated client types them as open records). */
export type Ref = { id: string; name: string };
export type Stage = { id: string; name: string; kind: string; order: number };
export type Opening = {
  id: string;
  title: string;
  status: "draft" | "published" | "closed";
  department: Ref;
  branch: Ref | null;
  headcount: number;
  employment_type: string;
  description: string;
  requirements: string;
  location_text: string;
  closing_date: string | null;
  stages: Stage[];
  stage_counts: Record<string, number>;
  candidate_count: number;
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
  employee_id: string | null;
  cover_note?: string;
  cv?: { id: string; name: string; content_type?: string }[];
  history?: { from_stage: string; to_stage: string; note: string; by_name: string; at: string }[];
  interviews?: Interview[];
};
export type Page<T> = { count: number; page: number; page_size: number; results: T[] };
