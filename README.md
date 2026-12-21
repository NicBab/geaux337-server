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
