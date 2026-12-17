/** Pure parts of Sales on Android: the line arithmetic (the same table as the server's calc.py and
 * the web client), the visibility rules, and the links the server puts in notifications. */
import { describe, expect, it } from "@jest/globals";

import { routeForLink } from "../src/features";
import { salesAccess } from "../src/sales/access";
import {
  blankLine,
  centsText,
  computeFigures,
  isAmount,
  isFigures,
  lineFrom,
  lineInput,
  todayInZone,
  linePayload,
  money,
  parseScaled,
  quantityText,
  type Figures,
  type LineInput,
} from "../src/sales/model";
import { SALES_MODULES, line as savedLine } from "../test-support/salesServer";
import { meBody } from "../test-support/fakeServer";

const line = (
  quantity: string,
  unit_price: string,
  tax_percent = "0",
  discount_type: "percent" | "amount" = "percent",
  discount_value = "",
): LineInput => ({ quantity, unit_price, discount_type, discount_value, tax_percent });

const figuresOf = (...args: Parameters<typeof computeFigures>): Figures => {
  const found = computeFigures(...args);
  if (!isFigures(found)) throw new Error(`no figures: ${found.field}`);
  return found;
};
const text = (f: Figures) => [
  centsText(f.subtotal),
  centsText(f.discountTotal),
  centsText(f.taxTotal),
  centsText(f.total),
];

describe("line arithmetic (the server's documented table)", () => {
  it("plain line with tax", () => {
    expect(text(figuresOf([line("2", "1000", "15")], "amount", ""))).toEqual([
      "2000.00",
      "0.00",
      "300.00",
      "2300.00",
    ]);
  });

  it("rounds a percent discount and tax half up", () => {
    const f = figuresOf([line("3", "33.33", "15", "percent", "10")], "amount", "");
    expect(f.lines[0]).toMatchObject({ gross: 9999n, discount: 1000n, net: 8999n, tax: 1350n });
    expect(text(f)).toEqual(["99.99", "10.00", "13.50", "103.49"]);
  });

  it("handles a decimal quantity and a fixed discount", () => {
    const f = figuresOf([line("1.5", "10.01", "5", "amount", "0.02")], "amount", "");
    expect(text(f)).toEqual(["15.02", "0.02", "0.75", "15.75"]);
  });

  it("rounds tax per line, not on the sum", () => {
    const f = figuresOf([line("1", "0.10", "15"), line("1", "0.10", "15")], "amount", "");
    expect(text(f)).toEqual(["0.20", "0.00", "0.04", "0.24"]);
  });

  it("shares a document percent discount over the lines", () => {
    const f = figuresOf(
      [line("1", "100", "15"), line("1", "200", "15"), line("1", "300", "15")],
      "percent",
      "10",
    );
    expect(f.lines.map((l) => centsText(l.share))).toEqual(["10.00", "20.00", "30.00"]);
    expect(f.lines.map((l) => centsText(l.tax))).toEqual(["13.50", "27.00", "40.50"]);
    expect(text(f)).toEqual(["600.00", "60.00", "81.00", "621.00"]);
  });

  it("shares whole cents so the shares add up to the discount", () => {
    const f = figuresOf(
      [line("1", "33.33"), line("1", "33.33"), line("1", "33.34")],
      "amount",
      "10",
    );
    expect(f.lines.map((l) => centsText(l.share))).toEqual(["3.33", "3.33", "3.34"]);
    expect(text(f)).toEqual(["100.00", "10.00", "0.00", "90.00"]);
  });

  it("mixes a line discount, a document discount and a line without tax", () => {
    const f = figuresOf(
      [line("2", "50", "15", "percent", "20"), line("1", "100", "0")],
      "amount",
      "18",
    );
    expect(f.lines[0]).toMatchObject({ net: 8000n, share: 800n, tax: 1080n, total: 8280n });
    expect(f.lines[1]).toMatchObject({ net: 10000n, share: 1000n, total: 9000n });
    expect(text(f)).toEqual(["200.00", "38.00", "10.80", "172.80"]);
  });

  it("gives the larger remainder the extra cent and the earlier line a tie", () => {
    const f = figuresOf([line("1", "1"), line("1", "1"), line("1", "1")], "amount", "0.01");
    expect(f.lines.map((l) => l.share)).toEqual([1n, 0n, 0n]);
  });

  it("breaks a tie of remainders toward the earlier line, like the server", () => {
    const f = figuresOf(
      [line("1", "70", "50"), line("1", "40", "50"), line("1", "10", "50")],
      "amount",
      "40",
    );
    expect(f.lines.map((l) => centsText(l.share))).toEqual(["23.34", "13.33", "3.33"]);
    expect(f.lines.map((l) => centsText(l.tax))).toEqual(["23.33", "13.34", "3.34"]);
    expect(text(f)).toEqual(["120.00", "40.00", "40.01", "120.01"]);
  });

  it("gives the totals the web journey checks against the saved ones", () => {
    // An item at 1000 x 2 with 15% tax, a 500 line, 3 x 33.33 less 10%, and a 100.00 document discount.
    const f = figuresOf(
      [line("2", "1000", "15"), line("1", "500"), line("3", "33.33", "0", "percent", "10")],
      "amount",
      "100",
    );
    expect(text(f)).toEqual(["2599.99", "110.00", "288.42", "2778.41"]);
    expect(f.lines.reduce((sum, l) => sum + l.share, 0n)).toBe(10000n);
  });

  it("waits instead of guessing when a line is not complete", () => {
    expect(computeFigures([], "amount", "")).toEqual({ field: "lines", index: null });
    expect(computeFigures([line("0", "10")], "amount", "")).toEqual({
      field: "quantity",
      index: 0,
    });
    expect(computeFigures([line("1", "")], "amount", "")).toEqual({
      field: "unit_price",
      index: 0,
    });
    expect(computeFigures([line("1", "10", "0", "amount", "11")], "amount", "")).toEqual({
      field: "discount_value",
      index: 0,
    });
    expect(computeFigures([line("1", "10")], "percent", "101")).toEqual({
      field: "discount_value",
      index: null,
    });
    expect(computeFigures([line("1", "10", "101")], "amount", "")).toEqual({
      field: "tax_rate_id",
      index: 0,
    });
  });

  it("reads and writes decimals exactly", () => {
    expect(parseScaled("12.345", 2)).toBe(1235n);
    expect(parseScaled("0.005", 2)).toBe(1n);
    expect(parseScaled("0.004", 2)).toBe(0n);
    expect(parseScaled(".5", 2)).toBe(50n);
    expect(parseScaled("abc", 2)).toBeNull();
    expect(parseScaled("", 2)).toBeNull();
    expect(centsText(5n)).toBe("0.05");
    expect(centsText(123456n)).toBe("1234.56");
    expect(centsText(-5n)).toBe("-0.05");
  });
});

describe("helpers", () => {
  it("formats money and quantities", () => {
    expect(money("1234.5", "BDT")).toBe("BDT 1,234.50");
    expect(money("12", "")).toBe("12.00");
    expect(money(null, "BDT")).toBe("");
    expect(quantityText("2.000")).toBe("2");
    expect(quantityText("1.500")).toBe("1.5");
  });

  it("checks money text", () => {
    expect(isAmount("12")).toBe(true);
    expect(isAmount("12.50")).toBe(true);
    expect(isAmount("12.505")).toBe(false);
    expect(isAmount("-1")).toBe(false);
    expect(isAmount("")).toBe(false);
  });

  it("turns a saved line into an editor line and back into a body", () => {
    const draft = lineFrom(savedLine() as never, "k1");
    expect(draft).toMatchObject({
      description: "Consulting",
      quantity: "2",
      unitPrice: "100.00",
      taxRateId: "t1",
      taxPercent: "15.00",
      discountValue: "",
    });
    expect(linePayload(draft)).toEqual({
      item_id: null,
      description: "Consulting",
      quantity: "2",
      unit: "hour",
      unit_price: "100.00",
      discount_type: "percent",
      discount_value: "0",
      tax_rate_id: "t1",
    });
    expect(lineInput(draft).tax_percent).toBe("15.00");
    // No tax chosen means 0 percent whatever was left in the field.
    expect(lineInput({ ...draft, taxRateId: "" }).tax_percent).toBe("0");
    expect(blankLine("a")).toMatchObject({ quantity: "1", unitPrice: "", discountType: "percent" });
  });
});

describe("what a person sees", () => {
  const me = (permissions: Record<string, string[]>, modules = SALES_MODULES) =>
    meBody({ modules, permissions }) as never;
  const ORG = ["organization"];

  it("shows each part only with its module, feature and permission", () => {
    expect(salesAccess(me({ "sales.quotation.view": ["own"] }))).toMatchObject({
      quotations: true,
      quotationsManage: false,
      invoices: false,
      parties: false,
      reports: false,
      settings: false,
      any: true,
    });
    expect(salesAccess(me({ "sales.item.manage": ORG }))).toMatchObject({
      items: true,
      taxes: false,
      settings: true,
      any: true,
    });
  });

  it("hides a part whose feature is off", () => {
    const noInvoices = SALES_MODULES.map((m) =>
      m.key === "sales" ? { ...m, features: m.features.filter((f) => f !== "sales.invoices") } : m,
    );
    expect(salesAccess(me({ "sales.invoice.view": ORG }, noInvoices))).toMatchObject({
      invoices: false,
      any: false,
    });
  });

  it("shows nothing while the module is off, or to someone with no sales right", () => {
    expect(salesAccess(me({ "sales.quotation.view": ORG }, []))).toMatchObject({ any: false });
    expect(salesAccess(me({ "accounts.user.manage": ORG }))).toMatchObject({ any: false });
    expect(salesAccess(null)).toMatchObject({ any: false });
  });
});

describe("notification links", () => {
  it("turns the links the server sends into screens", () => {
    expect(routeForLink("/sales/quotations/abc")).toBe("/sales/quotation/abc");
    expect(routeForLink("/sales/invoices/abc")).toBe("/sales/invoice/abc");
    expect(routeForLink("/sales/customers/abc")).toBe("/sales/customer/abc");
    expect(routeForLink("/sales/other")).toBeNull();
  });
});

describe("fixes of the review", () => {
  it("uses the listed rate's percent as it is now and the saved one otherwise", () => {
    const draft = { ...blankLine("k"), taxRateId: "r1", taxPercent: "10.00" };
    expect(lineInput(draft, [{ id: "r1", percent: "15.00" }]).tax_percent).toBe("15.00");
    expect(lineInput(draft, []).tax_percent).toBe("10.00");
    expect(
      lineInput({ ...draft, taxRateId: "" }, [{ id: "r1", percent: "15.00" }]).tax_percent,
    ).toBe("0");
  });

  it("does not turn an empty price into zero", () => {
    expect(linePayload({ ...blankLine("k"), unitPrice: "" }).unit_price).toBe("");
    expect(linePayload({ ...blankLine("k"), unitPrice: " 12.50 " }).unit_price).toBe("12.50");
  });

  it("names the date in the organization's time zone", () => {
    const instant = new Date("2031-03-03T20:00:00Z");
    expect(todayInZone("Asia/Dhaka", instant)).toBe("2031-03-04");
    expect(todayInZone("America/New_York", instant)).toBe("2031-03-03");
    expect(todayInZone("Not/AZone", instant)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
