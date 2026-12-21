# ADR-012: Print designs (the `printing` platform service and the PDF engine)

Status: PROPOSED
Date: 2026-12-21

## Context
The PO decided (decision-register Part H, row 2026-12-21 13:13) that printed documents get one company-wide design that
an administrator can change: logo, header, footer, colours, fonts, paper and a watermark. Quotations, invoices and
payslips were drawn separately by Sales and Payroll with the in-house PDF writer (DR-17: no new dependency, Helvetica
only, no pictures, no colours).

## Problem
Give every printed document the same configurable look without a new dependency, without letting one module reach into
another, and without letting a design change alter an invoice that was already issued.

## Options considered
1. Each module keeps its own layout and reads a shared settings table. Simple, but the look drifts and every module
   re-implements the letterhead, footer and watermark.
2. A PDF library (ReportLab, WeasyPrint, fpdf2). Rich, but a new dependency with native or large transitive parts, and
   DR-17 says no.
3. A platform service `printing` that draws the common parts (letterhead, footer, page numbers, watermark) around a
   body the owning module draws, on top of an extended in-house writer. Chosen.

## Decision / recommendation
- **Engine** (`orgflow/common/pdf.py`, standard library only): A4 and Letter, configurable margins, Helvetica, Times and
  Courier with bold (AFM width tables; Courier is monospaced 600), RGB colours, JPEG (DCTDecode) and PNG pictures (8-bit
  grey, RGB and RGBA, not interlaced; alpha becomes a soft mask; an RGB PNG without alpha is passed through with its PNG
  predictor), transparent and turned text and pictures for watermarks (ExtGState `ca`/`CA`), and two-pass "Page n of m".
  Output is deterministic. Shared body helpers (`heading`, `key_values`, `table` in three styles, `totals`, `notes`) keep
  documents consistent. Characters outside WinAnsi still print as `?` (DR-17 stands).
- **Service** (`orgflow/modules/printing`, kind `platform`, no business function): `PrintDesign` is one row created by the
  migration; every save is a new immutable `PrintDesignVersion` (append-only for the runtime role, audited). Consumers call
  `printing.interface.render(kind, build, branch_id=, status_label=, design_version=)`, get `(bytes, version_id)`, and
  register kinds with a sample body (`register_kind`) for the preview. Rendering is consumer-gated (the manifest of the
  consuming module declares `printing` with its kinds). `printing` imports no business module (import-linter contract).
- **Identity and branches**: the header uses the design's company name, else what the consumer supplies (Sales company
  details), else the organization; address and phone come from the branch of the document when the branch has them.
- **Status marks**: the consumer names the label (DRAFT, PAID, VOID, CANCELLED, COPY); the design may switch automatic marks off.
- **Issued invoices keep their design**: the invoice stores `print_design_version` when it is issued (frozen by the database
  guard); every later print uses that version. An invoice issued before designs existed uses the first (default) version.
  Quotations and payslips use the current design.
- **Permission**: `printing.design.manage`, organization scope, `management` category, in the Administrator baseline
  (configuration only; the preview shows invented data; authorization-model.md 6a). The Owner holds it automatically.
- **Preview**: a sample PDF per registered kind. `POST printing/preview` takes the draft settings in the body; because the
  page's content security policy lets a frame load only from its own origin (no `blob:`), the web page uses the same
  endpoint as `GET` with the draft as query parameters.

## Consequences
- A logo is a file of purpose `printing.logo`, read by the service itself (`files.interface.read_trusted`) and never by a
  user, so a salesperson who prints an invoice needs no right on the logo file. Old versions keep their logo file.
- Fonts are the Standard 14 and are not embedded; a viewer substitutes if it lacks them.
- A PNG is decoded in pure Python only when it has alpha (limit: 4 million pixels, 2 MB); the result is cached.
- Documents drawn by modules that do not exist yet (D2 and later) register a kind and draw their body; no change to the engine.
- Open for the PO: a Bengali-capable font (DR-17) is still out of scope; embedding TrueType fonts would need a subsetting writer.

## Revision note 2026-12-21 (D3: per-document layouts and content, PO decision 19:23)
- **Per-kind choices live inside the company design** (`settings.documents`, by kind key), so they are versioned with it and
  an issued invoice keeps them with its version. No new table, no migration. An absent kind prints as before (the defaults
  reproduce the earlier output byte for byte; a test compares the complete default choices with no choices).
- **Schema**: a consumer registers, with its kind, its sections (stable key, default heading, `can_hide`, `movable`,
  `labelled`) and table columns (key, heading, width weight, `can_hide`). Parts that make the document what it is (title,
  items table, totals, an invoice's Amount, Description, Quantity and Unit price) cannot be hidden; validation refuses it.
- **Choices**: layout style `classic | modern | compact`; per part: shown, heading (at most 60 characters, plain), position;
  per column: shown, heading; up to five text blocks (title 60, body 1000, `{company}` and `{date}`, position
  `after_details | before_signatures | end`). Unknown keys are refused; duplicate positions are normalised to 0..n-1
  (parts that cannot move keep their place, ties keep the declared order).
- **Drawing**: `blocks.run` draws a list of keyed `Part`s through the design's choices; Sales and Payroll use it too, so every
  kind gets styles, hiding, renaming, reordering and text blocks the same way. Layout styles only change numbers on the
  `Flow` (spacing, rule width, cell padding, table header tint, a font-size floor of 8 pt for compact) and the title block
  (modern: an accent band, text colour chosen for contrast). Consumers still import only `printing.interface`.
- **Audit**: a save records per kind the layout, hidden and renamed parts and columns, and for text blocks only the title,
  position and length, never the wording (it can hold account numbers).
- **Preview**: the GET preview takes the document's draft as one JSON query parameter `doc` (the address limit is 7,000
  characters; the page says so when a text is longer). `POST` takes `settings.documents`.
- **PDF in a frame**: the PDF responses of the design (preview and printable documents) now allow `object-src 'self'` and
  `img-src 'self' data:` next to `frame-ancestors 'self'`, with no sandbox. `default-src 'none'` alone forbids the object
  Chrome's built-in viewer runs in, so the frame showed "This content is blocked".
