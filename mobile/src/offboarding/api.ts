import {
  hrEmployeeExitGet,
  payrollMySettlement,
  payrollSettlementsGet,
  payrollSettlementsList,
} from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import type { ExitRow, Settlement } from "./model";

type Settled<T> = { data?: T; error?: unknown; response?: Response };
const run = <T>(request: Promise<unknown>): Promise<Outcome<T>> =>
  call<T>(request as Promise<Settled<T>>);

/** The exit of an employee; status "none" (no exit recorded) is a successful ``null``. */
export const loadExit = async (employeeId: string): Promise<Outcome<ExitRow | null>> => {
  const found = await run<ExitRow | { status: "none" }>(
    hrEmployeeExitGet({ path: { employee_id: employeeId } }),
  );
  if (!found.ok) return found;
  return { ok: true, data: found.data.status === "none" ? null : (found.data as ExitRow) };
};
export const loadSettlements = () => run<Settlement[]>(payrollSettlementsList());
export const loadSettlement = (id: string) =>
  run<Settlement>(payrollSettlementsGet({ path: { settlement_id: id } }));
/** Your own approved statement; none (404) is a successful ``null``. */
export const loadMySettlement = async (): Promise<Outcome<Settlement | null>> => {
  const found = await run<Settlement>(payrollMySettlement());
  if (found.ok) return found;
  return found.status === 404 ? { ok: true, data: null } : found;
};
export const exitCall = run;
