# Geaux337 Batch 24C-B — Scheduled website ingestion

Apply after 24C-A.3 and the admin 24C-A.4 revisions. The server patch is
repository-relative; preserve your private .env. Client, organizer, marketing,
and existing Python adapters are unchanged.

## Installation — do not reset the database

Back up the existing PostgreSQL database and confirm its usual connectivity.
Stop the server, extract the patch in its root, and run from that repository:

    npm run db:status
    npm run db:deploy
    npm run db:generate
    npm run build
    npm run dev

The new migration adds only EventIngestionRun and EventImportSuppression tables
and an index. It does not modify or delete existing event, auth, or ticket data.
Do not run prisma migrate reset or db push. The new deletion endpoint behavior
needs the new table, so apply the migration before restarting the updated
server. Apply the admin ZIP after the server is healthy.

## Step 1: draft-only unattended smoke test

The scheduler is disabled by default. Existing discovery and publication
behavior is unchanged when disabled. Keep EVENT_INGESTION_URL and
EVENT_INGESTION_TOKEN set to the existing private Python service. Add the
following to the actual server .env (no NEXT_PUBLIC values):

    EVENT_AUTOMATION_ENABLED=true
    EVENT_AUTOMATION_SOURCES=rocknbowl
    EVENT_AUTOMATION_AUTO_PUBLISH_SOURCES=
    EVENT_AUTOMATION_INTERVAL_HOURS=6
    EVENT_AUTOMATION_DAYS=30
    EVENT_AUTOMATION_ADMIN_SUBJECT=REPLACE_WITH_YOUR_EXISTING_ADMIN_CLERK_USER_ID

The example source is not permission approval. Only enable sources for which
automated event retrieval and image reuse are authorized; the Python source
must also be enabled in INGESTION_ENABLED_SOURCES. The configured Clerk
subject must match an existing PLATFORM_ADMIN_CLERK_USER_IDS entry. Sign in
with that administrator before enabling. The subject is used as the record
author; scheduled changes are audited as SYSTEM, not as human approvals.

Restart Node while Python is running. Each source runs as soon as it is due,
including on first startup. The worker polls due times once per minute and
processes sources serially, maximum 50 candidates per source request.
PostgreSQL leases and due times prevent repeated runs after restart or across
concurrent server instances for the same source. Failed/interrupted runs
retry at the next scheduled interval; no rapid retry or backfill burst.
An in-flight interrupted run may have committed some drafts; next runs use
durable event keys and versions rather than recreate them.

In Admin → Event Imports → Scheduled website ingestion → Load status.
Refresh status after the first run. Inspect draft count, duplicate count,
review exceptions and created listings. Confirm the public event feed and
authentication still work.

## Step 2: trusted publication

After reviewing a source's actual results and confirming image and event-feed
permission, add that source to the auto-publication subset, e.g.:

    EVENT_AUTOMATION_AUTO_PUBLISH_SOURCES=rocknbowl

Restart the server. The change applies to the next due scheduled run (restarts
do not override recorded due times). Set EVENT_AUTOMATION_ENABLED=false and
restart to stop future unattended runs; manual admin discovery stays available.
Keep auto-publication empty when you want draft-only operation. Interval can be
1–24 hours (default 6); horizon 7–90 days (default 30).

Automatic publication requires explicit organizer, description, start/end,
venue/street/city, age guidance, cover URL, known admission price/method and
map coordinates; an event must start in the future. Unknown admission is never
assumed free. No automatic publication of manually created drafts or manually
edited drafts. The service checks exact source identity, existing version,
stored details and SYSTEM-only draft history before publication. Only missing
facts are enriched without conflicts; managed covers and existing pins are
retained. Published events are never overwritten by unattended discovery;
changed facts are flagged for manual review.

Exact stable source identity and the existing title/city/start check prevent
duplicate creation. Nearby matches with normalized title or venue/time are
flagged for review, not automatically merged. Matching is conservative and
may leave legitimate simultaneous events to review. Cross-source ambiguous
matches can be resolved through manual website discovery. No automatic
cancellation or removal on missing source data.

Discarding an imported draft now stores the source occurrence key and matching
source URL/title/city/time in the same transaction. Future unattended discovery
skips these occurrences. Previously deleted records cannot be retroactively
suppressed without their identities. Manual import is still available as an
intentional override of the automated suppression decision; it does not
remove the suppression marker.

The status panel is the latest per-source run, not a full historical run log.
Review exceptions from the latest successful/partial run can link to the event
editor or original source. Outstanding drafts remain in Admin → Events.
Complete but draft-only results still need human publication. External cover
URLs are not copied to R2 in this batch.

## Always-on mini PC

Deploy the existing Python listener and Node API together on the mini PC where
possible. Both must be running for the scheduler to execute. The Python patch
adds a Windows startup task runner and deployment instructions; no parser
changes. Keep the listener loopback-only; a separately hosted Node API needs
a secured private HTTPS reverse proxy. Confirm mini PC OS and topology before
setting up startup tasks. Neither the mini PC nor the production DB has been
modified by this delivery.

## Verification

Prisma validation, additive migration deploy on isolated PostgreSQL,
server build/lint, and full integration regression (67 passed, zero skipped)
passed. Targeted command: node --import tsx --test --test-concurrency=1 tests/integration/*.test.ts.
Changed TypeScript files are Prettier-formatted; manual architecture review
was performed (no architecture checker is configured). No live authorized provider credentials or
authenticated production browser are available in this test environment.
