# Match the Foundry scheduled workflow convention

Use the cron-* filename and the declared workflow/ref concurrency group so the scheduled audit is recognized by the reconciler. No tracked caller references the old filename. Compared the parsed workflow against main excluding concurrency and checked the audit rules locally.

Observability: N/A
Product metrics: N/A
