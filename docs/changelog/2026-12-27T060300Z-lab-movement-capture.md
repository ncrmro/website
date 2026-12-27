# Add static client-side movement capture and S3v4 presign endpoint

- Added pure static client-side movement & joint-acoustics capture page at `code/web/public/lab/movement/index.html` (`noindex, nofollow`) with `MediaRecorder` camera/mic capture, live pop/crack/snap/pain timestamped markers, click-to-seek playback, presigned `PUT` upload, and local `.webm`/`.json` export.
- Added zero-dependency Web Crypto AWS SigV4 presign helper (`code/web/src/lib/lab-presign.ts`), admin-gated `POST/GET /api/lab/presign` endpoint (`code/web/src/pages/api/lab/presign.ts`), and unit tests (`code/web/tests/lab-presign.test.mjs`).
- Added a **Movement & Joint Capture** card linking to `/lab/movement/` on `code/web/src/pages/lab/index.astro`.
- Grounded in `ncrmro/research#228` (`RQ-0228`).
