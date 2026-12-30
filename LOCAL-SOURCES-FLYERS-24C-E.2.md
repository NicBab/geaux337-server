# 24C-E.2 server installation

Apply after 24C-E.1 Google discovery. No database migration, npm package,
new server environment variable, or Clerk configuration changes.
The fixed source allowlist now accepts Lafayette Comedy, Moncus Park,
CAJUNDOME and Heymann Center. The other two supplied sites remain pending.

The existing private ingestion token authorizes the new flyer provider
connection. Clerk platform-admin authorization, existing import rate limits,
bounded JSON, image normalization, strict candidate validation, duplicate
protection and R2 private objects are enforced server-side. Flyer source URL
is saved as provenance only; it is never fetched. When absent, an image-hash
source marker is used; it is not displayed as a business website. The
flyer draft route cannot enrich or replace an existing event. The image is
attached only if the admin explicitly confirmed reuse permission; the
existing R2/publish workflow applies. A failed create after image upload can
leave an unattached private image for existing storage reconciliation.

Run `npm run build` and restart the server. For focused tests using a
separate migrated PostgreSQL database (set TEST_DATABASE_URL, never
production):

```powershell
node --import tsx --test --test-concurrency=1 tests/integration/flyer-imports.test.ts tests/integration/web-ingestion.test.ts tests/integration/event-imports.test.ts tests/integration/event-claims.test.ts tests/integration/event-images.test.ts
```

No live OpenAI/SerpApi credentials or real R2 data were used in this batch.
See the ingestion patch documentation for source verification and setup.
