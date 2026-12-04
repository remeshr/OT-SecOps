# Operations guide

## Health & monitoring
* `GET /api/v1/health` — liveness. Administration › Platform Health shows database latency, job queue, integration and collector
  status, storage use, backup health and recent errors.
* Collector heartbeats older than 15 minutes mark a collector **offline**; dashboards show a stale-data warning and treat its
  data as unknown.

## Background jobs
Exports, reports, scheduled reports, imports and retention run in the database-backed queue (3 attempts with back-off, cancellable,
progress streamed to the browser). Users manage their jobs in **Background Jobs** and **Export History**; administrators see all jobs
in Platform Health.

## Scheduled reports
Evaluated every minute in each schedule's timezone. Delivery uses the organisation SMTP configuration and expiring download links.
Permissions of the schedule owner are re-validated at every run; if they lost access the schedule is marked *failing* and the owner
is notified.

## Backups of the platform
* PostgreSQL: continuous archiving / PITR or daily `pg_dump`; test restores quarterly.
* Object storage: versioned, encrypted bucket or volume snapshots.
* Keep `SECRETS_MASTER_KEY` in a separate secrets manager — without it encrypted credentials cannot be recovered.

## Retention
Configured in Administration › Data Retention & Privacy. Expired export files, old jobs and AI conversations are removed by the
retention job. Audit events are append-only (database trigger); purging is only possible through the retention job when policy
allows and is itself audited. Legal hold suspends deletion.

## Security operations for the platform
* Review **Audit Logs** for `access.denied`, failed logins and API-key usage.
* Enforce MFA (Administration › Authentication & SSO) and keep at least one emergency-access account with MFA.
* Rotate integration credentials from each integration's page; rotation is audited.
* Revoke sessions for departed users from Users & Roles; suspended users lose access immediately.

## Incident response (platform)
If the platform itself is suspected compromised: revoke all sessions (`UPDATE sessions SET revoked_at = now()`), rotate API keys,
collector enrollment tokens and integration secrets, export and preserve `audit_events`, and review the Platform Health error log.
