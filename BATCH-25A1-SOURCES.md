# Batch 25A.1 — Website source integration

Manifest: modify src/modules/events/imports/web-ingestion.service.ts to add two fixed publisher hosts; modify tests/integration/web-ingestion.test.ts to test both hosts and cross-host rejection. No schema, authentication or database changes.

Install after Batch 24C-E.2 and restart the API. Both source IDs are forwarded through the existing authenticated ingestion client. The Admin source dropdown is loaded dynamically, so no admin patch is required. Cross-host responses continue to be rejected. No new keys, dependencies or migration.

Targeted web-ingestion tests: four passed; two database-backed tests skipped because TEST_DATABASE_URL was unavailable. TypeScript and targeted ESLint passed.

Production build (Prisma generation and TypeScript compilation) also passed.
