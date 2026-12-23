/** The company overview call. */
import { companyOverview } from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import { toQuery, type CompanyOverview, type OverviewFilters } from "./model";

export const loadOverview = (filters: OverviewFilters): Promise<Outcome<CompanyOverview>> => {
  const query = toQuery(filters) ?? {};
  return call<CompanyOverview>(
    companyOverview({ query: query as never }) as unknown as Promise<{
      data?: CompanyOverview;
      error?: unknown;
      response?: Response;
    }>,
  );
};
