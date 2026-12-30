# Geaux337 24C-D — Event claiming and organizer onboarding

## Install

This is an additive batch for the five repositories after 24C-C (including the
current consumer and marketing event detail UI). Each ZIP contains paths relative
to its repository root; merge/overwrite the listed files without deleting
unrelated files. Commit or back up your current working trees first.

1. Back up the Geaux337 PostgreSQL database. Confirm the mini PC and Tailscale
   connection are healthy and confirm your server's existing DATABASE_URL points
   to the intended database. Stop the API while applying the patch.
2. Extract the server ZIP into the server root. From that root, run:

   ```powershell
   npm run db:status
   npm run db:deploy
   npm run build
   npm run dev
   ```

   The new migration is `20261228230000_event_claims`. Do not reset the database.
   Confirm `/api/v1/health` reports the database available.

3. Extract the client, marketing, admin and organizer ZIPs into their respective
   repository roots. From each root run `npm run build` followed by
   `npm run dev` (or restart the existing production deployment).
4. No new environment variables, packages, or Python ingestion changes are
   required. Retain existing Clerk, Twilio, admin subject and database settings.

## Workflow

- A future published, unclaimed imported event without native ticketing exposes
  **Is this your event?** in the consumer and marketing event detail.
- The same Clerk account submits the claim with the claimant's relationship,
  authoritative URL and evidence. First-time organizers complete the existing
  organizer application, verified phone and SMS consent.
- Admin **Event Claims** displays evidence, event source, application, and
  audit history. Admins approve/reject claims separately from organizer
  applications. Review reasons are visible to claimants.
- The existing organizer approval and SMS activation remain required for
  first-time organizers. An approved claim remains APPROVED until the applicant
  has active owner access. Existing eligible organizer owners transfer
  immediately on claim approval.
- Approval and transfer preserve the original event ID, source metadata,
  content, engagement, saved events, promotions, and related records.
  The transfer updates ownership, the import review marker, event version,
  relevant managed image ownership and audit history; scraper replacement is
  blocked for owned events.
- Admins may independently verify a venue while approving an individual claim
  that requested venue verification. Verification takes effect on successful
  transfer. The verified owner may then request up to 20 additional claims at
  once via organizer **Claim Events**. Every claim still needs admin review.
  Venue matching is exact (case-insensitive name/street/city), not fuzzy.
  Never verify a venue solely because an applicant knows its address.
- If the event changes or ceases to qualify before transfer, the approved
  claim is blocked; admin can reject and the applicant can resubmit if eligible.
  Organizer activation is not rolled back. **Complete approved claims** retries
  eligible pending transfers. There is no separate verified-venue revocation
  screen in this batch.

## Smoke test on your installation

1. Pick a future published imported event without native ticketing. Record
   its event ID, save it with a test consumer account, and note existing metrics.
2. With a separate verified test account, open the event detail and submit an
   individual claim, optionally requesting venue verification.
3. In admin, open Event Claims. Review the evidence and approve or reject.
   If a new organizer, separately approve the organizer application and use
   the existing SMS activation flow from the same Clerk account.
4. Confirm the claim transitions to TRANSFERRED, the original event appears
   in the organizer dashboard, the original ID and engagement remain, and the
   claiming CTA disappears from both public surfaces.
5. Using the verified venue, select additional eligible events and submit a bulk
   request. Confirm unverified venues and unrelated events cannot be claimed
   through that bulk request. Approve selected claims individually.
6. Run website discovery again. Confirm claimed listings are not replaced or
   duplicated, and unrelated drafts continue to import as before.
7. Test an unauthorized account and an ordinary staff member; neither should
   see or execute admin review or venue ownership operations.

## Regression testing

The new integration test exercises the claim lifecycle, authentication and
authorization, existing organizer onboarding using mocked SMS and Clerk,
verified venue scoping, approval conflicts, ownership preservation, and
scraper replacement protection against real isolated PostgreSQL.

To rerun against a designated disposable test database (never production):

```powershell
node --import tsx --test --test-concurrency=1 tests/integration/event-claims.test.ts
```

Use your established test DATABASE_URL / TEST_DATABASE_URL configuration.
The test database must have all current migrations applied.

Live Clerk sign-in, Twilio delivery and production browser smoke testing have
not been performed in this development environment.
