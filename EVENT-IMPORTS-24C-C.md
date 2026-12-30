# Geaux337 Batch 24C-C — expanded venue discovery

Apply over Batch 24C-B. This server patch authorizes the exact publisher
hosts for three new source IDs and increases the scheduler's configured
source count from five to thirteen to accommodate the beta registry. No
database schema change, auth change, new dependencies or frontend change.

1. Stop the server; extract this ZIP into its existing repository root.
2. Preserve the existing .env, Clerk, PostgreSQL and Python service token.
3. Run npm run build and npm run lint.
4. Apply the matching Python patch on the ingestion host and restart it.
5. Restart Node using the existing run command. Confirm API /api/v1/health.
6. In admin Event Imports, load sources and manually discover each enabled
   source; review actual results.
7. When ready to schedule authorized sources, append
   parc-sans-souci,parc-international,good-vibes to the existing
   EVENT_AUTOMATION_SOURCES CSV. Keep EVENT_AUTOMATION_AUTO_PUBLISH_SOURCES
   unchanged (or empty for draft-only). Restart Node.
   The same IDs must be enabled in the Python service.

No database migration or reset is needed. Existing ingestion, duplicate
review, geocoding, draft suppression and auto-publication gates are unchanged.
New sources are not enabled automatically. The current calendars had
no matching upcoming events at validation; refer to the Python patch's
BETA-SOURCES-24C-C.md for live-page and permission notes.

Tested: npm run build, npm run lint, and five targeted tests in
tests/integration/web-ingestion.test.ts and ingestion-automation.test.ts.
All passed against isolated PostgreSQL, after restarting the test database
with its Unix socket disabled. Existing pg deprecation warning remains.
