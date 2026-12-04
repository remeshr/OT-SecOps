# OT Security Operations — Architecture & Engineering Conventions

OT Security Operations is a multi-tenant OT security management platform.

```
OT-Security/
├─ server/                 Node.js 24 + TypeScript, Fastify 5, PostgreSQL (embedded PGlite in dev, `pg` in production)
│  ├─ migrations/          Ordered SQL migrations (001_core, 002_modules, 003_views, 004_metrics, …)
│  └─ src/
│     ├─ app.ts            Fastify app. Auto-registers every file in routes/, loads resources/defs/, jobs/, services/handlers/
│     ├─ auth/             Session/API-key auth (context.ts), permission catalogue & default roles (permissions.ts), background principals
│     ├─ resources/        Generic resource engine (engine.ts) + per-module definitions (defs/*.ts)
│     ├─ routes/           One Fastify plugin per area (default export). Mounted under /api/v1
│     ├─ services/         Domain services: approvals, metrics (KPIs/posture), email, schedule, periodic tasks
│     │  └─ handlers/      Side-effect modules: approval resolvers (`onApprovalResolved`) per subject type
│     ├─ jobs/             Background queue (queue.ts) and job handlers (`registerJob`)
│     ├─ exports/          ReportDoc model (doc.ts) → PDF (pdfmake) and XLSX (exceljs)
│     ├─ lib/              crypto (AES-GCM secrets, TOTP, payload hashes), audit, storage, events (SSE), util
│     └─ seed/             Provisioning (bootstrap.ts, catalog.ts) and the demonstration tenant (demo.ts + demo/*.ts)
├─ web/                    React 19 + TypeScript, Vite, React Router 7, TanStack Query/Table, Tailwind 4, Metronic (ReUI) components
│  └─ src/
│     ├─ components/ui/    Metronic ReUI primitives (button, card, data-grid, dialog, sheet, tabs, kanban, stepper, …) — reuse, don't fork
│     ├─ components/app/   Shared OT Security Operations components (see below)
│     ├─ layouts/app-shell Metronic demo3-based shell: header, icon-rail/expanded sidebar, module navbar, content card
│     ├─ modules/<area>/   Feature modules. `routes.tsx` exports `routes` (inside shell) and/or `publicRoutes`
│     ├─ providers/        auth (me, permissions, site scope, prefs), live-events (SSE + job toasts), ai-panel context
│     ├─ hooks/            use-resource (list/record/options/mutations/meta), use-motion
│     ├─ config/navigation.ts  Menu groups, modules, submenus, permissions, badges
│     └─ lib/              api client, format (dates in org/user timezone), list-state (URL filter state)
└─ docs/
```

## Security model (enforced on the server)

* **Tenancy**: every tenant table has `org_id`; every query filters by `auth.orgId`. Never trust ids from the client — the
  resource engine validates that every referenced id belongs to the same organisation (`validatePayload`). Object storage keys
  are prefixed by org id (`lib/storage.ts`). SSE events are org/user filtered. Background jobs rebuild the principal with
  `loadPrincipal()` so permissions are revalidated at execution time.
* **Site scope**: memberships may restrict sites (`site_ids`, descendants included). The `X-Site-Scope` header narrows further.
  Use `siteClause(auth, 'col', params)` in custom SQL and `assertSiteAccess(auth, siteId)` on writes.
* **Permissions**: `<module>:<action>` (`read|write|approve|export|execute|admin`). Use `requirePerm(req, 'vulns:write')` in
  every route. The browser hides unavailable actions with `useAuth().can()`, but the server is authoritative.
* **CSRF**: cookie-authenticated mutations require header `X-Requested-With: ot-sentinel` (the web `api()` client sends it).
* **Secrets**: `putSecret/getSecret` (AES-256-GCM). Never return secrets to the browser — return `secretHint()` only.
* **Audit**: `audit(auth, {action, targetType, targetId, targetLabel, changes})` for every state change. `audit_events` and
  `approval_events` are append-only (DB trigger). `changes` are masked (`maskObject`).
* **OT safety**: discovery is passive by default; active assessments, deployments, configuration writes/restores and
  production-affecting response actions require an approved request (`services/approvals.ts`). In demo organisations
  (`auth.isDemo`) execution is **simulated** and must be labelled as such (`simulated: true`, UI `SimulatedBadge`). Nothing
  may be reported as successful until the server (or connected system) confirms it. Missing data is *unknown*, never healthy.

## Server patterns

### Resources (generic CRUD, lists, exports)
`resources/defs/*.ts` define a `ResourceDef` (table for writes, `v_*` view for reads, fields with type/filter/sort/search/write
flags, `refPrefix`, `siteColumn`, `materialFields`, `beforeWrite` validation, `related` loader for detail pages).
Generic endpoints (routes/resources.ts):

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/v1/r/:resource?page&pageSize&sort=-field&q&filters={json}` | server-side filtering/sorting/pagination |
| GET | `/api/v1/r/:resource/:id` | `{data, related, counts, permissions}` |
| POST/PATCH/DELETE | `/api/v1/r/:resource[/:id]` | validated, tenant-checked, audited |
| POST | `/api/v1/r/:resource/bulk` | `{ids, patch}` |
| POST | `/api/v1/r/:resource/export` | `{formats:['pdf','xlsx'], scope:'selected'|'filtered', ids, filters, q, sort, columns, title, filterLabels}` → background job |
| GET | `/api/v1/r/:resource/facets/:field`, `/options`, `/count`, `/:id/activity` | |
| GET/POST | `/api/v1/records/:type/:id/comments`, `/records/:type/:id/evidence` (multipart) | |
| GET | `/api/v1/meta/resources` | field metadata for the UI |

Filter JSON operators: value or array (`in`), or `{eq, neq, in, nin, contains, gte, lte, gt, lt, isnull, notnull, has, overlaps}`.
`"__null__"` inside an `in` list matches NULL.

### Workflow routes
Module-specific state transitions (submit for approval, execute, cancel, acknowledge, escalate…) live in
`routes/<area>.ts` as explicit endpoints, e.g. `POST /api/v1/deployments/:id/submit`. Pattern:
1. `requirePerm`, load record via `getResourceRow(getResource('x'), auth, id, db)` (enforces tenant + site scope).
2. Validate preconditions (e.g. compatibility evidence before patch approval, maintenance window not in blackout).
3. `requestApproval(auth, {subjectType, subjectId, subjectRef, title, summary, siteId, payload}, db)` — `payload` is the exact
   plan; its hash binds the approval. Before executing call `assertApproved(orgId, subjectType, id, currentPayload, db)`.
4. Register an approval resolver in `services/handlers/<area>.ts`: `onApprovalResolved('deployment', async (ap, outcome, db) => …)`.
5. `audit(...)`, `notify(...)` and return the updated row.

### Jobs
`registerJob('type', async ({job, progress, isCancelled}) => result)`; enqueue with `enqueue({orgId, userId, type, title, payload})`.
Jobs are retried (3 attempts), cancellable, and stream progress over SSE.

### Exports & reports
Build a `ReportDoc` (`exports/doc.ts`) and render with `renderPdf` / `renderXlsx`. Both formats are produced from the same
dataset and filter definition. XLSX: Summary, Applied Filters, Detailed Data, supplementary sheets, typed cells, frozen headers,
autofilter, formula-injection protection. PDF: branded title block, filter summary, KPI cards, SVG charts, repeated table headers,
page numbers, confidentiality footer, data-source/freshness notes.

## Web patterns

* Pages use `<Page title description actions>` (breadcrumbs auto-derived from `config/navigation.ts`).
* Record lists use `<ResourceTable resource columns filters rowHref|drawer bulkActions rowActions renderCard />`.
  It provides search, filters + chips, saved views, shareable URL state, column show/hide/reorder/resize, density,
  selection + bulk actions, pagination, refresh/last-updated, PDF/Excel export (selected vs all filtered), empty/error states.
* Detail pages use `<RecordDetail resource id title badges actions summary tabs />` — it adds status & ownership, timestamps,
  Evidence, Notes & comments and Activity tabs automatically.
* Forms: `<RecordFormDialog resource fields initial id onSaved />` (field metadata from the server; server validation errors
  map to fields). Pickers: `UserSelect`, `RefSelect`, `EnumSelect`.
* Status: `StatusBadge`, `SeverityBadge` (text + shape, never colour alone), `SafetyBadge`, `DemoBadge`, `SimulatedBadge`,
  `UnsupportedBadge`, `CapabilityBadge`, `ScoreBar`, `Tags`.
* States: `EmptyState` (with onboarding guidance), `ErrorState`, `ForbiddenState`, `DisconnectedState`, `StaleBanner`, `PageSkeleton`.
* Workflow: `ApprovalPanel approvalId` (stages, decide/delegate/withdraw, immutable history). `Timeline`, `FieldList`, `Panel`, `RelatedList`.
* Data: `useResourceList`, `useRecord`, `useSaveRecord`, `useAction(path, {invalidate, success})`, `useInvalidate`.
* Charts: `<Chart type series options ariaLabel />` (theme-aware ApexCharts, animates once, respects reduced motion), `Sparkline`.
* KPI: `<KpiCard label value unit definition href trend delta tone />` with `AnimatedNumber`.
* AI context: call `useAiRecordContext({type, id, label})` on detail pages.
* Create via header "Create" menu navigates to `<list>?create=1`; list pages open their create dialog when that param is present.
* Theme: semantic tokens only (`bg-card`, `text-muted-foreground`, `text-danger`, `bg-success-soft`, `border-border`, `text-mono`…).
  Never hard-code colours that break dark mode. Motion: `ots-reveal` with `style={{'--i': index}}` for staggered entrance.
* Accessibility: every icon-only button has `aria-label`; tables/forms use labels; status always has text.
