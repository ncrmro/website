# Serialize the scheduled research release audit

Use a fixed concurrency group for the nightly audit. Keep the active verification running and queue a later invocation. The cron schedule and steps are unchanged. Parsed the workflow and compared it with main excluding concurrency. The broader generated workflow changes still require review.

Observability: N/A
Product metrics: N/A
