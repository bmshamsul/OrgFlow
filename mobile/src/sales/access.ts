/** What the signed-in user may see and do in Sales (usability only: the server enforces every
 * call). A part shows only when the module is on, its feature is on and the permission is held.
 * The Administrator holds no sales permission and so sees nothing here. */
import type { Me } from "@orgflow/api-client";

import { featureOn } from "../features";
import { can } from "../session";

export type SalesAccess = {
  parties: boolean;
  partiesManage: boolean;
  quotations: boolean;
  quotationsManage: boolean;
  invoices: boolean;
  invoicesManage: boolean;
  reports: boolean;
  /** Feature switches alone: a reports-only user reads reports without the view rights. */
  quotationsOn: boolean;
  invoicesOn: boolean;
  /** Numbering, defaults and company details. */
  settingsDocuments: boolean;
  items: boolean;
  taxes: boolean;
  /** Any of the three settings tabs. */
  settings: boolean;
  /** Anything under Sales on the Me tab. */
  any: boolean;
};

export function salesAccess(me: Me | null): SalesAccess {
  const module = Boolean(me?.modules.some((m) => m.key === "sales"));
  const on = (feature: string) => module && featureOn(me, `sales.${feature}`);
  const a = {
    parties: on("parties") && can(me, "sales.party.view"),
    partiesManage: on("parties") && can(me, "sales.party.manage"),
    quotations: on("quotations") && can(me, "sales.quotation.view"),
    quotationsManage: on("quotations") && can(me, "sales.quotation.manage"),
    invoices: on("invoices") && can(me, "sales.invoice.view"),
    invoicesManage: on("invoices") && can(me, "sales.invoice.manage"),
    reports: on("reports") && can(me, "sales.report.view"),
    quotationsOn: on("quotations"),
    invoicesOn: on("invoices"),
    settingsDocuments: module && can(me, "sales.settings.manage"),
    items: module && can(me, "sales.item.manage"),
    taxes: module && can(me, "sales.tax.manage"),
  };
  const settings = a.settingsDocuments || a.items || a.taxes;
  return {
    ...a,
    settings,
    any: a.parties || a.quotations || a.invoices || a.reports || settings,
  };
}
