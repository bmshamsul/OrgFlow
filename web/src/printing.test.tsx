/** Print designs (Settings): the form, the live preview address, saving, the logo and versions. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import { PrintDesignsPage, previewAddress, type Settings } from "./pages/PrintDesigns";
import {
  ADMIN,
  background,
  csrf,
  meHandler,
  renderApp,
  server,
  startMockServer,
} from "./test-utils";

startMockServer();

const SETTINGS: Settings = {
  logo_file_id: null,
  logo_position: "left",
  logo_height: 48,
  company_name: "",
  tax_id: "",
  show_address: true,
  show_phone: true,
  show_email: true,
  show_website: false,
  show_tax_id: true,
  header_text: "",
  accent_color: "#1D4ED8",
  text_color: "#111827",
  font_family: "helvetica",
  base_font_size: 10,
  paper: "a4",
  margin_mm: 15,
  table_style: "lines",
  footer_text: "",
  show_page_numbers: true,
  show_printed_date: false,
  watermark_mode: "none",
  watermark_text: "",
  watermark_size: 90,
  watermark_angle: 30,
  watermark_opacity: 0.1,
  status_watermarks: true,
  documents: {},
};
const DESIGN = {
  version: "v1",
  number: 1,
  settings: SETTINGS,
  created_at: "2026-12-21T08:00:00Z",
  note: "Default",
};
const INVOICE_DEFAULTS = {
  layout: "classic",
  sections: {
    title_block: { visible: true, label: "", order: 0 },
    party: { visible: true, label: "", order: 1 },
    items_table: { visible: true, label: "", order: 2 },
    totals: { visible: true, label: "", order: 3 },
    notes: { visible: true, label: "", order: 4 },
    terms: { visible: true, label: "", order: 5 },
  },
  columns: {
    number: { visible: true, label: "" },
    description: { visible: true, label: "" },
    discount: { visible: true, label: "" },
    amount: { visible: true, label: "" },
  },
  texts: [],
};
const INVOICE = {
  key: "sales.invoice",
  label: "Invoice",
  sections: [
    { key: "title_block", label: "", can_hide: false, movable: false, labelled: false },
    { key: "party", label: "Bill to", can_hide: true, movable: false, labelled: true },
    { key: "items_table", label: "", can_hide: false, movable: false, labelled: false },
    { key: "totals", label: "", can_hide: false, movable: false, labelled: false },
    { key: "notes", label: "Notes", can_hide: true, movable: true, labelled: true },
    { key: "terms", label: "Terms", can_hide: true, movable: true, labelled: true },
  ],
  columns: [
    { key: "number", label: "#", weight: 22, can_hide: true },
    { key: "description", label: "Description", weight: 200, can_hide: false },
    { key: "discount", label: "Discount", weight: 58, can_hide: true },
    { key: "amount", label: "Amount", weight: 75, can_hide: false },
  ],
  defaults: INVOICE_DEFAULTS,
  layouts: ["classic", "modern", "compact"],
  positions: ["after_details", "before_signatures", "end"],
  limits: { text_blocks: 5, title: 60, body: 1000, label: 60 },
};
const bare = (key: string, label: string) => ({
  ...INVOICE,
  key,
  label,
  sections: [],
  columns: [],
  defaults: { layout: "classic", sections: {}, columns: {}, texts: [] },
});
const KINDS = [
  INVOICE,
  bare("sales.quotation", "Quotation"),
  bare("payroll.payslip_pdf", "Payslip"),
];
const VERSIONS = [
  {
    version: "v1",
    number: 1,
    created_at: "2026-12-21T08:00:00Z",
    created_by: null,
    note: "Default",
  },
];

const asAdmin = (permissions: string[]): Me => ({
  ...ADMIN,
  permissions: Object.fromEntries(permissions.map((p) => [p, ["organization"]])),
});

function serve(options: { design?: typeof DESIGN; puts?: unknown[]; versions?: unknown[] } = {}) {
  const state = { design: options.design ?? DESIGN };
  server.use(
    meHandler(asAdmin(["printing.design.manage"])),
    csrf,
    ...background(),
    http.get("*/api/v1/printing/design", () => HttpResponse.json(state.design)),
    http.get("*/api/v1/printing/kinds", () => HttpResponse.json(KINDS)),
    http.get("*/api/v1/printing/design/versions", () =>
      HttpResponse.json(options.versions ?? VERSIONS),
    ),
    http.put("*/api/v1/printing/design", async ({ request }) => {
      const body = (await request.json()) as { settings: Partial<Settings> };
      options.puts?.push(body);
      state.design = {
        ...state.design,
        version: "v2",
        number: state.design.number + 1,
        settings: { ...state.design.settings, ...body.settings } as Settings,
      };
      return HttpResponse.json(state.design);
    }),
  );
  return state;
}

const frame = () => screen.getByTestId("preview-frame") as HTMLIFrameElement;

describe("preview address", () => {
  it("carries the kind, the status mark and only what differs from the saved design", () => {
    const draft = {
      ...SETTINGS,
      accent_color: "#0F766E",
      footer_text: "Thank you & bye",
      margin_mm: 20,
    };
    const url = previewAddress("sales.invoice", draft, SETTINGS, "PAID");
    const params = new URL(url, "http://x").searchParams;
    expect(url.startsWith("/api/v1/printing/preview?")).toBe(true);
    expect(Object.fromEntries(params)).toEqual({
      kind: "sales.invoice",
      status_label: "PAID",
      accent_color: "#0F766E",
      footer_text: "Thank you & bye",
      margin_mm: "20",
    });
    expect(previewAddress("sales.invoice", SETTINGS, SETTINGS, "")).toBe(
      "/api/v1/printing/preview?kind=sales.invoice",
    );
  });

  it("never sends the logo (it is changed only through its own routes)", () => {
    const draft = { ...SETTINGS, logo_file_id: "f1" };
    expect(previewAddress("sales.invoice", draft, SETTINGS, "")).not.toContain("logo_file_id");
  });
});

describe("print designs page", () => {
  it("is in Settings for a person with the permission and shows the sections", async () => {
    serve();
    renderApp("/settings/print");
    expect(await screen.findByRole("heading", { level: 1, name: "Print designs" })).toBeTruthy();
    const form = await screen.findByRole("form", { name: "Print design settings" });
    for (const title of ["Header", "Footer", "Watermark", "Look", "Paper"]) {
      expect(within(form).getByRole("heading", { name: title })).toBeTruthy();
    }
    expect(screen.getByLabelText("Font")).toHaveProperty("value", "helvetica");
    expect(screen.getByLabelText("Paper size")).toHaveProperty("value", "a4");
    expect(screen.getByLabelText("Margins (mm)")).toHaveProperty("value", "15");
    expect(screen.getByLabelText("Accent colour, hex code")).toHaveProperty("value", "#1D4ED8");
    expect(screen.getByLabelText("Accent colour, colour picker")).toHaveProperty("type", "color");
    // fixed choices are chosen, not typed
    expect(screen.getByLabelText("Font").tagName).toBe("SELECT");
    expect(screen.getByLabelText("Tables").tagName).toBe("SELECT");
  });

  it("shows nothing to a person without the permission", async () => {
    server.use(meHandler(asAdmin(["audit.log.view"])), ...background());
    renderApp("/settings/print");
    expect(await screen.findByText(/not (found|available)|permission/i)).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Print design settings" })).toBeNull();
  });

  it("lists the documents to preview and shows the sample for the chosen one", async () => {
    serve();
    renderApp("/settings/print");
    const kind = await screen.findByLabelText("Document");
    expect(
      within(kind)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Invoice", "Quotation", "Payslip"]);
    await waitFor(
      () => expect(frame().getAttribute("src")).toBe("/api/v1/printing/preview?kind=sales.invoice"),
      { timeout: 3000 },
    );
    fireEvent.change(kind, { target: { value: "payroll.payslip_pdf" } });
    await waitFor(
      () =>
        expect(frame().getAttribute("src")).toBe(
          "/api/v1/printing/preview?kind=payroll.payslip_pdf",
        ),
      { timeout: 3000 },
    );
    expect(frame().getAttribute("title")).toBe(
      "Preview of the Payslip with the settings on this page",
    );
    expect(
      screen.getByText("The preview uses invented sample data, never your records."),
    ).toBeTruthy();
  });

  it("updates the preview with the unsaved colour and footer text", async () => {
    serve();
    renderApp("/settings/print");
    fireEvent.change(await screen.findByLabelText("Accent colour, hex code"), {
      target: { value: "#0F766E" },
    });
    fireEvent.change(screen.getByLabelText("Footer text"), { target: { value: "Thank you" } });
    fireEvent.change(screen.getByLabelText("Status mark in the preview"), {
      target: { value: "DRAFT" },
    });
    await waitFor(
      () => {
        const params = new URL(frame().getAttribute("src") ?? "", "http://x").searchParams;
        expect(params.get("accent_color")).toBe("#0F766E");
        expect(params.get("footer_text")).toBe("Thank you");
        expect(params.get("status_label")).toBe("DRAFT");
      },
      { timeout: 3000 },
    );
    expect(screen.getByText("You have changes that are not saved.")).toBeTruthy();
  });

  it("keeps the colour picker and the hex box in step", async () => {
    serve();
    renderApp("/settings/print");
    const picker = await screen.findByLabelText("Text colour, colour picker");
    fireEvent.change(picker, { target: { value: "#ff0000" } });
    expect(screen.getByLabelText("Text colour, hex code")).toHaveProperty("value", "#FF0000");
  });

  it("saves the whole form as a new version without the logo", async () => {
    const puts: unknown[] = [];
    serve({ puts });
    renderApp("/settings/print");
    fireEvent.change(await screen.findByLabelText("Accent colour, hex code"), {
      target: { value: "#0F766E" },
    });
    fireEvent.change(screen.getByLabelText("Footer text"), {
      target: { value: "{company} - thank you" },
    });
    fireEvent.change(screen.getByLabelText("Font"), { target: { value: "times" } });
    fireEvent.change(screen.getByLabelText("Text size"), { target: { value: "11" } });
    fireEvent.click(screen.getByRole("button", { name: "Save design" }));
    expect(await screen.findByText("Saved as version 2.")).toBeTruthy();
    const body = puts[0] as { settings: Record<string, unknown> };
    expect(body.settings["accent_color"]).toBe("#0F766E");
    expect(body.settings["footer_text"]).toBe("{company} - thank you");
    expect(body.settings["font_family"]).toBe("times");
    expect(body.settings["base_font_size"]).toBe(11);
    expect("logo_file_id" in body.settings && body.settings["logo_file_id"] !== undefined).toBe(
      false,
    );
    await waitFor(() =>
      expect(screen.queryByText("You have changes that are not saved.")).toBeNull(),
    );
  });

  it("shows the server's message next to the field that is not valid", async () => {
    serve();
    server.use(
      http.put("*/api/v1/printing/design", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "x",
              details: [
                {
                  field: "footer_text",
                  code: "INVALID_PLACEHOLDER",
                  message: "Only {company}, {date}, {page} and {pages} can be used between braces.",
                },
              ],
              request_id: "r",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/settings/print");
    fireEvent.change(await screen.findByLabelText("Footer text"), { target: { value: "{name}" } });
    fireEvent.click(screen.getByRole("button", { name: "Save design" }));
    expect(await screen.findByText(/Only \{company\}/)).toBeTruthy();
  });

  it("resets to the default design after a confirmation", async () => {
    serve();
    server.use(
      http.post("*/api/v1/printing/design/reset", () =>
        HttpResponse.json({ ...DESIGN, version: "v3", number: 3, note: "Reset to default" }),
      ),
    );
    renderApp("/settings/print");
    fireEvent.click(await screen.findByRole("button", { name: "Reset to default" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Reset the design?")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset to default" }));
    expect(await screen.findByText("The default design was saved as version 3.")).toBeTruthy();
  });

  it("uploads a logo and shows it, then removes it", async () => {
    serve();
    const uploads: string[] = [];
    server.use(
      http.post("*/api/v1/printing/design/logo", async ({ request }) => {
        uploads.push(request.headers.get("content-type") ?? "");
        return HttpResponse.json({
          ...DESIGN,
          version: "v2",
          number: 2,
          settings: { ...SETTINGS, logo_file_id: "f1" },
          note: "Logo changed",
        });
      }),
      http.delete("*/api/v1/printing/design/logo", () =>
        HttpResponse.json({ ...DESIGN, version: "v3", number: 3, note: "Logo removed" }),
      ),
    );
    renderApp("/settings/print");
    expect(await screen.findByText("No logo yet")).toBeTruthy();
    const input = screen.getByTestId("logo-file") as HTMLInputElement;
    expect(input.accept).toBe("image/png,image/jpeg");
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array([1, 2, 3])], "logo.png", { type: "image/png" })] },
    });
    expect(await screen.findByText("The logo was saved as a new version.")).toBeTruthy();
    expect(uploads[0]).toMatch(/^multipart\/form-data/);
    const image = (await screen.findByAltText("The current logo")) as HTMLImageElement;
    expect(image.getAttribute("src")).toBe("/api/v1/files/f1/view");
    // with a logo, the logo can be the watermark
    expect(
      within(screen.getByLabelText("Watermark", { selector: "select" })).getByRole("option", {
        name: "The logo",
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove the logo" }));
    expect(await screen.findByText("The logo was removed.")).toBeTruthy();
    expect(await screen.findByText("No logo yet")).toBeTruthy();
  });

  it("explains why a logo was refused", async () => {
    serve();
    server.use(
      http.post("*/api/v1/printing/design/logo", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "x",
              details: [
                {
                  field: "file",
                  code: "TYPE_NOT_ALLOWED",
                  message: "Only PNG and JPEG pictures can be used.",
                },
              ],
              request_id: "r",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/settings/print");
    await screen.findByText("No logo yet");
    fireEvent.change(screen.getByTestId("logo-file"), {
      target: { files: [new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" })] },
    });
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("lists the versions with who saved them and marks the current one", async () => {
    serve({
      versions: [
        {
          version: "v2",
          number: 2,
          created_at: "2026-12-21T09:30:00Z",
          created_by: "Rahim Uddin",
          note: "",
        },
        ...VERSIONS,
      ],
      design: { ...DESIGN, version: "v2", number: 2 },
    });
    renderApp("/settings/print");
    const row = await screen.findByTestId("version-2");
    expect(within(row).getByText("Rahim Uddin")).toBeTruthy();
    expect(within(row).getByText("Current")).toBeTruthy();
    const first = screen.getByTestId("version-1");
    expect(within(first).getByText("Installation")).toBeTruthy();
    expect(within(first).queryByText("Current")).toBeNull();
  });

  it("warns when a text is too long for the preview address", async () => {
    serve();
    renderApp("/settings/print");
    fireEvent.click(await screen.findByRole("button", { name: "Add a text block" }));
    fireEvent.change(screen.getByLabelText("Text of the text block 1"), {
      target: { value: "ক".repeat(1000) },
    });
    expect(
      await screen.findByText(/cannot show texts this long/, {}, { timeout: 3000 }),
    ).toBeTruthy();
  });

  it("is a page of its own", () => {
    expect(typeof PrintDesignsPage).toBe("function");
  });
});

describe("documents: layout, parts, columns and text blocks", () => {
  const docParams = () =>
    new URL(frame().getAttribute("src") ?? "", "http://x").searchParams.get("doc");
  const docOf = () => JSON.parse(docParams() ?? "null");

  it("builds the preview address from the unsaved choices of the document", () => {
    const draft = {
      ...SETTINGS,
      documents: { "sales.invoice": { ...INVOICE_DEFAULTS, layout: "modern" } },
    };
    const params = new URL(previewAddress("sales.invoice", draft, SETTINGS, ""), "http://x")
      .searchParams;
    expect(JSON.parse(params.get("doc") ?? "{}").layout).toBe("modern");
    // another document of the same design has no choices of its own
    expect(previewAddress("sales.quotation", draft, SETTINGS, "")).not.toContain("doc=");
    // a document taken back to its defaults says so (an empty object)
    const saved = { ...SETTINGS, documents: draft.documents };
    expect(
      new URL(previewAddress("sales.invoice", SETTINGS, saved, ""), "http://x").searchParams.get(
        "doc",
      ),
    ).toBe("{}");
  });

  it("chooses the layout style with radio semantics and previews it", async () => {
    serve();
    renderApp("/settings/print");
    const modern = await screen.findByRole("radio", { name: /Modern/ });
    expect(screen.getByRole("radio", { name: /Classic/ })).toHaveProperty("checked", true);
    fireEvent.click(modern);
    expect(screen.getByRole("radio", { name: /Modern/ })).toHaveProperty("checked", true);
    await waitFor(() => expect(docOf().layout).toBe("modern"), { timeout: 3000 });
    expect(screen.getByText("You have changes that are not saved.")).toBeTruthy();
    // choosing the default again is no change at all
    fireEvent.click(screen.getByRole("radio", { name: /Classic/ }));
    await waitFor(() => expect(frame().getAttribute("src")).not.toContain("doc="), {
      timeout: 3000,
    });
    expect(screen.queryByText("You have changes that are not saved.")).toBeNull();
  });

  it("hides and renames a part, and a required part cannot be hidden", async () => {
    serve();
    renderApp("/settings/print");
    const terms = await screen.findByTestId("section-terms");
    fireEvent.click(within(terms).getByRole("switch", { name: "Show Terms" }));
    fireEvent.change(
      within(screen.getByTestId("section-party")).getByLabelText("Heading of Customer or supplier"),
      {
        target: { value: "Customer" },
      },
    );
    const totals = screen.getByTestId("section-totals");
    expect(within(totals).getByRole("switch", { name: "Show Totals" })).toHaveProperty(
      "disabled",
      true,
    );
    await waitFor(
      () => {
        const doc = docOf();
        expect(doc.sections.terms.visible).toBe(false);
        expect(doc.sections.party.label).toBe("Customer");
      },
      { timeout: 3000 },
    );
  });

  it("moves a part up and down with buttons and announces it", async () => {
    serve();
    renderApp("/settings/print");
    const terms = await screen.findByTestId("section-terms");
    expect(within(terms).getByRole("button", { name: "Move Terms down" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(within(terms).getByRole("button", { name: "Move Terms up" }));
    expect(
      (await screen.findAllByRole("status")).some((s) =>
        /Terms moved to position 1 of 2\./.test(s.textContent ?? ""),
      ),
    ).toBe(true);
    const names = screen.getAllByTestId(/^section-/).map((row) => row.getAttribute("data-testid"));
    expect(names.indexOf("section-terms")).toBeLessThan(names.indexOf("section-notes"));
    // parts with a fixed place have no move buttons
    expect(
      within(screen.getByTestId("section-totals")).queryByRole("button", { name: /Move/ }),
    ).toBeNull();
    await waitFor(
      () => {
        const sections = docOf().sections;
        expect(sections.terms.order).toBeLessThan(sections.notes.order);
      },
      { timeout: 3000 },
    );
  });

  it("hides and renames table columns; required columns stay", async () => {
    serve();
    renderApp("/settings/print");
    const discount = await screen.findByTestId("column-discount");
    fireEvent.click(within(discount).getByRole("switch", { name: "Show the column Discount" }));
    fireEvent.change(within(discount).getByLabelText("Heading of the column Discount"), {
      target: { value: "Rebate" },
    });
    expect(
      within(screen.getByTestId("column-amount")).getByRole("switch", {
        name: "Show the column Amount",
      }),
    ).toHaveProperty("disabled", true);
    await waitFor(
      () => expect(docOf().columns.discount).toEqual({ visible: false, label: "Rebate" }),
      { timeout: 3000 },
    );
  });

  it("adds, edits and removes text blocks, at most five", async () => {
    serve();
    renderApp("/settings/print");
    const add = await screen.findByRole("button", { name: "Add a text block" });
    fireEvent.click(add);
    fireEvent.change(screen.getByLabelText("Title of the text block 1"), {
      target: { value: "Bank details" },
    });
    fireEvent.change(screen.getByLabelText("Text of the text block 1"), {
      target: { value: "Pay to {company}" },
    });
    fireEvent.change(screen.getByLabelText("Place text block 1"), {
      target: { value: "after_details" },
    });
    await waitFor(
      () =>
        expect(docOf().texts).toEqual([
          { title: "Bank details", body: "Pay to {company}", position: "after_details" },
        ]),
      { timeout: 3000 },
    );
    for (let n = 0; n < 4; n += 1)
      fireEvent.click(screen.getByRole("button", { name: "Add a text block" }));
    expect(screen.getByRole("button", { name: "Add a text block" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByText("A document can have at most 5 text blocks.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove text block 5" }));
    expect(screen.getByRole("button", { name: "Add a text block" })).toHaveProperty(
      "disabled",
      false,
    );
  });

  it("resets one document to its default", async () => {
    serve();
    renderApp("/settings/print");
    const reset = await screen.findByRole("button", { name: "Reset this document to default" });
    expect(reset).toHaveProperty("disabled", true);
    fireEvent.click(await screen.findByRole("radio", { name: /Compact/ }));
    expect(reset).toHaveProperty("disabled", false);
    fireEvent.click(reset);
    expect(screen.getByRole("radio", { name: /Classic/ })).toHaveProperty("checked", true);
    expect(screen.queryByText("You have changes that are not saved.")).toBeNull();
  });

  it("sends a document that went back to its default as null", async () => {
    const puts: unknown[] = [];
    const saved = {
      ...DESIGN,
      settings: {
        ...SETTINGS,
        documents: { "sales.invoice": { ...INVOICE_DEFAULTS, layout: "compact" } },
      },
    };
    serve({ puts, design: saved });
    renderApp("/settings/print");
    fireEvent.click(await screen.findByRole("button", { name: "Reset this document to default" }));
    fireEvent.click(screen.getByRole("button", { name: "Save design" }));
    expect(await screen.findByText("Saved as version 2.")).toBeTruthy();
    const body = puts[0] as { settings: { documents: Record<string, unknown> } };
    expect(body.settings.documents["sales.invoice"]).toBeNull();
  });

  it("shows the server's message next to a text block that is not valid", async () => {
    serve();
    server.use(
      http.put("*/api/v1/printing/design", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "x",
              details: [
                {
                  field: "documents.sales.invoice.texts.0.body",
                  code: "INVALID_PLACEHOLDER",
                  message: "Only {company} and {date} can be used between braces.",
                },
              ],
              request_id: "r",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/settings/print");
    fireEvent.click(await screen.findByRole("button", { name: "Add a text block" }));
    fireEvent.change(screen.getByLabelText("Text of the text block 1"), {
      target: { value: "{x}" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save design" }));
    expect(await screen.findByText(/Only \{company\} and \{date\}/)).toBeTruthy();
  });
});
