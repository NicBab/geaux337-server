# Batch 25D — Production Stripe and server startup

## Apply to the existing repositories

Extract each matching patch ZIP at its repository root, after committing your existing changes.
Requires Batch 25C payment administration and Batch 25B.12 ticketing/table sorting.
Do not overwrite your .env, local database, event date utilities, or frontend search changes.
No actual Stripe credentials are included.

In the development server repository, with the local database backed up and DATABASE_URL pointing to that development database:

```sh
npm ci
npm run db:deploy
npm run build
npm run dev
```

Keep the development Stripe configuration unchanged (STRIPE_PAYMENT_MODE defaults to test).
Verify the admin and organizer builds. Production uses its own database and configuration.

## Recommended production topology

- Render paid web service: geaux337-server; api.geaux337.com.
- Render managed PostgreSQL in the same region as the API; private/internal database URL.
- Vercel Next.js projects: geaux337.com, app.geaux337.com, organizer.geaux337.com, admin.geaux337.com.
- Existing Cloudflare R2 with an HTTPS custom image domain.
- Existing Clerk production instance/keys, Twilio production messaging and Geoapify as applicable.
- Mini PC: keep its ingestion Scheduled Task running; production requires a separately verified private network path to that service. Start with ingestion/automation disabled in the cloud until that path and production administrator identity are configured. Manual event creation remains available.

Back up the mini PC database before any migration; plan and validate event data transfer and Clerk identity mapping before exposing the live API. Do not copy development Stripe secrets, test Clerk IDs or fictional SMS settings into production. Do not open PostgreSQL or the Python service to the public Internet.

## Render service commands

Build: `npm ci --include=dev && npm run build`

Pre-deploy (after selecting the correct production database): `npm run db:deploy`

Start: `npm run start:production`

Health check: `/api/v1/health`

Set HOST=0.0.0.0; let the host provide PORT. Node 22.12+ in the 22 series or Node 24 is supported. The start script sets NODE_ENV=production and runs the compiled server, not a dev watcher. Configure production secrets in the hosting dashboard, not source control. Use the existing .env.example as a variable reference.

Example non-secret production settings (domain names proposed):

```dotenv
NODE_ENV=production
HOST=0.0.0.0
CLERK_ENABLED=true
CLIENT_URL=https://app.geaux337.com
CLERK_AUTHORIZED_PARTIES=https://geaux337.com,https://app.geaux337.com,https://organizer.geaux337.com,https://admin.geaux337.com
PROMOTIONS_DEV_MODE=false
STRIPE_PAYMENT_MODE=live
STRIPE_PROMOTIONS_ENABLED=false
STRIPE_ORGANIZER_URL=https://organizer.geaux337.com
EVENT_AUTOMATION_ENABLED=false
```

Supply DATABASE_URL, production Clerk key pair and issuer, production platform admin Clerk user ID(s), a unique ORGANIZER_ACTIVATION_SECRET, and applicable R2/Twilio/Geoapify credentials. For all four frontends set NEXT_PUBLIC_API_URL=https://api.geaux337.com, production Clerk keys, and appropriate NEXT_PUBLIC_*_URL values using the repository's .env.example. Omit DEV_TEST_SMS_PHONE and remove local-only service URLs.

## Activate Stripe only after API and frontend are reachable

In Novaris > Geaux337 (not MotoDesk, not a sandbox), complete Stripe live account activation and verify payouts. Obtain the live secret key (sk_live_...). Use the Stripe live dashboard to create an HTTPS webhook endpoint:

`https://api.geaux337.com/api/v1/webhooks/stripe/promotions`

Select these events:

- checkout.session.completed
- checkout.session.expired
- checkout.session.async_payment_succeeded
- charge.updated
- charge.refunded
- refund.created
- refund.updated
- refund.failed
- charge.dispute.created
- charge.dispute.updated
- charge.dispute.closed

Store the live key in STRIPE_SECRET_KEY and the specific endpoint signing secret in STRIPE_WEBHOOK_SECRET (whsec_...). Do not use the Stripe CLI signing secret. This integration uses hosted Checkout; no new browser-side Stripe key is required. When the live environment is ready, change STRIPE_PROMOTIONS_ENABLED=true and deploy. This permits real charges. A disabled checkout also disables provider reconciliation/webhooks, so do not routinely toggle it off with live orders in flight without an operational reconciliation plan.

With an approved organizer/Event, confirm one intentional authorized live promotion purchase, one fulfilled order, correct category placement, admin and organizer payment history, webhook success and audit log. If testing refunds, confirm explicitly before initiating because real funds are involved. Keep native ticketing and merchandise checkout out of scope.

## Validation performed

- Prisma migrations applied to fresh temporary isolated PostgreSQL.
- Server npm run build and npm run lint.
- Six targeted test cases: both modes of checkout authorization/idempotency/recovery, both modes of payment administration and audit, SDK signature verification, production environment guard.
- Admin and organizer TypeScript (tsc --noEmit) after restoring 25B.12 baseline.
- No external Stripe calls, real charges, live Clerk, browser or hosting deployment verification.
- Existing pg concurrent-query deprecation warning remains; not a failure in these checks.
