# Google event discovery — server installation

Apply over cumulative 24C-D. This patch adds two Clerk-platform-admin-only routes:

- POST /api/v1/events/admin/imports/google-discover — read-only preview using
  the existing private ingestion origin/token and existing import validation.
- POST /api/v1/events/admin/imports/google-drafts — creates drafts only through
  the existing validated import pipeline. Re-geocodes, skips existing matches,
  blocks possible nearby duplicates and does not attach cover images. No bulk
  publish version is returned. Source provenance is stored as import metadata.

No changes to server .env, database migrations, dependencies, Clerk, Geoapify,
R2, or scheduler configuration. Do not set SERPAPI_API_KEY on the frontend
or put the key in Git. Configure the ingestion host as described in its patch.

From the server repository, run `npm run build` and restart the existing API.
For targeted integration tests, use a separate migrated PostgreSQL test
database (never production):

```powershell
node --import tsx --test --test-concurrency=1 tests/integration/web-ingestion.test.ts tests/integration/event-imports.test.ts tests/integration/event-claims.test.ts
```

Set TEST_DATABASE_URL to that database beforehand. Tests with no test DB skip
database assertions. See ingestion installation notes for live verification
limitations.
