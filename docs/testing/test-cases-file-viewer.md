# Test cases: opening files inside the app and the Documents "Open only" level

PO decision 2026-12-20 (decision-register Part H, row 19:04, items 1 and 3). Accounts are the ZOJE ones in `test-accounts.md`
(all `@zoje.test`). No passwords are written here.

## What changed

- A **PDF or an image** opens inside OrgFlow wherever a file appears: Documents, HR documents and file fields, message and announcement
  attachments, expense receipts, leave, requisition, task, form and sales attachments. Word, Excel, plain text and any other type are
  **downloaded**, never shown.
- Video and audio open in the viewer too. The server can show `mp4`, `webm`, `mp3`, `m4a`, `ogg` and `wav`, but the file types an
  upload accepts today are PDF, PNG, JPEG, WebP, DOCX, XLSX and TXT, so they cannot be reached from a screen until the upload list
  grows (a separate decision). GIF and SVG: GIF opens if it is ever stored, **SVG never opens** (it can carry script).
- **Documents has a new access level, "Open only"** (below "View"). Open only: the person sees the folder and the document, opens it in
  the viewer with a **watermark** (their name, email, date and time), and cannot download, edit, version, rename, move or delete it.
  "View" still downloads; "Edit" and "Manage" are unchanged.
- Every open of a Documents file is a `file.view` audit entry (information severity). Files in other sections are not audited when
  opened, only when downloaded as before.
- The watermark is a deterrent, not a lock: a screenshot or a photo of the screen shows the watermark but still captures the content.

## Android: what works and what does not

| File type | Document or attachment the person may download | Open only (no download) |
|---|---|---|
| Image (PNG, JPEG, WebP) | opens in the app (tap to switch between fit and real size; no pinch zoom); "Share a copy" button | opens in the app **with the watermark**; no share button |
| PDF | opens in the app (pages scroll, pinch or double tap to zoom, "Page n of m"); "Share a copy" button | opens in the app **with the watermark** over the pages; no share button |
| Video (mp4, webm) | opens in the app with the native controls; "Share a copy" button | opens in the app with the watermark; no share button |
| Audio (mp3, m4a, ogg, wav) | opens in the app with play/pause, a seek bar and the time; "Share a copy" button | same with the watermark; no share button |
| Word, Excel, PowerPoint, text | downloaded and handed to the system sheet | the row says "You may open this file only in the app. This type cannot be shown on the phone; use the web." |

## Setup

1. Sign in as `hr.head` (Arif Hossain: folders and document administration). Documents > New folder "Open only trial", department
   **HR & Admin**. Open it, "Upload a document": a PDF titled "Price list", then another document titled "Plan" with a `.docx` file,
   and a third titled "Scan" with a PNG image.
2. Manage access of "Open only trial": give **`store`** (a person, Kamrul Islam) the level **Open only**, and `hr.officer` (Lima Khatun)
   the level **View**. Save.

## A. Web, a person with Open only (`store`)

| # | Account | Steps | Expected |
|---|---|---|---|
| A1 | `store` | Documents > Open only trial | The folder is listed; it says "You can open files only". The three documents are listed with an **Open** button for Price list and Scan, and the note "You may open this file only in the app; this type cannot be shown." for Plan. No Download button anywhere; no Upload, Rename, Delete, More actions |
| A2 | `store` | Open "Price list" (the document page) | The page shows Open and no Download, no "Upload a new version", no Delete. The versions table has Open and no Download |
| A3 | `store` | Press **Open** | A large window shows the PDF with a repeating diagonal text over it: "Kamrul Islam · store@zoje.test · (today's date and time)". The window says "Open only. Downloading is not allowed for you." There is no Download button. Escape and the Close button close it and focus returns to the Open button |
| A4 | `store` | Open "Scan" | The image shows fitted to the window with the watermark; a click switches to full size (and back), the watermark stays |
| A5 | `store` | Browser address: `/api/v1/documents/documents/<id>/download` (use the id from the page address) | Refused: "You do not have permission" (403) |
| A6 | `store` | Browser address: `/api/v1/files/<file id>` (the download route; the file id is in the document's JSON) | "File not found" (404) |
| A7 | `store` | Browser address: `/api/v1/documents/documents/<Plan id>/view` | "This type of file cannot be shown in the application." (415) |
| A8 | `store` | Try the folder of another department (HR) by address | "Page not found" (unchanged) |
| A9 | `admin` | Documents; the folder by address | Not found: the Administrator never reads documents. `/api/v1/files/<id>/view` is not found too |

## B. Web, View and Edit levels are unchanged (`hr.officer`)

| # | Account | Steps | Expected |
|---|---|---|---|
| B1 | `hr.officer` | Open "Price list" | Open **and** Download buttons; Download saves `...pdf` as before. No edit buttons (View level) |
| B2 | `hr.officer` | Press Open | The viewer shows the PDF **without** a watermark and with a Download button in its bar |
| B3 | `hr.head` | Open "Plan" | Only Download (a Word file is not shown); the file downloads |
| B4 | `hr.head` | Open the audit log (as `admin`: Administration > Audit log, action `file.view`) | One `file.view` entry per open: who, document, version, level ("view_only", "view", "manage"); none for the Close button or for browser byte-range follow-ups |

## C. Files in other sections (web)

| # | Account | Steps | Expected |
|---|---|---|---|
| C1 | `dhaka.sales` | Leave request with a PDF attachment (a leave type that takes attachments) and save; open the application | The attachment row is a button "Open ...pdf" plus a small Download button; Open shows the PDF in the viewer, without watermark |
| C2 | `finance` | Open an expense claim with an image receipt | The receipt opens in the viewer; Download button present |
| C3 | `hr.head` | Employee profile > Documents of a person with a PDF document | The file opens in the viewer; Download beside it. A `.docx` document shows only its Download link |
| C4 | `dhaka.sales` | Messages: send a PDF or image attachment to `sales.head`; `sales.head` opens it | Opens in the viewer. A Word attachment only downloads |
| C5 | `chairman` | Announcements: an announcement with a PDF attachment | Opens in the viewer |
| C6 | `intl.sales` | A customer's Documents (Sales) with a PDF and a `.xlsx` | The PDF opens in the viewer; the `.xlsx` downloads |
| C7 | any | In each place above, a person who may not see the record | Not found, as before (the viewer never shows a file the record's rules refuse) |

## D. Android

Use the test build on the phone. Sign in as `store`, then `hr.officer`, then `hr.head`.

| # | Account | Steps | Expected |
|---|---|---|---|
| D1 | `store` | Me > Communication > Documents > Open only trial > Scan > Open | The image opens in the app with the watermark text over it; no "Share a copy" button; Close returns to the document |
| D2 | `store` | Open "Price list" (the PDF) | The PDF opens in the app, pages scroll, double tap zooms in and out, pinch zooms, "Page 1 of n" changes while scrolling; the watermark stays over the pages; no "Share a copy"; only `/view` is requested, never `/download` |
| D3 | `store` | Open "Plan" (the `.docx`) and a version row of Price list | Plan: the message that it cannot be shown on the phone, no download, no request for the file. A version row of the PDF opens in the viewer like D2 |
| D4 | `hr.officer` | Open "Scan" | Image opens in the app without a watermark and with "Share a copy" |
| D5 | `hr.officer` | Open "Price list" | The PDF opens in the app without a watermark and with "Share a copy", which opens the system sheet |
| D5a | `store`, `hr.officer` | Upload an `.mp4` and an `.mp3` into Open only trial (as `hr.head`), then open each | Video plays with the native controls (play, seek, full screen); audio plays and pauses, tapping the bar moves the position, the time reads `m:ss / m:ss`. `store` sees the watermark over both and no share button; `hr.officer` sees none and has the share button. Leaving the screen stops the sound |
| D6 | `dhaka.sales` | A leave application with an image attachment (approval screen or application detail) | The image opens in the app; a PDF attachment opens in the app too |
| D7 | `store` | Close the viewer, then Me > Sign out | The cached copy of the file (image, PDF, video or audio) is gone (the viewer deletes it on close; sign-out deletes the rest) |

## E. Server checks (for the person running the API)

| # | Check | Expected |
|---|---|---|
| E1 | `GET /api/v1/files/<pdf id>/view` as someone who may open it | 200, `Content-Disposition: inline`, `Content-Type: application/pdf`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, `X-Frame-Options: SAMEORIGIN`, a Content-Security-Policy with `frame-ancestors 'self'`, `X-OrgFlow-Viewer: <the viewer's email>` |
| E2 | `GET .../view` with `Range: bytes=0-9` on a media file | 206, `Content-Range: bytes 0-9/<size>`; an impossible range is 416 |
| E3 | `GET .../view` of a `.docx`, `.xlsx`, `.txt` or an SVG | 415 `NOT_PREVIEWABLE` |
| E4 | Anyone refused by the download route | the view route refuses them the same way (404) |
| E5 | The page's Content-Security-Policy | unchanged: `default-src 'self'` already lets the page frame and play its own files; nothing outside `'self'` is allowed |

## F. Folders: the Owner and superiors (PO decision 2026-12-21)

Rules: a holder of the built-in **Owner** level has Manage on every folder, confidential ones included. A person has at least **View** on every folder whose owner (the person who created it) is below them in the reporting line, transitively; subfolders follow the folder above as before. The Administrator gains nothing. View means open and download; no upload, edit or delete.

Reporting line in the ZOJE seed: `ctg.manager` (Mahbub Alam) reports to `country.manager` (Iftekhar Rahman), who reports to `md` (Mingyu Chen), who reports to `chairman` (Jianguo Zhou). `dhaka.sales` (Mitu Das) reports to `sales.head`, so she is not in that line. Setup: Documents module on; as `ctg.manager` (Branch Manager level holds folder create and upload), Documents > New folder "Showroom plans" (own access, nobody added), upload a PDF "Layout" into it, then a second folder "Staff matters" marked confidential with a PDF "Review notes".

| # | Account | Steps | Expected |
|---|---|---|---|
| F1 | `country.manager` | Documents | "Showroom plans" and "Staff matters" are listed; open "Layout": it opens and Download works |
| F2 | `md` | Same | Both folders listed (two levels above); open and download work |
| F3 | `chairman` | Same | Both folders listed (three levels above) |
| F4 | `country.manager`, `md`, `chairman` | In "Showroom plans" look for Upload document, New subfolder, Rename, Access, Delete | None offered; trying the same through a direct request is refused. In the folder list the level reads View |
| F5 | `country.manager` | Search for "Layout" and "Review notes" | Both found; "Review notes" (confidential) downloads through the audited route, and Settings > Audit log (as `shamsul`) shows the `document.download` entry |
| F6 | `dhaka.sales` | Documents; search "Layout" | Neither folder is listed, search finds nothing; a link to the folder says not found |
| F7 | `sales.head` (a peer line, not above Mahbub) | Same | Not listed, not found |
| F8 | `ctg.sales` (below Mahbub) | Same | Not listed, not found: reach goes upward only |
| F9 | The Administrator account (any account that holds the Administrator level and not the Owner level) | Documents | Nothing new is listed; the Administrator sees only what an Administrator saw before |
| F10 | `shamsul` (Owner) | Documents | Every folder in the organization is listed, including "Staff matters" |
| F11 | `shamsul` | Open "Review notes" in the confidential folder; download it | Opens and downloads; an audit entry is written |
| F12 | `shamsul` | Rename "Showroom plans" to "Showroom plans 2027"; change its access; add a subfolder; delete an empty subfolder | All allowed (Manage). The Owner's level reads Manage |
| F13 | `ctg.manager` | Moves up: sign in as `country.manager` and make a folder "Dhaka notes" | `ctg.manager` does NOT see it (people above do not give reach downward) |
| F14 | `shamsul` | Reporting line change: Edit Mahbub's manager to `md`, then sign in as `country.manager` | "Showroom plans" is no longer listed for `country.manager`; `md` still sees it. Change it back afterwards |

## G. Upload types (PO decision 2026-12-21)

Attachments and Documents now also accept GIF, MP4, WebM, MP3, M4A, OGG and WAV (10 MB at most). Payroll import files and payslips keep their narrow lists. Use small sample files.

| # | Account | Steps | Expected |
|---|---|---|---|
| G1 | `hr.officer` | Documents > upload a `.gif`, `.mp4`, `.webm`, `.mp3`, `.m4a`, `.ogg` and `.wav` file | Each upload succeeds; each opens in the viewer (picture or player) and Download works |
| G2 | `dhaka.sales` | Messages: attach an `.mp4` and an `.mp3` to a message | Both are accepted and open in the viewer for the receiver |
| G3 | `dhaka.sales` | Leave application: choose a `.wav` or `.gif` as attachment | Accepted (the file chooser lists them) |
| G4 | `accounts` | Payroll > Imports: choose an `.mp4` | Refused: only CSV or Excel |
| G5 | any | Rename a `.exe` to `.mp4` and upload; upload an `.svg`; upload an `.mp4` renamed to `.pdf` | All refused ("type not allowed" or "file name does not match its content"); nothing is stored |
| G6 | `hr.officer` | Upload a file over 10 MB (a long video) | Refused with the size message, as before |
| G7 | Android, `store` | Attach a video or a sound file from the phone to a message | It uploads. (Opening it inside messages is not changed by this step) |
