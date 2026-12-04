# OT Security Operations — project memory (read this first)

> This file is loaded automatically by Claude Code. It is the authoritative briefing for any new session/account.
> Deep detail (history, decisions, every module, API inventory, open items): **`docs/PROJECT_MEMORY.md`**.
> Engineering conventions & security model: **`docs/ARCHITECTURE.md`**. Security review: **`docs/SECURITY-ASSESSMENT.md`**.
> Source code: **https://github.com/remeshr/OT-SecOps** (public, `main`). `Ref/`, `server/data*/` and `collector/dist/` are git-ignored — never commit them; the repo is public, so never commit secrets.

## 1. What this is
**OT Security Operations (OT SecOps)** (renamed 2026-12-04; previously "OT Security Console", originally "OT Sentinel" — the npm package is still named `ot-sentinel`, the anti-CSRF header value is still `ot-sentinel`; keep those) is an enterprise, multi-tenant **operational-technology (OT/ICS) security management platform**: asset inventory & discovery, network visibility, vulnerabilities, patches, configuration, threat monitoring, incidents, OT access, risk, backup & recovery, compliance & audit, tasks & approvals, reports, integrations, administration, an agentic AI assistant, and a **Windows collector client** that auto-discovers devices on a VLAN and streams them to the console in real time.

UI is built on the **Metronic Tailwind React (Vite) "demo 3" layout** (reference copy in `Ref/metronics/` — read-only, never import from it at runtime) with an own token layer: deep navy / slate / white, blue primary + teal accent, red/amber/green only for status. Full light/dark/system themes. Font: **Nunito** (Google Fonts). Product name and branding are configurable per organisation (Administration › Organisation / Branding).

## 2. Owner preferences (must keep)
- **No pop-ups / modals for create, edit, add or actions.** Create/edit = full pages (`/x/new`, `/x/:id/edit`) using `FormPage` / `RecordFormPage`; actions with ≤3 fields = `InlinePanel`; confirmations = `ConfirmStrip` (never `window.confirm`, `Dialog`, `Sheet`, `AlertDialog`). Allowed overlays: dropdown menus, filter pickers, tooltips, global search (Ctrl K), mobile nav drawer, the docked AI side panel.
- **Highly responsive** on every device (320px phones → iPad → desktop). Use responsive grids, `min-w-0`, horizontal scroll inside cards, sticky action bars with safe-area padding.
- Left sidebar is an **accordion** — only one module expanded at a time.
- Product name shown top-left: **"OT Security Operations"** (no subtitle).
- Elegant, calm, corporate, premium look; consistent shared components; semantic colour tokens only.
- Reports must be highly customisable/interactive (pie charts etc.) with export to **Excel, Word, HTML, PDF**.

## 3. Run it (Windows dev box; Node 24, npm 11)
```bash
npm install
npm run dev:server        # API http://localhost:4000 (migrates + seeds demo on start)
npm run dev:web           # Web http://localhost:5173 (Vite proxies /api -> :4000)
npm test                  # server vitest suite (~142 tests, several minutes)
npm run build             # tsc server + vite build web
npm run build:collector   # Go exe + Inno Setup installer -> collector/dist
```
- DB in dev = **embedded PostgreSQL (PGlite)** in `server/data*/` (no install). Production = real PostgreSQL via `DATABASE_URL`.
- `.claude/launch.json` defines preview servers `api` (uses `DATA_DIR=./data-ui`) and `web`. PGlite is single-process: never run two API processes on the same `DATA_DIR`.
- Reset demo DB: stop API, delete the data dir (e.g. `server/data-ui`) or `npm run db:reset`, restart.
- Typecheck: `npx tsc -p server/tsconfig.json --noEmit` and `cd web && npx tsc -p tsconfig.app.json --noEmit` (both currently clean).

## 4. Accounts (dev/demo)
| Login | Password | Role |
|---|---|---|
| **remesh@whizs.ai** | **whiz@2026** | **Super administrator** — Organisation Administrator in *every* org (created/ensured at boot by `ensureSuperAdmin()`; env `SUPERADMIN_EMAIL`/`SUPERADMIN_PASSWORD` override). Owner-requested; shorter than the 12-char policy → documented accepted risk. |
| ciso@ / analyst@ / analyst2@ / engineer@ (Northfield only) / engineer.ashby@ (Ashby only) / vuln@ / approver@ / safety@ / auditor@ / viewer@ `demo.otsentinel.local` | `Sentinel!Demo2026` | demo roles (see `docs/DEMO.md`) |
Demo orgs: **Meridian Process Industries (Demo)** (sites NFD, ASH, PKS; ~172 assets…) and **Harbor Energy Storage (Demo)** (tenant-isolation proof). All demo data synthetic (`SYN-` vuln ids, `DEMO-` advisories); executions are *simulated* and labelled.

## 5. Repository map
```
server/   Fastify 5 + TS. migrations/*.sql (001…070) · src/app.ts (auto-registers routes/*.ts, loads resources/defs, jobs, services/handlers)
          auth/ (sessions, RBAC permissions.ts, principal) · resources/ (generic engine + defs) · routes/ (27 plugins, ~327 endpoints)
          services/ (approvals, metrics/KPIs, email, reports/, outbound SSRF guard, settings, handlers/ approval resolvers)
          jobs/ (queue + export, report, asset-import, deployments, incident-report, retention, webhook-events)
          exports/ (ReportDoc → pdf/xlsx/docx/html, raster.ts SVG→PNG via resvg-wasm) · ai/ (LLM + deterministic assistant)
          seed/ (bootstrap.ts provisioning + ensureSuperAdmin, catalog.ts, demo.ts + demo/*.ts) · test/ (vitest)
web/      React 19 + Vite + React Router 7 + TanStack Query/Table + Tailwind 4 + Metronic ReUI (components/ui)
          components/app/ shared (Page, ResourceTable, RecordDetail, FormPage/RecordFormPage/InlinePanel/ConfirmStrip, charts, KPI…)
          layouts/app-shell/ (header, sidebar accordion, navbar, AI panel slot) · modules/<area>/routes.tsx (auto-registered)
          providers/ (auth, live-events SSE, ai-panel) · config/navigation.ts (menu = source of truth for routes)
collector/ Go 1.27 Windows service + Inno Setup installer (see §8)
docs/     ARCHITECTURE, DEPLOYMENT, OPERATIONS, DEMO, SECURITY-ASSESSMENT, PROJECT_MEMORY
Ref/      Metronic theme source (reference only)
```

## 6. Critical conventions & gotchas (read before changing code)
1. **Tenant isolation**: every query filters `org_id = auth.orgId`; site scope via `siteClause()` / `assertSiteAccess()`; references validated same-org in `validatePayload`. Never trust client ids.
2. **Permissions** `<module>:<read|write|approve|export|execute|admin>` enforced server-side with `requirePerm()`.
3. **CSRF**: cookie-authenticated mutations must send header `X-Requested-With: ot-sentinel` (the web `api()` client does).
4. **PGlite deadlock rule**: inside `tx(async (db) => …)` use only `db.query` — never the global `q`/`one` or helpers defaulting to them (pass `db` to `audit`, `notify`, `usersWithPermission`, `getResourceRow`, `nextRef`).
5. **Approvals**: `requestApproval(... payload)` binds a payload hash; `assertApproved()` before execution; material edits invalidate (`materialFields` + `approvalSubjectsFor`: resource names map to singular subject types — `change_requests→change_request(+config_restore)`, `risks→risk_acceptance`, `policies→policy`, `audit_findings→audit_closure`, else trailing "s" stripped). Separation of duties enforced.
6. **Generic resources**: add a `ResourceDef` (table for writes, `v_*` view for reads). **Every `v_*` view must expose `created_at` and `updated_at`** (engine selects them). Workflow transitions go in explicit routes, not generic PATCH.
7. **OT safety**: passive by default; active assessments, deployments, config restores, production-affecting response actions need approval; demo orgs simulate & label; never report success before confirmation; unknown ≠ healthy.
8. **Routes**: register static paths (`/x/new`) before `/x/:id`. Header "Create" links use `?create=1`; list pages redirect those to `/new` pages.
9. **Shell escaping**: when editing TS/TSX from bash, prefer the Edit/Write tools; `node -e` with `\b` or template literals has corrupted files before (literal backspace chars).
10. **Charts**: use `<Chart>` (components/app/charts.tsx); don't pass `undefined` option objects to ApexCharts (merge now strips them, but be careful). Routes have an error boundary (`routing/route-error.tsx`).

## 7. Status (as of 2026-10-21)
- All menus/submenus implemented (≈300 web routes); every pop-up converted to pages/inline panels; responsive shell & shared components; Reports with custom builder + XLSX/DOCX/HTML/PDF; collector + installer working end-to-end (tested on owner's LAN: 9 real devices discovered).
- Server: typecheck clean, **142 tests passing** (tenant isolation, OWASP regressions, all module flows). OWASP Top 10 assessment done, 15 issues fixed.
- **Not yet done / verify next**: full manual browser click-through of every page at phone/tablet/desktop after the pop-up conversion (only spot-checked); Collector Client page installer metadata after restart; forcing super-admin password change in production; remaining low-priority security items (CSP at proxy, TOTP replay window, per-instance rate limits, DNS rebinding, SMTP host SSRF) — see `docs/PROJECT_MEMORY.md` §14.

## 8. Collector client (Windows)
`collector/` Go module (`ots-collector.exe`, runs as service "OTSecurityCollector"): passive ARP table / DHCP:67 / mDNS / SSDP listeners, light ARP sweep (≤50 hosts/s) + DNS/NetBIOS names, optional TCP service probe (only when admin marks collector active-capable), optional Npcap packet capture (flows; best on SPAN port), MAC-based identity, IEEE OUI vendor DB embedded (`oui.txt.gz`), offline spool, outbound-only HTTPS. Config `C:\ProgramData\OTSecurityCollector\config.json`. Server side: `routes/collector-ingest.ts` (`GET /api/v1/collectors/config`, `POST /collectors/ingest`, `GET|PUT /collectors/:id/discovery`, `GET /collectors/installer`) + heartbeat in `routes/integrations.ts`. Build tools on the original machine: Go at `C:\Program Files\Go\bin`, Inno Setup at `%LOCALAPPDATA%\Programs\Inno Setup 6\ISCC.exe`. Installer is unsigned (SmartScreen warning) — needs a code-signing cert for production.
