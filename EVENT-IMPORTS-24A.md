# Geaux337 Server — Batch 24A

## Event imports — Batch 24A

The authenticated platform administrator can use Admin → Event Imports to
discover events from Ticketmaster or upload a manually researched JSON listing
file. This batch does not scrape Facebook, fetch arbitrary URLs, run scheduled
tasks, or automatically publish or update events. Only the fixed Ticketmaster
Discovery API endpoint is contacted by the server; confirm provider terms and
your rights to reuse content before commercial publication. Source links and
facts are retained; no remote artwork or copied promotional prose is imported.

1. Apply the additive Event import provenance migration in the designated
   development database using `npm run db:deploy`. Do not reset or use db push.
2. Run `npm run build` (regenerates Prisma Client).
3. For live Ticketmaster discovery only, create a developer application at
   https://developer.ticketmaster.com/ and set the Consumer Key as
   `TICKETMASTER_API_KEY` in the server's private existing `.env`, then restart.
   Local JSON imports work without that key. Do not overwrite your existing
   private environment file.
4. Use Admin → Event Imports to preview a local JSON file or discover
   Ticketmaster results within 25/50/75/100 miles of Lafayette. Select rows and
   save drafts. Up to 50 candidates per request. Repeated source IDs are
   idempotent; exact case-insensitive title/city and start-time matches are
   flagged as possible duplicates. No imported listing updates existing data
   automatically.
5. Open the imported event, edit it, verify the source facts and affirm the
   source-review checkbox before publishing. Missing dates, organizer, age,
   description and other existing event requirements must be corrected.
   Unknown admission is represented by a draft-only zero placeholder; explicitly
   verify it. Paid events without an online ticket link need a future
   paid-at-door model or a verified external purchase link; do not list them
   as free. Images are optional; upload only authorized media. Geocode local
   listings with the existing location editor if coordinates are missing.
6. Published platform listings use the existing public feed, event categories,
   saved-event and Central 3 AM archive behavior. No app/marketing updates or
   native Stripe ticketing are required for this batch.

The starter file follows `{ "candidates": [...] }`. Each local listing uses
`source: "LOCAL_LISTING"`, a stable `externalId` scoped to the source
hostname, HTTPS `sourceUrl`, title, category ID, city and ISO timestamp with
offset. Optional facts include hostName, venueName, address, endsAt, schedule
(consecutive dated slots), ageInfo, priceCents, ticketUrl, latitude and longitude.
Unknown values are null rather than invented. Use unique IDs per recurring
occurrence unless it is a single multi-day listing. The admin reviews the file
and its publication permissions. No local files become production fixtures.

Verification: `npm run db:validate`, `npm run build`, `npm run lint`,
`npm run test:event-imports` and `npm run test:events`. Set
`TEST_DATABASE_URL` to a separately migrated test database, not the application
database, for the database-backed integration cases. Import discovery/preview
quotas are single-process controls; before automated production discovery
implement distributed quotas, persistent scheduled jobs, source approval,
cross-source fuzzy matching and change/cancellation reconciliation.

### Verified in this batch

Using the recovered server main archive plus 23C, 23D, 23L-A and 23L-B
replacement batches: Prettier, Prisma validation and generation, production
TypeScript build and ESLint passed. All 13 migrations applied on an isolated
native PostgreSQL 16.16 database. Affected integration suites: event imports
3/3, existing events 22/22, event images 8/8. Also exercised the actual starter
file on isolated PGlite: all 22 draft records created, all 22 source IDs matched
on retry, and a reviewed eight-session listing appeared in the public API.
PGlite failed existing PostgreSQL concurrency tests; the same tests passed
on native PostgreSQL. No development or production database was modified.
The live Ticketmaster service needs the owner's API key for smoke testing.
Architecture was reviewed manually; no repository architecture-check script
is present. No additional application dependency was added.

The existing server’s `pg` dependency emitted a deprecation warning about
concurrent client queries during integration tests, but all tests passed on
native PostgreSQL. The warning does not indicate an import-specific failure.
