# Geaux337 Batch 24C-A.2 — Draft cleanup (server)

Apply after Batch 24C-A.1. Extract the ZIP into the server repository root,
preserving paths and overwriting matching files. Stop and restart the server
using the existing development configuration. No dependency changes,
configuration changes, Prisma migrations, or Python changes are required.

The new authenticated administrator endpoint is
`POST /api/v1/events/admin/drafts/delete`. It accepts 1–50 unique event IDs with
their current versions, an explicit confirmation and a reason. It permanently
removes only never-published platform drafts and their draft-only schedules
and status history. Organizer-owned, previously published, native-ticketed,
saved, engaged or promoted records are protected. Stale or protected selections
fail atomically with HTTP 409. Managed R2 media is retained. Successful deletion
is recorded in the server operational log, not a new durable audit table.
A later discovery may recreate a deleted listing if it is not matched to a
retained event; source-level suppression is not part of this batch.

Validation: server build, lint and 39 targeted integration/regression tests
passed with isolated PostgreSQL, including draft cleanup authorization,
confirmation, stale version, protected records, atomicity and successful deletion.

Local verification:
```powershell
npm run build
npm run lint
npm run dev
```

Confirm the health endpoint and the admin event catalog remain available.
