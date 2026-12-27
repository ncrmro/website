# Add zero-secret TRIPS_R2 signed-upload fallback for /lab/movement/

- Added HMAC-SHA256 same-origin signed upload helpers (`signWorkerUploadUrl`, `verifyWorkerUploadParams`, `isValidLabUploadKey`) to `code/web/src/lib/lab-presign.ts`.
- Updated `code/web/src/pages/api/lab/presign.ts` to automatically fall back to already-bound `TRIPS_R2` (`ncrmro-trips-private`) + `AUTH_SECRET` (`private/lab/movement/...`, 95 MiB cap) when `LAB_S3_*` S3v4 credentials are not configured.
- Added admin-gated + HMAC-verified `PUT /api/lab/upload` (`code/web/src/pages/api/lab/upload.ts`) writing directly to `TRIPS_R2` with strict key/content-type validation and `Cache-Control: private, no-store`.
- Expanded unit tests in `code/web/tests/lab-presign.test.mjs`.
