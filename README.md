# Geaux337 server — authentication batch 02

Independent Novaris Express/TypeScript server foundation. Prisma ORM 7.10.1 uses PostgreSQL 16 via `@prisma/adapter-pg`. This batch adds organizer applications and server-enforced access to the existing Clerk identity mapping. It does not manage events or store Clerk credentials/sessions. Do not deploy as a complete application.

## 1. Confirm the database

The development mini PC hosts the already-created `geaux337-postgres` container on host port 5435 (container port 5432). Apply migrations once from a designated development computer. Do not run competing migrations from Windows and Mac; pull and regenerate the client on the other machine.

Run from the root of the new independent server repository (Node.js 22.12+ or 24):

```powershell
npm ci
Copy-Item .env.example .env
```

On macOS use `cp .env.example .env`. Edit the private local `.env`; replace the password placeholder with the **development database role password** (not the postgres administrator password), URL-encoded when required, and replace the host placeholder with the confirmed mini PC Tailscale IP. Use 127.0.0.1 only when developing directly on the mini PC. Keep Clerk disabled for the initial connectivity check.

```dotenv
DATABASE_URL="postgresql://geaux337:URL_ENCODED_PASSWORD@MINI_PC_TAILSCALE_IP:5435/geaux337?schema=public"
CLERK_ENABLED=false
```

Do not check `.env` into Git or send secret values through chat. A successful container health check does not prove application-role authentication or remote connectivity.

## 2. Apply the reviewed migrations

```bash
npm run db:validate
npm run db:deploy
npm run db:status
npm run db:generate
npm run build
npm run dev
```

`db:deploy` applies the two committed migrations without generating or resetting anything. The first creates the identity table, the second adds the organizer application and activation state. Later schema changes use `npm run db:migrate -- --name descriptive_name` from the designated development machine; review and commit SQL, then explicitly regenerate the client. Never run `migrate reset`, `db push` or seed a shared database implicitly.

Open http://localhost:5001/api/v1/health. Expected: `{"status":"ok","database":"connected"}`. A 503 means the configured database connection is unavailable. The health route does not expose connection details.

If `tsx watch` cannot open its local IPC pipe in a restricted environment, the alternative is `npm run build` then `npm run start`.

## 3. Clerk configuration

Create **one** development application named Geaux337 in the Clerk dashboard (https://dashboard.clerk.com). Use the same development Clerk instance for consumer, organizer, admin and future marketing sites. Clerk handles identity, credentials, social OAuth and session management. Geaux337 owns local identity and future server-enforced permissions.

Enable email and the social connections you intend to use. Start with Google and Facebook; add X/Twitter v2 and Apple as desired. TikTok needs its own sandbox/custom credentials for testing; don't represent an unconfigured provider as functional. Instagram support is not assumed. Configure production providers with their required custom credentials before launch.

In the Clerk dashboard API keys and instance/domain settings, obtain your development publishable key, secret key and Frontend API origin (HTTPS, no trailing slash). Set the private `.env`:

```dotenv
CLERK_ENABLED=true
CLERK_PUBLISHABLE_KEY=pk_test_REPLACE_LOCALLY
CLERK_SECRET_KEY=sk_test_REPLACE_LOCALLY
CLERK_ISSUER=https://YOUR_CLERK_FRONTEND_API_HOST
CLERK_AUTHORIZED_PARTIES="http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003"
CLIENT_URL=http://localhost:3001
ORGANIZER_ACTIVATION_SECRET=REPLACE_WITH_RANDOM_32_BYTE_SECRET
PLATFORM_ADMIN_CLERK_USER_IDS=
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_MESSAGING_SERVICE_SID=
RESEND_API_KEY=
EMAIL_FROM_ADDRESS=
```

Use the real matching keys and issuer, never the displayed placeholders. Restart the server. Use the exact origins your browser apps run on (localhost and 127.0.0.1 are different origins). In production, set the exact HTTPS origins and matching live keys; production is not enabled by this batch.

The server exposes `POST /api/v1/auth/session` and accepts **only** a Clerk session bearer token. It verifies the session using the Clerk SDK, checks issuer and authorized party, then idempotently upserts the local UUID identity by verified Clerk subject. It rejects cookie-only requests and untrusted, expired or malformed tokens. The endpoint ignores client-supplied identity or role claims and returns only the local user ID and creation date. Without Clerk configured it returns 503; configured but unauthenticated requests return 401. An HTTP success means only that the Clerk identity was recognized, not that the person has permission to an administrative or organizer resource.

### Organizer activation and messaging

Enable required and verified phone sign-up in Clerk, with the desired sign-in options. Use the same Clerk instance in the three frontends. Generate the activation secret locally:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Add only your intended platform administrator's Clerk user ID to the server-side allowlist and restart. The backend does not trust any user-supplied roles. Do not grant this via user metadata.

Configure a Twilio Messaging Service with an approved sender, the Account SID, Auth Token and Messaging Service SID. Complete the applicable US messaging registration and consent/opt-out configuration before live use. Registration SMS is managed by Clerk, not this service. Use a verified Resend sending domain and restricted API key for email notices. Values can remain empty while testing authentication. Never include credentials in source or share through chat.

The application is bound to the signed-in Clerk subject and the verified phone. Approval changes the application to APPROVED, then attempts transactional SMS; provider acceptance is not confirmation of delivery. The URL carries no code or session token; the consumer must sign into their original account, enter the one-time code and activate. Codes expire after 15 minutes, permit five attempts, and allow a new code after one minute with a maximum of three per hour. Successful activation atomically changes APPROVED to ACTIVE and removes the hash. The original account remains a consumer account.

Live phone testing requires a reachable HTTPS client origin rather than a localhost link on another device. Until production configuration and testing, do not expose the API publicly. Provider delivery receipts/retries, account lifecycle reconciliation, full security audit integration, event authorization and production multi-domain Clerk SSO validation remain later work.

## 4. Checks

```bash
npm run format:check
npm run lint
npm run typecheck
npm run build
npm run test:integration
# Explicitly set TEST_DATABASE_URL to a separate migrated test database.
npm run test:organizers
```

The tests use locally signed synthetic JWTs with the real Clerk backend SDK; they contain no live Clerk credentials and do not access the mini PC. See the batch manifest for the isolated PostgreSQL migration/identity checks and limitations. Generated Prisma source and dependencies are excluded from delivery and generated locally.

## Saved events — Batch 20

The additive SavedEvent migration creates a composite primary key on the local identity and event UUIDs. The current Clerk session is verified with the existing middleware; caller-supplied identity, role or organization claims do not determine ownership. No new credentials or environment variables are required.

- `GET /api/v1/events/saved` returns the signed-in consumer's currently visible public event records.
- `POST /api/v1/events/:id/save` idempotently saves a publicly visible event and returns its public record.
- `POST /api/v1/events/:id/unsave` idempotently removes only the caller's favorite, including if the event is no longer visible.

The same publication and Central 3 AM archive cutoff predicates govern Explore and Saved. Archived, moderated-out and inactive-organization listings are excluded without deleting events or their saved associations; a listing restored before cutoff can reappear. Explicit unsave deletes only the current account's association. A concurrent modification can return 409; reload and retry.

Apply the committed migration with `npm run db:deploy` from the designated development machine, then regenerate/build. Run `npm run test:events` using a separate migrated TEST_DATABASE_URL to verify favorites, public visibility, and permissions.

## Event analytics — Batch 21

The additive migration creates EventEngagement and DailyActiveUser. It backfills extant Batch 20 favorites at their original timestamps; previous unsaves, untracked views and ticket clicks cannot be recovered. A new save action is recorded atomically with creating a favorite; duplicate saves never inflate totals. Views and ticket click requests are best-effort, deduplicated by UUID and only accepted for publicly visible events (ticket clicks require an upcoming external listing). Public and staff event responses do not contain private management metrics.

`POST /api/v1/events/:id/engagement` accepts only a request UUID and VIEW or TICKET_CLICK; no identity or device identifier is collected. `POST /api/v1/events/activity` requires a verified Clerk bearer and deduplicates the local identity per Central day. `GET /api/v1/events/admin/analytics?days=7|14` is platform-admin-only, returns complete Central civil-day rows including days with zero activity. New accounts count first local identity creation, not Clerk registrations. Management event responses include all-time metrics scoped to the authorized event/organization, even after archiving. Explicit unsave removes only the favorite, not the historical engagement action.

Engagement is directional telemetry, not a financial or fraud-resistant metric; the bounded process-local IP limit is a baseline, and distributed abuse protection, retention policy and trusted proxy configuration need production review. No ticket sales or revenue are inferred. Use the existing `npm run test:events` command with a separate migrated TEST_DATABASE_URL.

## Complimentary event promotions — Batch 22

The additive EventPromotion migration stores each authorized complimentary placement (grant version, plan, activation/expiration timestamps, administrator, reason, and any revocation actor/reason). Previous requested plans are **not** activated or billed.

- Any organizer or platform-owned event may request an existing promotion plan in its event form. The request is separate from the actual grant.
- `POST /api/v1/events/admin/:id/promotion` requires a verified platform administrator, current event version, action `GRANT` or `REVOKE`, and a nonempty reason. Grants require a published, eligible listing and a non-standard requested plan; concurrent or stale decisions cannot grant priority twice. No request accepts an amount or activation timestamp from the caller.
- Grants are complimentary: 24/72/168 hours for the category plans or 24 hours for homepage priority, capped at the event end. A shortened event end permanently shortens a grant; a category change, cancellation or moderation removing publication revokes it. Expiration is derived at read time, no scheduler required. An inactive organization's events are excluded from public eligibility.
- Public event projections expose only active placement and its window; no grant reason, actor or internal promotion identifiers. Admin and owner management projections expose the latest grant status and window, not private reasons. Historical rows remain in PostgreSQL. Staff see the public projection only.
- The approved mobile UI limits the enlarged treatment to two matching promotions per feed, rotating every minute. Normal date/locality/search/category filters remain in force; non-featured promoted events remain in the standard list. Organizer checkout and automatic paid activation are deferred to Stripe in Batch 24. No money is charged or collected in this batch.

Apply the committed migration with `npm run db:deploy`, regenerate, and build. Run `npm run test:events` with a separate migrated TEST_DATABASE_URL for authorization, lifecycle and concurrency checks.

## Location services — Batch 23

Set the optional private `GEOAPIFY_API_KEY` in the server's existing `.env`.
The admin and active organization owner location search endpoints are authenticated
POST requests (`/api/v1/events/admin/location-search` and
`/api/v1/events/organizations/:organizationId/location-search`) with an address
and city. Staff and ordinary consumers cannot spend geocoding credits.
Search uses Louisiana street-address matches; city centroids are not assigned as
event locations. Suggestions require explicit selection. The process-local
quota guard and upstream timeout bound individual requests; review distributed
and daily quota controls before production. Missing or unavailable Geoapify does
not prevent manual addresses or publication. Coordinates are optional pairs
stored in the existing Event fields; no migration or automatic backfill is needed.

## Managed event covers — Batch 23A (Cloudflare R2)

Keep credentials in the server's untracked `.env`; add all six settings together:

- `R2_ACCOUNT_ID`: Cloudflare account ID (not the S3 endpoint URL).
- `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`: R2 S3 access credentials, scoped to both event-image buckets with object read/write access.
- `R2_PRIVATE_BUCKET`: private bucket name (public access disabled).
- `R2_PUBLIC_BUCKET`: separate public bucket name.
- `R2_PUBLIC_BASE_URL`: HTTPS origin serving the public bucket, no path. An enabled r2.dev URL is for development only; production requires a custom domain.

Do not use the Cloudflare management API token value as the S3 secret. Do not expose R2 credentials to any frontend or commit them to Git. With no R2 settings, external HTTPS links continue to work; partial configuration fails startup. Existing event rows remain valid. From the designated development machine run `npm ci`, `npm run db:validate`, `npm run db:deploy`, `npm run db:generate`, `npm run build`, then restart the API.

Image uploads use an authenticated, scope-checked POST to `/api/v1/events/admin/images` or `/api/v1/events/organizations/:organizationId/images` with the raw file and `Content-Type: application/octet-stream`. Supported files are single-frame JPEG, PNG, and WebP, up to 10 MiB and 24 megapixels. The server checks the content, strips metadata and writes three WebP variants (up to 320, 800, and 1600 pixels on the longest edge; no enlargement). HEIC, SVG, animated images and arbitrary documents are not supported. GET on the corresponding `/images/:imageId` route returns an authenticated thumbnail preview; no private object URLs are sent to the browser. Only a staged image from the same uploader/scope, or an existing image attached to that event, can be used. Staged IDs are attachable for 24 hours. Uploaded covers use `imageId` and a null `imageUrl`; external links use a null `imageId` and HTTPS `imageUrl`.

Publish copies optimized derivatives into a unique public prefix, then commits the event and its image URLs. Known rejected/conflicting writes clean up their attempted public copy. Explicit cancellation, unpublishing, rejection or replacement removes prior managed public objects on a best-effort basis; private derivatives and history remain. Archived or inactive organization listings are hidden from discovery, but previously shared public image URLs may remain accessible. Public caches may also retain a deleted object briefly. External linked images are not managed by R2. Do not upload confidential images as public event covers.

Before production, implement orphan reconciliation/retention (including abandoned stages, replaced private covers, archived/disabled organization assets and ambiguous database/storage failures), monitoring/alerts and distributed quotas. Do not configure blanket time-based expiry on the private image prefix: published and draft events depend on these derivatives for future moderation and preview. The process-local upload and decoder concurrency limit, per-minute and per-user daily limits are development/single-process controls.

With a separate migrated `TEST_DATABASE_URL`, run `npm run test:event-images` and `npm run test:events`. Image tests use actual Sharp decoding and PostgreSQL with an isolated in-memory object storage substitute; the configured live R2 credentials and bucket access must be verified by uploading, saving a draft, publishing, and loading discovery on the development machine.

## Promotion controls — Batch 23B

The platform administrator can grant any existing paid-plan placement as a complimentary promotion on an eligible published event, independent of the organizer's requested plan. Modify terminates the previous grant and records a new audited grant in the same versioned transaction. A custom duration of 1–168 whole hours is optional; default duration follows the selected plan. Every grant remains capped at the event end. Revocation preserves history.

For local testing only, set `PROMOTIONS_DEV_MODE=true` in the server's existing `.env` with `NODE_ENV=development` and loopback HOST (127.0.0.1 or ::1). Production, test, and non-loopback configuration reject the enabled flag. An approved organizer's first publication or changed non-standard request activates a development-only placement; selecting standard removes an active development placement. An ordinary edit does not renew a previously granted or revoked promotion. To test a previously selected plan after revocation, save a different selection first. In development mode a changed non-standard selection can replace an existing complimentary grant; in normal mode organizer requests never replace an administrator grant. All development grants are excluded from public placement when the flag is off, even if the database is reused. No Stripe payment or charge occurs.

Apply the additive migration before restarting. Existing complimentary grants are unchanged. Run `npm run test:events` and `npm run test:event-images` against a separately migrated test database.

## Marketing contact form (23C)

`POST /api/v1/contact` accepts JSON from configured Geaux337 origins. It validates
input, applies bounded process-local quotas, and sends plain-text messages
through the existing Resend transport. The visitor's address is the Reply-To,
never the From. General/press/partners/merch/event tips route to contact;
organizer help, account support and billing route to their configured aliases.
No provider key or recipient selection is exposed to the browser. HTTP 202
means Resend accepted the submission, not proof of inbox delivery.

In the existing private server .env, preserve RESEND_API_KEY and set
EMAIL_FROM_ADDRESS=noreply@mail.geaux337.com (the older EMAIL_FROM suggestion is
not the configuration field used by the server). Add the four recipient values
shown in .env.example and ensure http://localhost:3000 is in
CLERK_AUTHORIZED_PARTIES. No database migration is needed. Before public
deployment, configure proxy-aware edge request rate limiting and bot protection
with the real deployment topology; the application limiter is process-local.
