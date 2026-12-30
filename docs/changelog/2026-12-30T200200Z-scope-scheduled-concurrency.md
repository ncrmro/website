# Limit concurrency changes to scheduled work

Keep the existing production deployment lock and release trigger unchanged. Only the nightly research audit needs serialization.

Compared parsed workflows against main after removing the concurrency block.
The Foundry auditor no longer reports missing concurrency for these schedules.
No live jobs were dispatched.

Observability: Existing cron_missing_concurrency audit finding. Product metrics: N/A.
