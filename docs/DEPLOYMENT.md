# Deployment

## Components

| Component | Notes |
| --- | --- |
| API server (`server/`) | Node.js 24, stateless except for the job worker loop; run ≥ 2 instances behind a load balancer |
| Web (`web/`) | Static SPA (`npm run build -w web` → `web/dist`); served by the API (if `web/dist` exists) or any static host/CDN |
| PostgreSQL 15+ | Primary datastore. Set `DATABASE_URL`. Migrations run automatically at start (`server/migrations/*.sql`) |
| Object storage | Evidence, exports, reports. Default: local filesystem under `DATA_DIR/storage` (mount a persistent, encrypted volume or replace `server/src/lib/storage.ts` with an S3-compatible implementation) |
| SMTP | Optional; configured per organisation in Administration › SMTP & Email (password stored encrypted) |
| AI provider | Optional; Administration › AI Configuration (API key stored encrypted). Without a key the deterministic assistant is used |

## Environment (`server/.env`)

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | production | `postgres://user:pass@host:5432/otsentinel?sslmode=require` |
| `SECRETS_MASTER_KEY` | production | 64 hex chars (32 bytes) used for AES-256-GCM encryption of connector, SMTP, MFA and AI secrets. Store in a secrets manager; rotating requires re-encrypting the `secrets` table |
| `PORT` | no | default 4000 |
| `DATA_DIR` | no | storage root (default `./data`) |
| `SESSION_TTL_HOURS` | no | absolute session lifetime (organisation policy may shorten it) |
| `COOKIE_SECURE` | production | `true` behind HTTPS |
| `APP_ORIGIN` | production | public URL, used in emails (invites, password resets, report links) |
| `DEMO_MODE` | no | `false` in production — prevents seeding the demonstration tenant |
| `ANTHROPIC_API_KEY` | no | optional platform-wide fallback for the AI assistant (only ever sent to `https://api.anthropic.com`, never to an organisation-configured endpoint) |
| `TRUST_PROXY` | behind a remote proxy | proxies allowed to set `X-Forwarded-For` (comma-separated IPs/CIDRs, hop count, or `true`); default `loopback` |
| `SUPERADMIN_EMAIL` / `SUPERADMIN_PASSWORD` | production | platform super administrator created at first boot; change the default password immediately |

## Build & run

```bash
npm ci
```

```bash
npm run build
```

```bash
NODE_ENV=production node server/dist/index.js
```

## Reverse proxy

* Terminate TLS at the proxy; forward `X-Forwarded-For`. The app only honours `X-Forwarded-For` from trusted proxies
  (`TRUST_PROXY`, default `loopback`). If the proxy runs on another host, set `TRUST_PROXY` to its address/CIDR — otherwise all
  clients share the proxy IP for rate limiting (login 10/min). Never set `TRUST_PROXY=true` unless the proxy overwrites the header.
* `/api/v1/events` is a Server-Sent Events stream: disable response buffering (`X-Accel-Buffering: no`) and allow long reads.
* Recommended headers: `Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'`,
  `Strict-Transport-Security`, `Referrer-Policy: same-origin`.

## Plant collectors

Collectors connect **outbound** over TLS to the API (`POST /api/v1/collectors/heartbeat` with their enrollment token). No inbound
exposure of OT networks is required. Place collectors on SPAN/TAP ports for passive observation.

## Multi-tenancy

All tenant data carries `org_id` and every query is scoped server-side; object storage keys are prefixed by organisation; SSE
events, search, AI retrieval, caches and exports are tenant-filtered. See the automated tests in `server/test/security.test.ts`.

## Scaling notes

* The job queue uses `FOR UPDATE SKIP LOCKED`; any number of API instances can process jobs.
* Large exports stream rows in batches (not limited to the visible page); PDF tables are capped at 2,000 rows with a note — the
  Excel export always contains all rows.
