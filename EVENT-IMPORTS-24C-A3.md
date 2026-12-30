# Geaux337 Batch 24C-A.3 — Import geocoding and event table improvements

Apply after Batch 24C-A.2. Extract into the server repository root, preserving
relative paths, and restart the server. Use the existing GEOAPIFY_API_KEY; no
database migration, new configuration, Python changes or dependency changes.

## Location enrichment

Website discovery, Ticketmaster discovery, manual local preview, draft creation
and explicit import replacement use the configured Geoapify address search to
fill missing coordinate pairs. Exact street-level results must match the house
number, street and Louisiana city. Common street/direction abbreviations and
comma-delimited publisher city/state/ZIP suffixes are normalized for matching.
A missing or ambiguous result stays unmapped. Source-provided coordinate pairs
and existing pins at the same address are retained. When a replacement really
changes the street address, coordinates are updated or cleared rather than
retaining an unrelated old pin. Repeated addresses are cached within each batch;
at most five distinct lookups run concurrently. Failed provider lookups do
not block importing, reviewing or publishing events.

New admin-only endpoint POST /api/v1/events/admin/imports/map-missing accepts
1–25 unique id/version pairs. It retrieves authoritative addresses from the
database and changes only missing coordinates on eligible platform-owned
imported drafts or currently published events. Existing pins, event status,
source address, past published records and organizer-owned records are not
overwritten. Concurrent edits and stale versions are skipped. Results are
MAPPED, UNRESOLVED or SKIPPED. Existing manual address search remains available.

## Validation

- npm run build — PASS (Prisma generation and TypeScript).
- npm run lint — PASS.
- Test command (isolated PostgreSQL): node --import tsx --test --test-concurrency=1 tests/integration/{events,event-imports,web-ingestion,event-images}.test.ts — 41 passed.
- Manual architecture and diff review; no architecture-check script configured.
- Prettier check on changed source files — PASS.
- Geocoding provider responses were mocked; live venue pins require verification
  with the user's configured Geoapify key. No production database was modified.
