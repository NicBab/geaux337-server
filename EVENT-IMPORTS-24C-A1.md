# Batch 24C-A.1 — Compare and update existing listings

Apply after 24C-A. No schema, environment, dependency or Python changes.

Server: authenticated platform-admin-only POST /api/v1/events/admin/imports/update.
Request: { id, version, candidate, mode: ENRICH|REPLACE, confirmed: true }.
The server recomputes the match and the update plan, refuses stale or ambiguous
matches and preserves ordinary update safeguards, storage handling and history.

Eligible: upcoming platform-owned drafts and published events with the same
identified occurrence (start and city). Organizer-owned, native-ticketed,
expired, ambiguous or moved occurrences require the existing management workflow.
A draft remains a draft; an explicitly confirmed published update is live.
Enrich fills missing fields; replace uses supplied values, never treating
unknown values as free. Existing managed uploaded covers are preserved; external
covers can be replaced. Category, title, start, explicit schedules, original import
provenance, promotion settings and event ID remain intact. End time may be updated
for listings without explicit schedule slots; the existing promotion limits apply.
Changing the address also clears stale coordinates unless the candidate provides
coordinates. No new event or ticket record is created.

Verification: npm run build; npm run lint; node --import tsx --test
--test-concurrency=1 tests/integration/event-imports.test.ts
tests/integration/web-ingestion.test.ts tests/integration/events.test.ts
tests/integration/event-images.test.ts (38 passed, isolated PostgreSQL).
Manual Novaris layer review; no architecture check script available.
