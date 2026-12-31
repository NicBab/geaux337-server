# Geaux337 Batch 25B — Stripe promotional checkout (sandbox)

This is a local developer test integration, NOT a live-payment release. No real payment may be collected by this batch. Existing free and complimentary promotions are unaffected. A signed Stripe webhook followed by server-side retrieval confirms payment; the organizer's return URL cannot activate a promotion. Prices are server-owned, in USD, using Checkout inline price data (no Dashboard Product setup needed).

## Apply

Stop the local Geaux337 server and organizer/admin development servers. Apply each ZIP from its repository root, preserving the existing .env files and unrelated source. Back up PostgreSQL before deploying the additive migration; use your development database, not the production database.

Mac, geaux337-server:

```sh
npm ci
npm run db:deploy
npm run build
```

Mac, any terminal: install Stripe CLI if necessary, then sign in and select the **Geaux337** sandbox belonging to Novaris Technologies (do not use MotoDesk).

```sh
brew install stripe/stripe-cli/stripe
stripe login
stripe listen --events checkout.session.completed,checkout.session.expired,checkout.session.async_payment_succeeded --forward-to http://127.0.0.1:5001/api/v1/webhooks/stripe/promotions
```

Leave the listener running. Use the webhook signing secret it prints locally (different from the Dashboard webhook secret). Edit geaux337-server/.env, preserving the existing test secret key:

```dotenv
STRIPE_PROMOTIONS_ENABLED=true
PROMOTIONS_DEV_MODE=false
STRIPE_ORGANIZER_URL=http://localhost:3002
# Set STRIPE_WEBHOOK_SECRET to the actual whsec_ value from Stripe CLI.
```

Set STRIPE_WEBHOOK_SECRET to the actual secret; never commit it. Existing NODE_ENV must be development and HOST 127.0.0.1 (or ::1). Clerk must be configured. The feature flag defaults false, so no keys are required for ordinary operation. Production configuration rejects enabling the feature. Don't change other services or ports.

From geaux337-server run npm run dev; ensure health is connected and Stripe sandbox promotions enabled. From geaux337-organizer run npm run dev, optionally run geaux337-admin in its existing terminal. No changes are required on the mini PC ingestion service.

## Smoke test

1. Open a published organizer-owned event with no active promotion, with its end date in the future. If a prior development/complimentary grant is still active, use a different event or revoke the grant via admin.
2. Select a paid plan in the event editor and click Test checkout. Test checkout is only enabled for an eligible published event. Saving an event remains independent of payment.
3. On Stripe's hosted checkout use card 4242 4242 4242 4242 with a future expiry and any valid test CVC/postal code. Never use a real card here.
4. Verify the CLI reports success for checkout.session.completed and the organizer returns to the event. Click Refresh status if processing has not finished; a verified sandbox grant appears. Confirm the consumer placement locally. Do not expect this test grant to display in production.
5. Refresh/replay the webhook (Stripe test tooling), confirm no duplicate grant or second payment. A cancelled checkout stays pending until resumed or expired. A grant ends at the earlier of event end or plan duration. A completed payment whose event lost eligibility goes to REVIEW_REQUIRED instead of silently publishing or replacing a promotion.

## Remaining scope and limitations

This batch purposely forbids live keys, production checkout and live webhooks. Stripe sandbox grants have developmentOnly=true and a unique checkout record; only the explicit sandbox feature toggle displays them. Existing development promotion simulation cannot be enabled simultaneously. No new production secret is necessary. The provider's test session is supported for one hour; if an interrupted session creation has no known Stripe session ID and cannot be recovered with the same idempotency key, the record remains pending rather than risk double charging. Inspect the Stripe dashboard and ledger manually in this situation (do not manually mark payments successful). The next batch should add admin transaction/reconciliation controls, explicit cancellation/expiry recovery, refund/dispute handling and live configuration gating. No merchandise checkout or native ticketing changes.

Tested locally with actual SDK webhook signature verification, mocked Stripe session calls, and isolated PostgreSQL. No real Stripe session was created by the coding environment; run the smoke test above with your Geaux337 sandbox to verify provider credentials and webhook routing.
