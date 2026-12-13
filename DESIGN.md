---
name: OrgFlow
platforms: [web, android]
mode: operate
---

# OrgFlow design system

The single source of visual truth for the web app (`web/`) and the Android app (`mobile/`). Product facts live in `PRODUCT.md`. Craft bar: BambooHR and Deel (calm, spacious, people-first, trustworthy). Brand: the PO's logo in `logo/`.

## Direction

**Thesis.** OrgFlow is the organization as people: every screen leads with faces, names and roles, framed by a confident navy and a clear brand blue. The category default it refuses is the grey admin console of tables and IDs.

**World.** A deep navy frame (the web sidebar, the Android top area on brand moments) holding bright, airy content surfaces. Blue does the work (primary actions, selection, focus, links). Orange and green from the logo appear only as small, meaningful signals (new, success, attention), never as decoration. Generous whitespace, soft borders, quiet shadows, rounded but not bubbly shapes.

**Scene.** HR staff at an office desk in daylight, most of the day in the app; employees checking a colleague on a phone between meetings, often outdoors. Light theme is the default on web; Android follows the system setting and ships a designed dark theme.

## Colour

Strategy: **Restrained** content surfaces plus a **Committed** navy frame.

### Brand
| Token | Value | Use |
|---|---|---|
| `navy` | `#0F2A63` | Web sidebar, brand panels, wordmark |
| `navy-900` | `#0A1D47` | Sidebar hover depth, login panel gradient start |
| `blue` | `#0A6CF5` | Primary action, selection, focus ring, links |
| `sky` | `#0193F6` | Second stop of the brand gradient (brand panels only) |
| `orange` | `#FB6E07` | "New" markers, attention dots (small areas only) |
| `green` | `#3DA81A` | Brand green (small areas); success text uses `success` |

### Light theme
| Role | Value |
|---|---|
| `canvas` (app background) | `#F5F7FB` |
| `surface` (cards, tables, panels) | `#FFFFFF` |
| `surface-muted` (table header, inset areas) | `#F0F3F8` |
| `border` | `#E2E7EF` |
| `border-strong` | `#CDD5E1` |
| `text` | `#0F1B33` |
| `text-secondary` | `#4B5873` |
| `text-muted` (≥4.5:1 on white) | `#647089` |
| `primary` / `primary-hover` / `primary-pressed` | `#0A6CF5` / `#0859CC` / `#074AAA` |
| `primary-subtle` (selected rows, chips) | `#EAF2FE` |
| `on-primary` | `#FFFFFF` |
| `success` / `success-subtle` | `#237A10` / `#E9F6E4` |
| `warning` / `warning-subtle` | `#A14B00` / `#FFF1E5` |
| `danger` / `danger-subtle` | `#C0261B` / `#FDECEA` |
| `focus-ring` | `0 0 0 3px rgba(10,108,245,.35)` |

### Dark theme (Android first-class; web follows `prefers-color-scheme`)
| Role | Value |
|---|---|
| `canvas` | `#0A1120` |
| `surface` | `#111B2E` |
| `surface-muted` | `#0E1727` |
| `border` | `#1F2B42` |
| `border-strong` | `#2C3A55` |
| `text` | `#E7ECF5` |
| `text-secondary` | `#AEB8CB` |
| `text-muted` | `#8B97AD` |
| `primary` / hover / pressed | `#4D94FF` / `#6AA6FF` / `#3A82F0` |
| `primary-subtle` | `#13284A` |
| `on-primary` | `#06122A` |
| `success` / subtle | `#5FCB47` / `#13301A` |
| `warning` / subtle | `#FF9A4D` / `#3A2312` |
| `danger` / subtle | `#FF6B5E` / `#3D1716` |

### Avatar tints (initials avatars, chosen by a stable hash of the person's id)
Background / foreground pairs, light theme: blue `#E3EEFE`/`#0A55C4`, sky `#E0F3FE`/`#036C9E`, navy `#E4E9F4`/`#0F2A63`, green `#E6F5E0`/`#2A7414`, orange `#FFEEDF`/`#A24600`, teal `#DDF3F1`/`#0C6B63`. Dark theme: the same hue at 22% opacity on `surface`, foreground lightened to ≥4.5:1.

## Typography

One family: **Figtree** (variable, OFL), bundled (`@fontsource-variable/figtree` on web, `@expo-google-fonts/figtree` on Android). It matches the wordmark's round geometric letterforms and reads well at UI sizes. Tabular figures (`font-variant-numeric: tabular-nums`) for counts, dates and numbers in tables.

| Role | Web | Android (sp) | Weight |
|---|---|---|---|
| Display (login, empty states) | 30px / 1.2 | 28 | 700 |
| Page title | 24px / 1.25 | 24 (Headline small) | 700 |
| Section title | 18px / 1.35 | 18 (Title medium+) | 650 |
| Card title, row name | 15px / 1.4 | 16 (Title small) | 600 |
| Body | 14px / 1.5 | 15 (Body medium) | 400 |
| Secondary, table cells | 13px / 1.45 | 14 | 400–500 |
| Label (buttons, tabs) | 14px | 14 (Label large) | 600 |
| Caption | 12px / 1.4 | 12 | 500 |

Letter spacing 0 except page titles (-0.01em). No uppercase tracked labels, no eyebrows above headings.

## Space, shape, depth
- 4 px grid: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64.
- Radius: controls 8, cards 12, dialogs 14, chips and avatars fully round.
- Shadow (light): `card` `0 1px 2px rgba(15,27,51,.05), 0 1px 3px rgba(15,27,51,.06)`; `raised` (menus, dialogs, toasts) `0 12px 32px rgba(15,27,51,.14), 0 2px 6px rgba(15,27,51,.06)`. Dark theme uses tonal surfaces instead of shadows.
- Borders: 1 px `border`. Cards are never nested; inside a card, group with dividers and spacing.

## Motion
150–200 ms, ease-out (`cubic-bezier(.2,.8,.2,1)`), for hover, focus, menus, dialogs, toasts and expanding rows. Skeletons pulse at 1.4 s. Honour `prefers-reduced-motion` (web) and the system animation setting (Android). No page-load choreography.

## Icons
Lucide (`lucide-react`, `lucide-react-native`), 1.75 px stroke, 18 px in web UI (16 in dense rows, 20 in navigation), 22–24 dp on Android navigation. One icon per meaning across both clients:
Home `LayoutDashboard`, People `Users`, Organization `Building2`, Departments `Network`, Branches `MapPin`, Users (accounts) `UserCog`, Roles `ShieldCheck`, Modules `Blocks`, Audit `ScrollText`, Login history `History`, Account `CircleUser`, Search `Search`, Sign out `LogOut`, Email `Mail`, Phone `Phone`, Manager `UserRoundCheck`, Direct reports `UsersRound`, Calendar `CalendarDays`, Settings `Settings2`, Lock `Lock`.

## Components (both platforms)
- **Avatar**: initials (first + last initial) on the tint pair; sizes 24, 32, 40, 56, 80. Never an empty grey circle.
- **Person cell**: avatar 32–40 + name (600) + secondary line (job title or email). Used everywhere a person appears.
- **Buttons**: primary (filled blue), secondary (white with `border-strong`), ghost (text, for toolbars), danger (red text; filled red only inside a confirmation). Height 36 web / 48 dp Android. Every button has hover, focus-visible, pressed, disabled and busy states.
- **Inputs**: 36 px web / 52 dp Android outlined fields, label above, helper and error text below; search fields carry a leading `Search` icon.
- **Status pill**: Active (success), Inactive (neutral), Locked/attention (warning), with a 6 px dot.
- **Chips**: department and branch as quiet chips (`surface-muted`, `text-secondary`).
- **Tables (web)**: header on `surface-muted`, 13 px secondary text, 52 px rows, row hover `canvas`, whole row clickable when it opens a record, tabular numbers, sticky header, toolbar above (search, filters, count), pager below.
- **Empty state**: icon in a 48 px tinted circle, one-line title, one sentence that teaches, primary action when the user can take one.
- **Skeleton** rows for loading lists; spinners only inside buttons.
- **Toast (web) / Snackbar (Android)** for confirmations ("Employee saved"); errors that block a form stay inline.
- **Dialog**: native `<dialog>` on web, Material dialog on Android, only for confirmations that must interrupt (deactivate, delete, reset password).
- **Section card**: white surface, 12 radius, 20–24 padding, title row with optional action.

## Web layout
- **Sidebar** 248 px, navy, white text at 80% with the active item in white on `rgba(255,255,255,.12)` (full pill, no side stripe), the mark + wordmark (dark variant) at the top, grouped navigation (Workspace: Home, People, Organization; Administration: Users, Roles, Modules, Audit log, Login history), the organization name at the bottom. Below 960 px it becomes an off-canvas drawer opened from the top bar.
- **Top bar** 60 px on `surface` with a bottom border: page context on the left, a person search field ("Search people", jumps to a profile), the account menu (avatar, name, My account, Sign out) on the right.
- **Content**: max 1200 px, 32 px padding (16 px on small screens). Page header: title, one-line description, actions on the right.
- **Sign-in**: split screen. Left: navy-to-blue brand panel with the mark, the wordmark (dark), the tagline and one sentence about the product. Right: the form on `surface`. Below 960 px only the form shows, with the lockup above it.

## Android layout (Material 3, brand-themed)
- **Navigation bar** with four destinations: Home, People, Organization, Me. Active indicator pill in `primary-subtle`, icons from the list above, labels always shown.
- **Top app bar** with the screen title; detail screens have the system back arrow.
- **Edge-to-edge** with safe-area insets; lists pull to refresh.
- **Home**: greeting with the person's first name and the date, "You" card (avatar, title, department), "Reports to" row, "Your team" avatars, organization facts, shortcuts.
- **People**: search field pinned at the top, person rows (avatar 40, name, title · department), skeleton rows while loading, empty state for no matches.
- **Profile (employee)**: header with avatar 80, name, title, chips; quick actions (Email, Call) when values exist; Work details list with icons; Reports to; Direct reports.
- **Organization**: segmented control Departments / Branches / About; department tree with expand and collapse; branch cards with city.
- **Me**: profile header, Account rows, Security (change password, sign out on all devices), Server (address, version), Sign out.
- **Connect and sign-in**: centered lockup on `canvas`, form on a surface sheet.
