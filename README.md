# OT Security Operations (OT SecOps)

> **Continuing this project?** Read [`CLAUDE.md`](CLAUDE.md) (short briefing) and [`docs/PROJECT_MEMORY.md`](docs/PROJECT_MEMORY.md) (full history, decisions, inventory, open TODOs) first.

Enterprise operational-technology (OT) security management: discover, categorise, monitor, assess and protect OT assets across
multiple organisations, sites and plants — with vulnerability, patch, network, configuration, access, incident, risk, backup and
compliance workflows, approval-gated operational actions, branded PDF/Excel reporting and a controlled AI assistant.

The UI is built on the **Metronic (Tailwind/React, demo 3 layout)** design system with an OT Security Operations token layer (deep navy,
slate, white, blue/teal accent; full light, dark and system themes).

## Quick start (development)

Requirements: Node.js 24+, npm 11+. No database install is needed for development — the server embeds PostgreSQL (PGlite).

```bash
npm install
```

```bash
npm run dev:server
```

```bash
npm run dev:web
```

Open http://localhost:5173. On first start in demo mode the API seeds a clearly labelled **demonstration organisation**
(synthetic data). Demo accounts are listed in [docs/DEMO.md](docs/DEMO.md).

To start with an empty platform instead, set `DEMO_MODE=false` in `server/.env` and open `/setup` to run the first-time
organisation setup wizard.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev:server` | API on :4000 (migrates and, in demo mode, seeds on start) |
| `npm run dev:web` | Web on :5173 (proxies `/api` to :4000) |
| `npm test` | Server test suite (tenant isolation, site scope, RBAC/CSRF, approvals, exports, audit immutability) |
| `npm run build` | Type-check and build server and web |
| `npm run db:migrate` / `db:seed` / `db:reset` | Database maintenance (reset only touches the embedded database) |

## Documentation

* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — architecture, security model and engineering conventions
* [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — production configuration and deployment
* [docs/OPERATIONS.md](docs/OPERATIONS.md) — running, monitoring, backups, retention and incident handling for the platform itself
* [docs/DEMO.md](docs/DEMO.md) — demonstration tenant, accounts and guided walkthrough

## Operational safety principles

* Discovery is passive by default; active assessment requires explicit scope and approval.
* Patch deployments, configuration writes/restores and production-affecting response actions require multi-stage approval bound
  to the exact plan; any material change invalidates the approval.
* Nothing is reported as successful until the server or a connected system confirms it. In demo mode every execution is
  **simulated** and labelled — no command is ever sent to an OT system.
* Missing data is shown as unknown, never as healthy. Trends are drawn only from recorded snapshots.
* The AI assistant cites the records it used, separates facts from suggestions, and can only propose reviewable actions.
