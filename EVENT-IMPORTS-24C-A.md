# 24C-A — Website discovery

Apply after Batch 24B. No database migration. Existing 24B API contracts
remain compatible. Add optional private EVENT_INGESTION_URL and
EVENT_INGESTION_TOKEN together; use matching Python secret. See the
geaux337-ingestion README for Windows/macOS setup and authorization.

New Clerk platform-admin-only endpoints:
- GET /api/v1/events/admin/imports/web-sources
- POST /api/v1/events/admin/imports/web-discover with { sourceId, days }

Both use the import limiter. The server sends only the fixed source ID and
day range to Python. Responses are bounded, strictly schema validated and
source-host checked. Discovery never creates events. Existing preview, draft
enrichment and publishing mechanisms remain authoritative. Same source URL,
title, city and start can identify an old unreviewed draft when scraper key
changes; confirmed values are not overwritten.

Regression checks: Prisma generate + TypeScript build, ESLint,
37 serial tests on an isolated PostgreSQL test database (events, images,
existing imports, new private integration). No production database writes.

Run with a separate migrated TEST_DATABASE_URL:
```bash
npm run build
npm run lint
node --import tsx --test --test-concurrency=1 tests/integration/event-imports.test.ts tests/integration/web-ingestion.test.ts tests/integration/events.test.ts tests/integration/event-images.test.ts
```
