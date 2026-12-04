# OT Security Operations — Full Project Memory

> Hand-over document for any engineer or AI session continuing this project. `CLAUDE.md` (repo root) is the short briefing that loads automatically; this file is the long form.
> Last updated: **2026-12-04**. Project folder: `C:\Website\OT-Security`. Source code: **https://github.com/remeshr/OT-SecOps** (public, branch `main`). Not in git: `Ref/` (licensed Metronic source), `server/data*/` (databases), `collector/dist/` (build outputs).

---

## Contents
1. Product summary
2. Project history (what was asked, in order)
3. Owner preferences and design rules
4. Tech stack and versions
5. Running, building, testing
6. Accounts, tenants and demo data
7. Architecture (server)
8. Architecture (web)
9. Security model
10. Module inventory (web routes)
11. API inventory
12. Reports and exports
13. Collector client (Windows)
14. Security assessment summary and residual risks
15. Known issues, tech debt and open TODOs
16. Troubleshooting and gotchas log
17. How to add things (recipes)

---

## 1. Product summary
**OT Security Operations** is a production-oriented, multi-tenant web platform for managing the security of operational-technology and industrial control systems (PLCs, RTUs, HMIs, SCADA, historians, engineering workstations, OT network devices, IIoT/IoT, safety systems, OT servers).

Main capabilities:
- Asset inventory and discovery.
- Network visibility: map, flows, zones/conduits (IEC 62443 style), segmentation.
- Vulnerability management and patch management (with safe deployment workflow).
- Configuration baselines and drift.
- Threat detection: alerts and rules.
- Incident response: workspace and playbooks.
- OT access: accounts, vendors, requests, sessions.
- Risk register.
- Backup and recovery.
- Compliance: frameworks, controls, policies, evidence, audits, findings.
- Tasks, change requests and multi-stage approvals.
- Reports: catalogue, custom builder, schedules.
- Integrations: SIEM, firewalls, ITSM, vendors, backup, webhooks, API keys, collectors.
- Administration.
- Agentic AI assistant.
- A **Windows collector client** for real-time VLAN discovery.

The original working name was **"OT Sentinel"**, then **"OT Security Console"**; on 2026-12-04 the owner renamed it to **"OT Security Operations" (short: OT SecOps)**. Some identifiers still use the old name on purpose, and changing them would break things:
- the npm package name `ot-sentinel`;
- the CSRF header value `ot-sentinel`;
- the demo email domain `demo.otsentinel.local`;
- the API key prefix `ots_`;
- the theme storage key `ots-theme`.

Branding (product name, logo, colours) is configurable per organisation. Migrations `060_product_name` and `080_product_name_secops` set the default `productName = "OT Security Operations"` for orgs still on an old default.

## 2. Project history (requests in order)
1. **Initial build**: a huge specification (all modules, RBAC, tenant isolation, approvals, AI assistant, exports, demo mode, WCAG, light/dark).
   - UI must use the Metronic theme from `Ref/` using **demo 3** layout and "all the Metronic admin elements", in an elegant corporate style.
   - Built in phases, with parallel sub-agents per module group (assets/network, vuln/patch/config, secops, governance, admin/platform).
2. **Run localhost**: done via `.claude/launch.json` preview servers.
3. **Sidebar accordion** (one menu open at a time). Product name changed to "OT Security Operations" (top-left, single line).
4. **Font changed to Nunito** across the whole app (`--font-sans`, loaded in `web/index.html`).
5. **"How do I connect all IoTs"**: explained the discovery options. This led to the next request.
6. **Automatic Windows collector client**: an exe plus a Setup installer that runs as a Windows service on the same VLAN, discovers devices and streams them to the dashboard in real time.
   - Owner chose to install Go and Inno Setup via winget, with *passive + light discovery* as the default and active probing opt-in.
   - Tested on the owner's LAN: 192.168.1.0/24, **9 real devices discovered**. They were ingested into demo org *Meridian*, site *Northfield*, tagged `auto-discovered`.
7. **Big hardening request**:
   - **Remove all pop-ups**: create/edit become pages; small actions become inline panels.
   - **Default super admin** `remesh@whizs.ai` / `whiz@2026`, to be kept.
   - Admin page to **download the collector client** (`/admin/collector-client`).
   - Full **mobile/tablet responsiveness**.
   - **Verify every function**, perform **OWASP Top 10 testing**, and **test all use-case flows** (profile, password, every module).
   - **Custom report builder**: highly customisable and interactive, with pie/donut/bar/line/area/table, exports to Excel/Word/HTML (and PDF), and an elegant report dashboard.
8. **Save project memory in the root folder** for moving to another cloud console. This produced the current file and `CLAUDE.md`.

## 3. Owner preferences and design rules
These are explicit owner requirements. Treat them as acceptance criteria.

- **No modal pop-ups.**
  - Create/edit uses dedicated routes (`/module/new`, `/module/:id/edit`).
  - Actions with 1–3 fields use an `InlinePanel` that expands in the page.
  - Confirmations use an inline `ConfirmStrip`.
  - Still allowed overlays:
    - dropdown/context menus;
    - select and combobox pickers;
    - tooltips;
    - global search (Ctrl/⌘ K);
    - the **mobile navigation drawer** (`Sheet` in `app-shell.tsx`);
    - the docked, resizable **AI side panel**;
    - the toast notifications (sonner).
- **Responsive everywhere**: iPhone (≥320px), Android, iPad portrait/landscape, desktop.
  - Tables scroll horizontally inside their card.
  - Filter bars wrap.
  - Action bars are sticky with `env(safe-area-inset-*)` padding.
  - KPI grids collapse to 1–2 columns.
  - Detail pages use container queries.
- **Look and feel**:
  - calm, premium, corporate;
  - deep navy/slate/white with blue primary and teal accent;
  - red/amber/green used **only** for status;
  - Nunito font (JetBrains Mono for code/IPs);
  - Metronic demo3 shell (top header, icon-rail sidebar with text, navbar).
- **Sidebar**: accordion, only one group expanded (`openKey` state in `layouts/app-shell/sidebar.tsx`).
- **Top-left brand**: "OT Security Operations" only (component `components/app/brand.tsx`).
- **Super admin credentials must remain** `remesh@whizs.ai` / `whiz@2026` (see §6).
- **Reports**: interactive charts and customisation, with Excel/Word/HTML/PDF export.

## 4. Tech stack and versions
| Layer | Choice |
|---|---|
| Runtime | Node **24.19** (Windows 11 dev box), npm 11, npm **workspaces** `server`, `web` |
| API | **Fastify 5**, TypeScript, `tsx` in dev, `tsc` build |
| DB | **PostgreSQL**. Dev uses embedded **PGlite** (`@electric-sql/pglite`, data in `server/data*/`); prod uses `pg` with `DATABASE_URL` |
| Auth | bcrypt passwords, opaque session cookie (DB sessions), custom RFC 6238 TOTP, API keys (`ots_…`, hashed), collector tokens (`otc_…`, hashed) |
| Jobs | DB-backed queue (`jobs` table, `FOR UPDATE SKIP LOCKED`), periodic scheduler |
| Live | Server-Sent Events `GET /api/v1/events` |
| Exports | `pdfmake` (PDF), `exceljs` (XLSX), `docx` (Word), own HTML renderer; charts rasterised from SVG with `@resvg/resvg-wasm` |
| AI | Anthropic Messages API (`server/src/ai/llm.ts`, default model `claude-opus-5-5`; key from env `ANTHROPIC_API_KEY` or the encrypted org secret). A deterministic fallback engine answers without a key |
| Web | **React 19**, **Vite 7**, React Router 7, TanStack Query 5 and Table 8, **Tailwind CSS 4**, Metronic ReUI components (`web/src/components/ui`, shadcn-style on Radix), ApexCharts, lucide icons, next-themes, sonner |
| Collector | **Go 1.27** static exe (CGO off), `gopacket/pcap` (loads Npcap dynamically), `golang.org/x/sys/windows/svc`; installer built with **Inno Setup 6** |
| Tests | **vitest** (server), in-memory PGlite per test file |

Root `.npmrc` sets `legacy-peer-deps=true` (react-helmet-async peer conflict). The esbuild install script was approved with `npm approve-scripts esbuild`.

## 5. Running, building, testing
```bash
npm install                 # from repo root
npm run dev:server          # API on :4000  (tsx watch; migrates + bootstraps + seeds demo when DEMO_MODE != false)
npm run dev:web             # Vite on :5173 (proxy /api -> http://localhost:4000)
npm run dev                 # both
npm test                    # server tests (vitest; ~142 tests; takes several minutes because each file boots PGlite)
npm run build               # server tsc + web vite build
npm run db:migrate | db:seed | db:reset
npm run build:collector     # powershell collector/build.ps1 -> collector/dist/{ots-collector.exe, OTSecurityCollector-Setup-1.0.0.exe}
```

Preview servers (Claude desktop) are defined in `.claude/launch.json`:
- `api`: `npx tsx src/index.ts`, cwd `server`, env `PORT=4000`, `DATA_DIR=./data-ui`.
- `web`: `npx vite --port 5173 --strictPort`, cwd `web`.

Important notes:
- PGlite is **single-process**. Never start two APIs on the same `DATA_DIR`; the second one corrupts or locks it. To reset demo data, stop the API, delete the data dir, then restart.
- Typecheck commands (both clean at hand-over):
  - `npx tsc -p server/tsconfig.json --noEmit`
  - `npx tsc -p web/tsconfig.app.json --noEmit`
- Environment variables are documented in `docs/DEPLOYMENT.md`:

  | Variable | Default / purpose |
  |---|---|
  | `PORT` | API port |
  | `HOST` | Bind address |
  | `DATA_DIR` | PGlite data folder |
  | `DATABASE_URL` | Real Postgres connection |
  | `SECRETS_MASTER_KEY` | 32-byte key for AES-256-GCM secrets. **Required in production** (dev derives one) |
  | `COOKIE_SECURE` | Mark session cookies secure |
  | `APP_ORIGIN` | Public web origin |
  | `TRUST_PROXY` | Set behind a reverse proxy so the rate limiter sees real IPs |
  | `DEMO_MODE` | Default true in dev; seeds the demo orgs |
  | `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD` | Override the super admin login |
  | `ANTHROPIC_API_KEY` | Enables the LLM; without it the AI uses the deterministic engine |
  | `SMTP_*` | Optional; SMTP is usually set in Admin › SMTP |

- Production deployment (Docker/reverse proxy/Postgres): see `docs/DEPLOYMENT.md` and `docs/OPERATIONS.md`.

## 6. Accounts, tenants and demo data
- **Super administrator: `remesh@whizs.ai` / `whiz@2026`.**
  - Defined in `server/src/seed/demo.ts` as `SUPER_ADMIN`.
  - Enforced by `ensureSuperAdmin()` in `server/src/seed/bootstrap.ts`, which runs on every boot via `ensureBootstrap()`:
    - It skips if no organisations exist yet; first-run setup goes through `/setup`.
    - It upgrades the legacy `admin@demo.otsentinel.local` account in place.
    - It otherwise creates the account from `SUPERADMIN_EMAIL`/`SUPERADMIN_PASSWORD`, falling back to `SUPER_ADMIN`.
    - It grants `org_admin` membership in **every** organisation.
    - It **never overwrites an existing password**, so a password changed in the UI survives restarts.
  - The 9-character password is below the 12-character policy. This is an owner-accepted risk, documented in `SECURITY-ASSESSMENT.md`. Change it in production.
- **Demo users** (password `Sentinel!Demo2026`, domain `@demo.otsentinel.local`):

  | User | Role |
  |---|---|
  | `ciso@` | CISO |
  | `analyst@`, `analyst2@` | SOC analyst |
  | `engineer@` | Plant engineer, Northfield only (site-scope demo) |
  | `engineer.ashby@` | Plant engineer, Ashby only |
  | `vuln@` | Vulnerability manager |
  | `approver@` | Change approver |
  | `safety@` | Safety reviewer |
  | `auditor@` | Read-only auditor |
  | `viewer@` | Viewer |

  Full table in `docs/DEMO.md`.
- **Organisations**:
  - **Meridian Process Industries (Demo)**:
    - sites Northfield (NFD), Ashby (ASH), Port Kestrel (PKS), with zones/areas;
    - ~172 assets;
    - plus vulnerabilities, patches, deployments, risks, incidents, alerts, compliance, backups, access, integrations, reports, tasks and approvals.
  - **Harbor Energy Storage (Demo)**: a second tenant used to prove isolation.
- **Synthetic data rules**: vulnerability ids are `SYN-…` and advisories `DEMO-…`; never real CVE claims. Demo executions (deployments, response actions, restores) are **simulated** and clearly labelled.
- Seed code lives in `server/src/seed/demo/00_*.ts … 99_*.ts`. It uses the deterministic `rng` and is idempotent per org.

## 7. Architecture (server) — `server/src`
- **`app.ts`** builds Fastify and auto-registers:
  - every `routes/*.ts` plugin under `/api/v1`;
  - every `resources/defs/*.ts`;
  - every `jobs/*.ts`;
  - every `services/handlers/*.ts` (approval resolvers).

  It also maps errors (`lib/errors.ts`, giving `{error:{code,message,fields}}`), configures cookies, rate limits, `trustProxy` and security headers.
- **`index.ts`** runs migrations, then `ensureBootstrap()`, then the job worker, the periodic scheduler and `listen`.
- **`db/index.ts`** provides `q`, `one` and `tx(async db => …)`, with PGlite and pg adapters. **Inside `tx` always use the passed `db`.** The global `q` deadlocks on PGlite.
- **`db/migrate.ts`** applies `migrations/*.sql` in name order, tracked in `schema_migrations`.
- **Migrations**:

  | File | Contents |
  |---|---|
  | `001_core` | Orgs/users/roles/memberships/sessions/sites/zones/assets/observations/relationships/collectors/tasks/approvals (append-only events)/audit_events (append-only trigger)/notifications/jobs/files/integrations/api_keys/webhooks/AI tables |
  | `002_modules` | All module tables |
  | `003_views` | `v_*` read views |
  | `004_metrics` | `metric_snapshots` for trends |
  | `005_secops`, `005_vuln_patch_config`, `020_assets_network`, `040_admin_platform`, `041_admin_views` | Module-group additions |
  | `050_view_timestamps` | Ensures views expose `created_at`/`updated_at` |
  | `060_product_name` | Default branding name |
  | `070_collector_ingest` | Collector fields (`discovery_config`, `last_ingest_at`, `ingest_stats`, `host_info`), GIN index on `assets.mac_addresses`, flows tuple index |
  | `080_product_name_secops` | Renames default branding to "OT Security Operations" |

- **`auth/`**:
  - `context.ts`: `resolveAuth` (session cookie / API key / collector token), `requirePerm`, `siteClause`, `assertSiteAccess`.
  - `permissions.ts`: the permission catalogue and system roles.
  - `principal.ts`: `loadPrincipal`, `orgBranding`.
- **`resources/engine.ts`**: the generic CRUD engine behind `/r/:resource`.
  - Server-side filter/sort/paginate; `buildWhere` supports eq/in/range/contains/search.
  - Facets (with a `labelField` guard), options, count, export (`iterateResource`).
  - `validatePayload`: type/enum/required checks, plus same-org reference checks.
  - Create/update/delete/bulk, with audit and approval invalidation (`materialFields` + `approvalSubjectsFor`).
  - Defs are in `resources/defs/{assets,exposure,operations,governance}.ts` and cover 65 resources (list in §11).
- **`routes/`** (27 plugins, ~327 endpoints) holds workflow and domain endpoints (§11).
- **`services/`**:

  | File | Purpose |
  |---|---|
  | `approvals.ts` | `DEFAULT_WORKFLOWS` per subject type; `requestApproval` (payload-hash bound); `decideApproval` (SoD: requester can't approve, no duplicate approver across stages); `assertApproved`; `invalidateApprovalsFor`; `onApprovalResolved` → resolver handlers |
  | `metrics.ts` | `computeKpis`, `computePosture`, `snapshotOrg` (periodic) |
  | `outbound.ts` | SSRF guard for webhooks/integrations: blocks private/loopback/link-local/metadata unless allow-listed |
  | `email.ts`, `schedule.ts`, `periodic.ts`, `settings.ts`, `webhooks.ts`, `secops.ts`, `system-principal.ts` | Supporting services |
  | `reports/` | Builder per report type plus `custom.ts` (custom report data sources, grouping, aggregation) |

- **`jobs/`** registers these job types: `export`, `report`, `scheduled_report`, `asset_import`, `deployment.simulate`, `incident_report`, `retention`, plus the webhook-events dispatcher.
- **`exports/`**: `doc.ts` defines the `ReportDoc` model (sections: KPIs, tables, charts, text). It renders to `pdf.ts`, `xlsx.ts`, `docx.ts` and `html.ts`; `raster.ts` converts SVG charts to PNG.
- **`ai/`**:
  - `engine.ts`: conversation loop with tool use.
  - `tools.ts`: read tools that respect RBAC/site scope.
  - `actions.ts`: proposed actions that need human approval/execute.
  - `deterministic.ts`: offline intent engine. `aboutRecord` precedence means "this asset" answers about the open record.
  - `sanitize.ts`: prompt-injection hygiene and secret masking.
  - Also `summary.ts`, `records.ts`, `settings.ts`, `llm.ts`.
- **`lib/`**:
  - `crypto.ts`: AES-256-GCM secrets, token hashing, TOTP.
  - `util.ts`: `nextRef`, `maskObject`, `maskConfigText`, `contentDisposition`.
  - `audit.ts`: `audit`, `notify`, `usersWithPermission(org, perm, site, db)`.
  - Also `events.ts` (SSE bus), `storage.ts` (files on disk under DATA_DIR), `errors.ts`.

## 8. Architecture (web) — `web/src`
- **`main.tsx` / `App.tsx`**: providers (QueryClient, theme, auth, settings, live events, AI panel), router.
- **`routing/router.tsx`**:
  - Collects `modules/*/routes.tsx` via `import.meta.glob`.
  - Auth guard and permission guard are in `guards.tsx`.
  - App routes are wrapped in the `errorElement` `RouteError` boundary.
- **`config/navigation.ts`**: groups, modules and children used for the sidebar, navbar, breadcrumbs and global search. It is effectively the menu source of truth. The Admin group includes the **Collector Client** entry.
- **`layouts/app-shell/`**:
  - `app-shell.tsx`: shell, mobile `Sheet` nav, AI panel slot.
  - `header.tsx`: org switcher, site scope, search, notifications, theme, user menu.
  - `sidebar.tsx`: accordion.
  - `navbar.tsx`: horizontal sub-nav with `HScroll`.
  - `global-search.tsx`.
- **`lib/api.ts`**: `api/get/post/patch/del`, CSRF header, `X-Site-Scope`, `ApiError.fieldErrors`. `lib/list-state.ts` keeps list state in the URL (`?q=&sort=&page=&f=<json filters>`). `lib/format.ts` holds formatters.
- **`hooks/use-resource.ts`**: `useList`, `useRecord`, `useMeta`, `useOptions`, `useSaveRecord`, `useDeleteRecord`.
- **`components/app/`** (shared building blocks; reuse these):
  - `page.tsx`: `Page`, `PageHeader`, toolbar, breadcrumbs.
  - `resource-table/`:
    - `index.tsx`: TanStack table with server paging and sorting, plus columns chooser, bulk actions (inline prompt), row drawer, export via the inline `ExportPanel`, and `ConfirmStrip`.
    - `filter-bar.tsx`, `saved-views.tsx` (inline), `export-dialog.tsx` (now an inline panel despite the name; formats xlsx/pdf/docx/html), `cells.tsx` (`UserChip`, `StatusBadge`…).
  - `form-page.tsx`:
    - **`FormPage`** and `FormSection`: page layout with a sticky responsive action bar.
    - **`RecordFormPage`**: generic create/edit page for any resource, given `fields`.
    - **`InlinePanel`**: an expandable in-page panel for small forms.
    - **`ConfirmStrip`**: inline confirmation.
  - `record-form.tsx`: `RecordFormFields`/`FieldInput` (field kinds: text, textarea, number, date, datetime, select, user, ref, multiref, bool, tags, custom). It still contains legacy `RecordFormDialog`, which has **no callers** and can be deleted.
  - `record-detail.tsx`: detail layout with tabs, activity, comments, evidence and an `@container` responsive grid.
  - `approval-panel.tsx`: inline approve/reject with comment.
  - `pickers.tsx`: `UserSelect`, `RefSelect`, `EnumSelect`, `SiteSelectInline`.
  - `charts.tsx`: `<Chart>` wrapper over ApexCharts with theme tokens; `deepMerge` skips `undefined`.
  - `kpi-card.tsx`, `status.tsx`, `states.tsx` (empty/loading/error/permission states), `brand.tsx`, `h-scroll.tsx`, `use-media-query.ts`.
- **`components/ai/`**: AI panel (docked, resizable, mobile full-width), message list with auto-scroll, action cards.
- **`css/`**:
  - `styles.css`: Tailwind and Metronic base.
  - `config.reui.css`: ReUI tokens.
  - `ots-theme.css`: our token layer for light/dark, status colours, `--font-sans: Nunito`, motion (respects `prefers-reduced-motion`), responsive utilities.
- **`modules/<area>/`**: pages per module (routes listed in §10).

## 9. Security model
- **Tenancy**:
  - Every row carries `org_id`; every query is filtered by `auth.orgId`.
  - Cross-tenant ids return 404.
  - References in payloads are validated as same-org.
  - Users can belong to several orgs (`POST /auth/switch-org`).
- **Site scope**: memberships can be restricted to sites. `siteClause()` filters lists and `assertSiteAccess()` guards records. The UI sends `X-Site-Scope` for the chosen site filter. Related-record endpoints are site-filtered too (this was a fixed leak).
- **RBAC**: permissions are `<module>:<read|write|approve|export|execute|admin>`.
  - System roles: `org_admin`, `ciso`, `analyst`, `plant_engineer`, `vuln_manager`, `change_approver`, `auditor`, `viewer`.
  - Custom roles are created in Admin › Roles.
  - Enforcement is server-side (`requirePerm`); the UI hides what the user cannot do.
- **Sessions**:
  - HttpOnly SameSite=Lax cookie; DB-stored, rotating on login.
  - Idle and absolute timeouts; revoke one or others.
  - Login history.
  - Lockout after failed attempts; rate-limited login, forgot and MFA endpoints.
  - Optional or enforced MFA (TOTP).
- **CSRF**: cookie-auth mutations require `X-Requested-With: ot-sentinel`, plus the SameSite cookie.
- **Secrets**:
  - Integration credentials, SMTP passwords and webhook secrets are AES-256-GCM encrypted (`secrets` table) and never returned to the client (masked).
  - Audit diffs are masked with `maskObject`.
  - Config text is masked with `maskConfigText`.
- **Audit**: `audit_events` is append-only (DB trigger). Approvals and approval events are append-only as well.
- **Approvals**:
  - Bound to a payload hash.
  - Material edits invalidate the approval.
  - Separation of duties is enforced.
  - Expiry is supported.
  - Execution endpoints call `assertApproved`.
- **Outbound**: the SSRF guard covers webhooks and integration tests.
- **Uploads**: size limits, type allow-list, stored outside the web root, downloads use a sanitised `Content-Disposition`.
- **Collector auth**: a per-collector token (`otc_…`, hashed). Ingest is scoped to the collector's org and site, so a collector can only create or update assets in its own org.

## 10. Module inventory (web routes)
All routes below exist and render (a sweep of 115+ navigation routes showed no render errors). `:id` routes are detail pages; `/new` and `/edit` are full-page forms.

- **Dashboard** `/`: KPIs, posture, trends, widgets with saved layout.
- **Assets**:
  - Core: `/assets`, `/assets/new`, `/assets/:id`, `/assets/:id/edit`, `/assets/:id/identify`, `/assets/:id/approve`, `/assets/:id/lifecycle`.
  - Discovery: `/assets/discovery` (+ `assessments/new`, `collectors/new`).
  - Sites: `/assets/sites` (+ new/edit/detail).
  - Groups: `/assets/groups` (+ new/edit/detail).
  - Categories: `/assets/categories` (+ new/edit/detail).
  - Owners and lifecycle: `/assets/owners` (+ detail), `/assets/lifecycle`.
  - Imports: `/imports`, `/imports/:id` (CSV/XLSX import wizard with mapping, validation and commit).
- **Network**:
  - `/network/map` (topology graph with saved layouts).
  - `/network/flows` (+ new, detail).
  - `/network/zones` (+ new/edit/detail, `conduits/new|:id|:id/edit`).
  - `/network/segmentation` (+ `policies/new|:id/edit`, `:id`).
  - `/network/unknown` (+ `endpoints/:ip/asset`).
- **Vulnerabilities**:
  - Core: `/vulnerabilities`, new, `import`, `:id`, `:id/triage`, `:id/remediation/new`.
  - Assessments (+ new, detail).
  - Policies (+ new/edit).
  - `affected-assets`, `prioritisation`, `remediation` (board).
  - Exceptions (+ new).
- **Patches**:
  - Core: `/patches`, new, `:id`, `:id/edit`.
  - `available`.
  - Advisories (+ new, detail).
  - Testing (+ new/edit).
  - `approvals`.
  - Windows (+ new/edit).
  - Deployments (+ new, detail with plan-check/submit/execute/confirm/pause/resume/cancel/retry).
  - Rollback (+ new/edit).
- **Configuration**:
  - Core: `/configuration`, new, `:id`, `:id/edit`.
  - Baselines (+ new, detail, edit, `exceptions/new`).
  - `changes`, `backups`, `compliance`.
- **Threats**:
  - `/threats` overview.
  - `alerts` (+ detail: acknowledge, investigate, assign, suppress, close, reopen, link, escalate).
  - Rules (+ new/edit/detail, test/tune/submit/disable).
  - `suspicious`, `anomalies`, `intel`.
- **Incidents**:
  - Core: `/incidents`, new, `:id`, `:id/edit`.
  - Workspace (+ `:id`).
  - Playbooks (+ new/edit/detail).
  - `approvals`.
  - Actions: `actions/:id/edit`, `:id/actions/new`.
  - `:id/tasks/new`, `:id/contacts`, `recovery`.
- **Access**:
  - `/access` overview.
  - Accounts (+ new/edit/detail).
  - Roles (+ new/edit).
  - `privileged`.
  - Vendors (+ new/edit).
  - Requests (+ new/edit).
  - `sessions`.
- **Risks**:
  - Core: `/risks`, new, `:id`, `:id/edit`.
  - `criticality`, `impact`.
  - Assessments (+ new/edit).
  - `mitigation`, `acceptance`.
- **Backups**:
  - `/backups` overview.
  - Policies (+ new/edit).
  - Status (+ new/edit/detail).
  - `devices`.
  - Restore tests (+ new).
  - Recovery plans (+ new/edit/detail with readiness).
- **Compliance**:
  - `/compliance` overview.
  - Frameworks (+ new/edit/detail).
  - Controls (new/edit/detail, with evidence requests).
  - Policies (+ new/edit/detail, submit).
  - Evidence (+ edit).
  - Audits (+ new/edit/detail with worksheet and sign-off).
  - Findings (+ new/edit/detail, sign-off).
- **Tasks**:
  - Core: `/tasks`, new, `:id`, `:id/edit`.
  - Changes (change requests: + new/edit/detail, submit, transition).
  - Approvals (my queue: + `:id`).
  - `scheduled`.
- **Reports**:
  - `/reports`: the report dashboard (catalogue, overview KPIs, recent history).
  - Module reports: `assets`, `vulnerabilities`, `patches`, `risks`, `compliance`.
  - `preview/:type`, `builder`.
  - **`custom`, `custom/new`, `custom/:id`**: the custom report builder.
  - Scheduled (+ new/edit).
  - `exports`.
- **Integrations**:
  - `/integrations` (catalogue and status).
  - Collectors: `collectors/register`, `collectors/:id`, `collectors/:id/edit` (discovery config, token rotate, heartbeat, ingest stats).
  - Categories: `siem`, `firewalls`, `vendors`, `backup`, `itsm`.
  - API: `api` (catalogue/keys), `api/webhooks/new|:id/edit`.
  - Single integration: `:id`, `:id/setup` (setup wizard page).
- **Administration**:
  - `/admin` overview.
  - Organisation and sites: `organisation`, `sites` (+ new/edit).
  - Users: `users` (+ `invite`, `:id`).
  - Roles: `roles/new|:id|:id/edit`.
  - Security and messaging: `auth` (password/MFA/session policy), `ai`, `smtp` (+ `templates/:key`), `notifications`.
  - Operations policy: `discovery`, `workflows` (+ `:subjectType`), `risk`, `custom-fields`.
  - Platform: `branding`, `api-keys` (+ new), `retention`, `audit-logs`, `health`, **`collector-client`** (download exe/installer, token instructions), `licensing`.
- **Account**: `/account/profile`, `security` (password, sessions, login history), `security/mfa`, `preferences`, `notifications`, `tasks`; `/help`.
- **Platform**: `/notifications`, `/jobs`, `/exports`, `/saved-views`, `/inbox`.
- **AI**: `/ai` (full-page assistant), plus the docked panel available everywhere.
- **Auth**: `/auth/signin`, `/auth/mfa`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/accept-invite`, `/setup`, `/setup/onboarding`.
- **System**: `/access-denied`, `/session-expired`, `/maintenance`.

## 11. API inventory (`/api/v1`, ~327 endpoints)
**Generic resources** (`routes/resources.ts`):

| Method and path | Purpose |
|---|---|
| `GET /meta/resources` | Resource metadata |
| `GET /r/:resource` | List (`?q,sort,page,pageSize,f`) |
| `GET /r/:resource/count` | Count |
| `GET /r/:resource/facets/:field` | Facet values |
| `GET /r/:resource/options` | Picker options |
| `GET\|PATCH\|DELETE /r/:resource/:id` | Read, update, delete one record |
| `POST /r/:resource` | Create |
| `POST /r/:resource/bulk` | Bulk actions |
| `POST /r/:resource/export` | Export (background job) |
| `GET /r/:resource/:id/activity` | Activity log |
| `GET\|POST /records/:type/:id/comments` | Comments |
| `GET\|POST /records/:type/:id/evidence` | Evidence |

**Resources (65)**:
- Sites and assets: sites, zones, asset_categories, assets, asset_groups, asset_owners, collectors, discovery_jobs.
- Network: conduits, network_flows, segmentation_policies, segmentation_deviations.
- Vulnerabilities and patches: vendor_advisories, vulnerabilities, vulnerability_assets, assessment_policies, assessment_jobs, vuln_exceptions, patches, patch_tests, rollback_plans, maintenance_windows, deployments.
- Risk and backup: risks, risk_assessments, backup_policies, backup_records, restore_tests, recovery_plans.
- Compliance: frameworks, controls, policies, evidence, audits, audit_findings.
- Work and reporting: tasks, change_requests, approvals, report_templates, report_schedules, jobs, files, import_runs.
- Platform and admin: integrations, audit_events, users, roles, api_keys, email_log.
- Configuration: baselines, config_items, config_changes, baseline_exceptions.
- Threats and incidents: detection_rules, alerts, threat_feeds, indicators, incidents, playbooks, response_actions.
- OT access: ot_accounts, ot_roles, vendor_identities, access_requests, access_sessions.

**Domain plugins** (endpoint counts):

| Plugin | Count | Notable endpoints |
|---|---|---|
| `auth` | 22 | login, mfa verify/setup/enable/disable, logout, me, switch-org, forgot/reset, invitation accept, password change, sessions, login history, `PATCH /me/profile`, `PATCH /me/preferences`, `/setup/status`, `/setup/initialize` |
| `admin` | 41 | permissions, overview, settings/:key, secrets, organisation and logo, users (invite, status, unlock, access, review, revoke sessions, emergency access), invitations, roles, workflows, SMTP test, custom fields, retention… |
| `platform` | 20 | file/evidence download, jobs, notifications, badges, saved views, search, **SSE `/events`**, approvals decide/withdraw/delegates, directory users |
| `platform-admin` | 2 | health, diagnostics |
| `integrations` | 24 | catalogue, summary, api-catalog, webhooks CRUD/rotate/test, integration patch/credentials/rotate/test/retry/enable/disable, collectors register/detail/token/heartbeat |
| `collector-ingest` | 5 | `GET /collectors/config`, `POST /collectors/ingest`, `GET\|PUT /collectors/:id/discovery`, `GET /collectors/installer` |
| `discovery` | 3 | overview, collectors, token |
| `assets` | 13 | impact, relationships, retire, triage, duplicates/merge, lifecycle summary, owner reassign, group members, group preview |
| `imports` | 8 | fields, template, upload, remap, commit, cancel, errors.csv |
| `network` | 11 | graph, protocols, summary, layouts, flow escalate, unknown endpoints and link, deviation task, enforcement |
| `vulns` | 24 | summary, prioritisation model/run, triage, retest, mitigate, tasks, import, remediation board move/approve-closure, exceptions submit/review |
| `patches` | 15 | summary, test sign-off, eligible targets, deployments lifecycle, maintenance calendar, advisory review |
| `config` | 9 | summary, versions, diff, restore requests/complete, change review, compliance, backups |
| `threats` | 19 | alert summary/context/ack/investigate/assign/evidence/link/suppress/close/reopen/bulk/escalate, rule test/tune/submit/disable, intel overview, feed review |
| `incidents` | 17 | summary, transition, timeline, links, playbook apply, tasks, milestones, contacts, report, workspace, recovery, response-action submit/record/verify/cancel |
| `access` | 10 | overview, dormant, disable, confirm revoked, recertification, request submit/revoke/cancel, vendor revoke |
| `risks` | 9 | model, summary, assets, safety review, request acceptance, criticality, impact, mitigation |
| `backups` | 4 | coverage, restore result, calendar, readiness |
| `compliance` | 9 | summary, evidence request/upload/delete, policy submit, audit worksheet/sign-off, finding sign-off |
| `tasks` | 6 | change request submit/transition, approvals queue (workflow, mine), scheduled, link targets |
| `reports` | 12 | catalog, overview, preview, generate, **custom** sources/preview/generate/templates CRUD, schedule run, history |
| `dashboard` | 4 | data, layout get/put/delete |
| `ai` | 15 | status, suggestions, conversations CRUD/cancel/messages, feedback, actions approve/reject/execute/cancel, summary |
| `api-keys` | 4 | list, create, revoke, usage |
| `me` | 4 | work, notification policy, support, about |
| `sites` | 1 | summary |

## 12. Reports and exports
- **Report dashboard** (`/reports`): an elegant overview with KPI tiles, catalogue cards per module, recent generated reports, and quick links to the custom builder and schedules.
- **Standard reports**: asset inventory, vulnerabilities, patches, risk, compliance, incident report, and more. `POST /reports/preview` renders in-page; `POST /reports/generate` queues a background job that produces a file in `/exports`.
- **Custom report builder** (`/reports/custom/new`; web `modules/reports/custom-builder-page.tsx`, `custom-chart.tsx`, `custom-filters.tsx`, `custom-list-page.tsx`, dashboard `report-centre.tsx`; server `services/reports/custom.ts`):
  - Pick a data source (assets, vulnerabilities, patches, risks, incidents, alerts, tasks, compliance controls…).
  - Choose columns, filters and group-by with aggregation (count/sum/avg).
  - Add blocks: KPI, **pie/donut/bar/line/area chart**, table, text.
  - Live interactive preview with clickable legend and tooltips.
  - Save as a template (`/reports/custom/:id`), schedule it, and export it.
  - Gotcha that was fixed: do not pass `markers: undefined` to ApexCharts. `custom-chart.tsx` uses conditional spreads.
- **Export formats** for both reports and table exports:
  - **XLSX**: formatted sheets, header styling, autofilter, frozen header.
  - **DOCX** (Word): headings, tables, embedded chart PNGs.
  - **HTML**: standalone, inline CSS, inline SVG charts, print-friendly.
  - **PDF**: pdfmake, with charts rasterised.

  Every export is a background job, is audited, honours RBAC/site scope and masks sensitive fields.
- **Scheduled reports**: `report_schedules` plus the `scheduled_report` job. Delivery is by email (SMTP) and/or kept in exports.

## 13. Collector client (Windows) — `collector/`
**Files**:

| File | Purpose |
|---|---|
| `main.go` | CLI: `run`, `configure`, `test`, `status`, `service install\|uninstall\|start\|stop`, `version` |
| `config.go` | `C:\ProgramData\OTSecurityCollector\config.json` (console URL, token, interfaces, options); token stored with restricted ACL |
| `client.go` | HTTPS to the console with the `Authorization: Bearer otc_…` header; pulls config from `GET /collectors/config`, posts batches to `POST /collectors/ingest` and heartbeats |
| `inventory.go` | Device table keyed by MAC; merge of observations |
| `netscan.go` | Interface/subnet detection, Windows ARP table, light ARP sweep (rate-limited ≤50 hosts/s, capped subnet size), reverse DNS/NetBIOS names |
| `listeners.go` | Passive DHCP (udp/67), mDNS (5353), SSDP (1900) listeners |
| `probe.go` | Optional TCP service probe (common OT ports: 102 S7, 502 Modbus, 20000 DNP3, 44818 EtherNet/IP, 47808 BACnet, 4840 OPC UA, 80/443/22/23…). Runs **only** when the console marks the collector active-capable |
| `capture.go` | Optional Npcap packet capture for conversations/flows (best on a SPAN/mirror port). Loaded dynamically; the collector runs without Npcap |
| `oui.go` + `oui.txt.gz` | Embedded IEEE OUI vendor database (generated by `gen-oui.mjs`, with fallback to npm `oui-data`) |
| `agent.go` | Scheduling loop, offline spool (retries when the console is unreachable) |
| `service_windows.go` | Windows service "OTSecurityCollector" (auto-start, recovery) |
| `logger.go` | Rotating log in ProgramData |
| `installer.iss` | Inno Setup script: wizard pages for Console URL and Token, installs to Program Files, registers and starts the service, optional Npcap note |
| `build.ps1` | Builds the exe (`GOOS=windows CGO_ENABLED=0`, ldflags version) and the installer |
| `README.txt` | Operator guide |

- **Output** in `collector/dist/` (git-ignored): `ots-collector.exe` (~9 MB) and `OTSecurityCollector-Setup-1.0.0.exe` (~5 MB). The console serves these from Admin › Collector Client (`GET /collectors/installer` reports metadata and availability).
- **Silent install**: `OTSecurityCollector-Setup-1.0.0.exe /VERYSILENT /URL=https://console.example.com /TOKEN=otc_xxx`.
- **Console flow**:
  1. Integrations › Collectors › Register (pick site), which shows a one-time token.
  2. Install the collector on a Windows host in the target VLAN.
  3. Devices appear live via SSE, as `auto-discovered` assets with MAC/IP/vendor/hostname/services. They are de-duplicated by MAC (GIN index) and IP.
  4. Admins edit the discovery config per collector (`PUT /collectors/:id/discovery`): passive only, light sweep, active probe, capture, subnets, intervals.
- **OT safety**: passive by default. The light sweep is ARP only. Active probing is opt-in, rate-limited and connect-only (no writes, no protocol commands). The collector makes outbound connections only.
- **Build machine paths**: Go `C:\Program Files\Go\bin\go.exe`; Inno `%LOCALAPPDATA%\Programs\Inno Setup 6\ISCC.exe`. On a new machine install them with `winget install GoLang.Go JRSoftware.InnoSetup`.
- **Not done**: Authenticode code signing (the installer triggers a SmartScreen warning); Linux/macOS builds; auto-update channel.

## 14. Security assessment summary and residual risks
Full report: `docs/SECURITY-ASSESSMENT.md`.

- **OWASP Top 10 (2021) review**: done. **15 issues fixed**, with regression tests in `server/test/owasp.test.ts`:
  - **A01**:
    - cross-site related-record leak;
    - remediation tasks closable via generic PATCH;
    - site-scope gaps on several endpoints;
    - IDOR checks on files/evidence.
  - **A02**: secret masking in audit and config text; secure cookies behind a proxy (`TRUST_PROXY`, `COOKIE_SECURE`).
  - **A03**: parameterised SQL everywhere; sort/filter field allow-lists; `Content-Disposition` header injection fixed; CSV formula injection neutralised in exports.
  - **A04**: approval payload binding and material-edit invalidation fixed (subject name mapping).
  - **A05**: security headers; error responses without stack traces in production.
  - **A07**: login/MFA/forgot rate limits and lockout; session rotation; generic login errors.
  - **A08**: append-only audit/approval triggers.
  - **A09**: audit coverage of security events.
  - **A10**: SSRF guard on webhooks/integrations.
- **Residual risks and next items**:
  1. The default super admin password `whiz@2026` is shorter than policy and well known. **Change it in production** (env override or UI); consider forcing a change on first login.
  2. A strict CSP should be set at the reverse proxy; the app sets baseline headers only.
  3. TOTP accepts ±1 step and there is no replay cache for a used code.
  4. Rate limits are per process (in-memory). Multi-instance deployments need a shared store.
  5. The SSRF guard resolves DNS at check time, so DNS rebinding remains a theoretical risk. The SMTP host is not covered by the SSRF guard.
  6. A06: `uuid` is a transitive dependency of exceljs (advisory documented and not exploitable as used).
  7. The collector installer is unsigned.
  8. `SECRETS_MASTER_KEY` must be set in production. Losing it makes stored secrets unrecoverable.

## 15. Known issues, tech debt and open TODOs
- [ ] **Full manual browser click-through** of every page at phone (375), tablet (768/1024) and desktop after the pop-up-to-page conversion. Only spot checks and an automated route render sweep were done.
- [ ] Verify that **Admin › Collector Client** shows installer metadata and download buttons after an API restart (requires `collector/dist` to exist, so run `npm run build:collector` on a new machine).
- [ ] Delete dead `RecordFormDialog` from `web/src/components/app/record-form.tsx` and the unused `ui/dialog` import.
- [ ] Rename `resource-table/export-dialog.tsx` to `export-panel.tsx` (it is no longer a dialog).
- [ ] Force password change for the default super admin in production mode (optional, owner decision).
- [ ] Web unit/e2e tests: none yet. Server has 142 vitest tests. Consider Playwright for the main flows.
- [x] Git repository created and pushed to https://github.com/remeshr/OT-SecOps (public) on 2026-12-04.
- [ ] Code-sign the collector; consider auto-update and a Linux collector.
- [ ] The 9 real devices from the owner's LAN live in the *demo* org (Meridian/Northfield). Deleting `server/data-ui` resets them.
- [ ] Production hardening items from §14.

## 16. Troubleshooting and gotchas log
| Symptom | Cause / fix |
|---|---|
| API hangs on a request inside a transaction | Global `q`/`one` used inside `tx()` (PGlite deadlock). Pass `db` everywhere inside the tx |
| Edits not invalidating approvals | Resource name ≠ approval subject type. Use `approvalSubjectsFor` in `engine.ts` |
| `column "created_at" does not exist` on a list | `v_*` view missing timestamps. Add them in a migration (see 050) |
| Reports page crash "Cannot read properties of undefined (reading 'size')" | ApexCharts received `markers: undefined`. Use conditional spread; `charts.tsx` deepMerge skips undefined |
| Wide tables push the page sideways on mobile | Missing `min-w-0` on flex parents. Root, #root and the shell column all have it now; keep it on new layouts |
| Card toolbar items stacked vertically | Card `horizontal()` helper. Ensure `flex-wrap` adds `flex-row` |
| Files corrupted after editing via `node -e` | Bash escaping (`\b` became a literal backspace, template literals expanded). Use the Edit/Write tools |
| `npm install` ERESOLVE | Keep `.npmrc` `legacy-peer-deps=true` |
| esbuild postinstall blocked | `npm approve-scripts esbuild` |
| Tests fail with 429 on login | The login rate limiter. Test helpers cache sessions per user; reuse `login(email)` from `test/helpers.ts` (also `setup`, `createOrg`, `createUser`, `createAsset`) |
| Second API process errors or locks the DB | PGlite is single-process. Stop the other process or use a different `DATA_DIR` |
| Collector can't capture flows | Npcap not installed, or not on a SPAN port. Discovery still works via ARP/DHCP/mDNS/SSDP |

## 17. How to add things (recipes)
- **New CRUD entity**:
  1. Add a migration with the table, plus a `v_<name>` view exposing `created_at`/`updated_at`.
  2. Add a `ResourceDef` in `server/src/resources/defs/*.ts` (fields, permissions module, site field, search fields, `materialFields`, `beforeWrite` guards).
  3. Write the web pages: a list page with `<ResourceTable resource="name" …>`, a create/edit page with `<RecordFormPage resource="name" fields={…}>` at `/x/new` and `/x/:id/edit`, and a detail page with `RecordDetail`.
  4. Add the routes in `modules/<area>/routes.tsx` (static before `:id`) and add a menu entry in `config/navigation.ts`.
  5. Add a test in `server/test/flows-*.test.ts`.
- **Workflow action**: add an explicit route in `server/src/routes/<area>.ts` with `requirePerm`, `assertSiteAccess`, a state-machine check, `tx` + audit and an approval if needed. On the web, put a button that opens an `InlinePanel` or `ConfirmStrip`. **Never a modal.**
- **Approval type**: add the entry to `DEFAULT_WORKFLOWS` in `services/approvals.ts` and a resolver in `services/handlers/`. Map the resource in `approvalSubjectsFor` if the names differ.
- **New report**: add a builder in `services/reports/`, register it in the catalogue, and render it with `ReportDoc` so all four formats come for free.
- **New permission**: add it to `auth/permissions.ts` and update the system role grants. The UI reads permissions from `/auth/me`.
