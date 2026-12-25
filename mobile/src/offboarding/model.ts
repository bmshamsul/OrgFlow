/** Shapes the server really sends for exits and final settlements. */
export type ExitRow = {
  id: string;
  employee: { id: string; employee_code: string; full_name: string };
  status: "planned" | "ended" | "cancelled";
  exit_type: { key: string; name: string };
  notice_given_on: string | null;
  last_working_day: string;
  rehire_eligible: boolean | null;
  deactivate_account: boolean;
  settlement_status: string | null;
  can_see_private: boolean;
  reason?: string;
  interview_notes?: string;
};

export type SettlementLine = {
  code: string;
  name: string;
  kind: "earning" | "deduction" | "info";
  amount: string;
  basis: string;
};

export type Settlement = {
  id: string;
  employee: { id: string; employee_code: string; full_name: string };
  status: "draft" | "submitted" | "approved" | "paid" | "cancelled";
  exit_type: { key: string; name: string };
  last_working_day: string;
  currency: string;
  gross: string;
  deductions: string;
  net: string;
  paid_on: string | null;
  paid_method: string;
  paid_reference: string;
  decision_note: string;
  lines?: SettlementLine[];
  warnings?: string[];
  frozen?: boolean;
  can_approve?: boolean;
  parties?: { prepared_by: string; submitted_by: string; approved_by: string; paid_by: string };
};
