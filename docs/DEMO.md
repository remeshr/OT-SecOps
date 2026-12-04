# Demonstration tenant

With `DEMO_MODE=true` (default in development) the API seeds **Meridian Process Industries (Demo)** — a synthetic chemical works,
water-treatment plant and packaging site — plus a small second tenant, **Harbor Energy Storage (Demo)**, used to demonstrate
organisation switching and tenant isolation.

Everything in these tenants is synthetic: vulnerability identifiers use the `SYN-` prefix and advisories the `DEMO-` prefix, collectors
and demo connectors are labelled *demonstration*, emails are recorded as *simulated*, and deployments or other executions are
*simulated* — no command is ever sent to an OT system.

## Accounts (development only)

Password for every demo account: `Sentinel!Demo2026`

| Email | Role | Scope |
| --- | --- | --- |
| remesh@whizs.ai (password `whiz@2026`) | Super administrator (Organisation Administrator in every organisation) | all sites |
| ciso@demo.otsentinel.local | CISO / Executive Viewer | all sites |
| analyst@demo.otsentinel.local | OT Security Analyst | all sites (also member of Harbor Energy) |
| analyst2@demo.otsentinel.local | OT Security Analyst | all sites |
| engineer@demo.otsentinel.local | Plant Engineer | Northfield only |
| engineer.ashby@demo.otsentinel.local | Plant Engineer | Ashby only |
| vuln@demo.otsentinel.local | Vulnerability Manager | all sites |
| approver@demo.otsentinel.local | Change Approver | all sites |
| safety@demo.otsentinel.local | Change Approver (process safety) | all sites |
| auditor@demo.otsentinel.local | Auditor | all sites |
| viewer@demo.otsentinel.local | Read-only Viewer | all sites |

## Suggested walkthrough
1. Sign in as **ciso** → Executive dashboard preset; open a KPI drill-down and confirm the list matches the number.
2. As **analyst**, triage a critical alert in Threat Monitoring and escalate it to an incident; open the investigation workspace.
3. As **vuln**, prioritise vulnerabilities, create remediation tasks and request an exception.
4. As **engineer**, notice that only Northfield data is visible; create a patch deployment plan and submit it for approval.
5. Approve it as **approver** (stage 1) and **safety** (stage 2); separation of duties prevents the requester approving.
6. Edit the plan afterwards and observe the approval being invalidated.
7. Export a filtered list to Excel and PDF (selected rows vs all filtered results) and generate a report from the Reports centre.
8. Open the AI assistant on an asset page and ask “Summarise the exposure of this asset”.
9. As **admin**, switch to Harbor Energy Storage and confirm none of Meridian's data is visible.

Reset the demo: `npm run db:reset` then restart the API.
