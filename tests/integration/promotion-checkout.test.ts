import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import Stripe from "stripe";
import { PrismaClient } from "../../src/generated/prisma/client.js";
import { createApp } from "../../src/app.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createAuthService } from "../../src/modules/auth/auth.service.js";
import { createOrganizationRepository } from "../../src/modules/organizations/organizations.repository.js";
import { createOrganizationService } from "../../src/modules/organizations/organizations.service.js";
import { createEventService } from "../../src/modules/events/events.service.js";
import { createEventRepository } from "../../src/modules/events/events.repository.js";
import { createCheckoutRepository } from "../../src/modules/events/promotions/checkout.repository.js";
import { createCheckoutService } from "../../src/modules/events/promotions/checkout.service.js";
import {
  activePromotion,
  managementPromotion,
} from "../../src/modules/events/promotions/promotions.policy.js";
import {
  createStripeCheckout,
  type StripeCheckout,
  type StripeSession,
} from "../../src/platform/stripe.js";

const database = process.env.TEST_DATABASE_URL;
const secret = "whsec_test_only_fixture";
const stripe = new Stripe("sk_test_fixture");
const verifier = createStripeCheckout(
  "sk_test_fixture",
  secret,
  "http://localhost:3002",
);
function signedEvent(
  sessionId: string,
  livemode = false,
  type = "checkout.session.completed",
) {
  const payload = JSON.stringify({
    id: "evt_" + randomUUID(),
    object: "event",
    livemode,
    type,
    data: { object: { id: sessionId, object: "checkout.session" } },
  });
  return {
    payload,
    signature: stripe.webhooks.generateTestHeaderString({ payload, secret }),
  };
}
test("Stripe SDK verifies exact raw body and rejects modified payload", () => {
  const { payload, signature } = signedEvent("cs_test_fixture");
  assert.equal(
    verifier.verify(Buffer.from(payload), signature).sessionId,
    "cs_test_fixture",
  );
  assert.throws(() => verifier.verify(Buffer.from(payload + " "), signature));
});

for (const livemode of [false, true])
  test(
    `${livemode ? "live" : "sandbox"} payment ledger, authorization, reconciliation and idempotency`,
    { skip: !database },
    async () => {
      assert.ok(database);
      assert.notEqual(database, process.env.DATABASE_URL);
      const prisma = new PrismaClient({
        adapter: new PrismaPg({ connectionString: database }),
      });
      const suffix = randomUUID();
      const ownerSubject = "user_owner_" + suffix;
      const strangerSubject = "user_stranger_" + suffix;
      const staffSubject = "user_staff_" + suffix;
      const auth = createAuthService(createAuthRepository(prisma));
      const organizations = createOrganizationService({
        repository: createOrganizationRepository(prisma),
        auth,
        adminSubjects: [],
      });
      const owner = await auth.ensureIdentity(ownerSubject);
      const staff = await auth.ensureIdentity(staffSubject);
      const appRecord = await prisma.organizerApplication.create({
        data: {
          userId: owner.id,
          organization: suffix,
          contactEmail: "owner@example.test",
          eventFocus: "Music",
          message: "",
          verifiedPhone: "+13375550101",
          smsConsentAt: new Date(),
          status: "ACTIVE",
          approvedOrganization: {
            create: {
              name: suffix,
              contactEmail: "owner@example.test",
              memberships: {
                create: [
                  { userId: owner.id, role: "OWNER" },
                  { userId: staff.id, role: "STAFF" },
                ],
              },
            },
          },
        },
        include: { approvedOrganization: true },
      });
      assert.ok(appRecord.approvedOrganization);
      const org = appRecord.approvedOrganization.id;
      const category = await prisma.eventCategory.findFirstOrThrow();
      const now = new Date("2026-12-31T12:00:00Z");
      async function fixture() {
        return prisma.event.create({
          data: {
            organizationId: org,
            createdByUserId: owner.id,
            hostName: "Sandbox",
            title: "Test event " + suffix,
            category: category.id,
            city: "Lafayette",
            status: "PUBLISHED",
            publishedAt: now,
            description: "Sandbox test",
            venueName: "Test Venue",
            address: "Test address",
            startsAt: new Date("2027-01-08T10:00:00Z"),
            endsAt: new Date("2027-01-08T20:00:00Z"),
            archiveAt: new Date("2027-01-09T10:00:00Z"),
          },
        });
      }
      const row = await fixture();
      const sessions = new Map<string, StripeSession>();
      let createCalls = 0;
      const provider: StripeCheckout = {
        verify: verifier.verify,
        async create(input) {
          createCalls++;
          const id = "cs_test_" + input.orderId;
          const session: StripeSession = {
            id,
            url: "https://checkout.stripe.com/c/pay/" + id,
            livemode,
            mode: "payment",
            metadata: { promotionCheckoutId: input.orderId },
            client_reference_id: input.orderId,
            amount_total: input.amountCents,
            currency: "usd",
            status: "open",
            payment_status: "unpaid",
            payment_intent: null,
          };
          sessions.set(id, session);
          return session;
        },
        async retrieve(id) {
          const found = sessions.get(id);
          if (!found) throw new Error("Unknown sandbox session");
          return found;
        },
      };
      const repository = createCheckoutRepository(prisma, livemode);
      const checkoutService = createCheckoutService({
        repository,
        livemode,
        organizations,
        stripe: provider,
        clock: () => now,
      });
      const app = createApp({
        databaseProbe: async () => true,
        authService: auth,
        checkoutService,
        eventService: createEventService({
          auth,
          organizations,
          repository: createEventRepository(prisma, livemode),
          adminSubjects: [],
          clock: () => now,
          stripeTestPromotions: !livemode,
        }),
        verifySession: async (token) =>
          ({
            "test.owner.sig": ownerSubject,
            "test.stranger.sig": strangerSubject,
            "test.staff.sig": staffSubject,
          })[token] ?? null,
        authorizedParties: [],
      });
      const server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const base = "http://127.0.0.1:" + address.port + "/api/v1";
      const path = (id: string) =>
        "/events/organizations/" + org + "/" + id + "/promotion-checkout";
      const post = (
        id: string,
        token?: string,
        input: object = { plan: "CATEGORY_1D" },
      ) =>
        fetch(base + path(id), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: "Bearer " + token } : {}),
          },
          body: JSON.stringify(input),
        });
      const webhook = (
        sessionId: string,
        live = livemode,
        invalid = false,
        type?: string,
      ) => {
        const { payload, signature } = signedEvent(sessionId, live, type);
        return fetch(base + "/webhooks/stripe/promotions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Stripe-Signature": invalid ? "invalid" : signature,
          },
          body: payload,
        });
      };
      try {
        assert.equal((await post(row.id)).status, 401);
        assert.equal((await post(row.id, "test.stranger.sig")).status, 404);
        assert.equal((await post(row.id, "test.staff.sig")).status, 403);
        assert.equal(
          (
            await post(row.id, "test.owner.sig", {
              plan: "CATEGORY_1D",
              amountCents: 1,
            })
          ).status,
          400,
        );
        if (livemode) {
          const sandboxOrder = await createCheckoutRepository(
            prisma,
            false,
          ).reserve({
            eventId: row.id,
            organizationId: org,
            userId: owner.id,
            plan: "CATEGORY_1D",
            amountCents: 999,
            now,
            expiresAt: new Date(now.getTime() + 3600000),
          });
          assert.ok(sandboxOrder);
          assert.equal(await repository.find(sandboxOrder.id), null);
        }
        const first = await post(row.id, "test.owner.sig");
        assert.equal(first.status, 200);
        const firstBody = await first.json();
        const repeated = await post(row.id, "test.owner.sig");
        assert.equal(repeated.status, 200);
        assert.deepEqual(await repeated.json(), firstBody);
        assert.equal(createCalls, 1);
        assert.equal(
          (await post(row.id, "test.owner.sig", { plan: "HOMEPAGE_1D" }))
            .status,
          409,
        );
        const order = await prisma.eventPromotionCheckout.findFirstOrThrow({
          where: { eventId: row.id, livemode },
        });
        assert.equal(order.amountCents, 999);
        const sessionId = order.stripeSessionId;
        assert.ok(sessionId);
        assert.equal(
          await prisma.eventPromotion.count({ where: { eventId: row.id } }),
          0,
        );
        assert.equal((await webhook(sessionId, livemode, true)).status, 400);
        assert.equal((await webhook(sessionId, !livemode)).status, 400);
        assert.equal((await webhook(sessionId)).status, 200);
        assert.equal(
          await prisma.eventPromotion.count({ where: { eventId: row.id } }),
          0,
        );
        const session = sessions.get(sessionId);
        assert.ok(session);
        session.status = "complete";
        session.payment_status = "paid";
        session.payment_intent = "pi_test_" + order.id;
        session.amount_total = 1;
        assert.equal((await webhook(sessionId)).status, 409);
        session.amount_total = 999;
        const deliveries = await Promise.all([
          webhook(sessionId),
          webhook(sessionId),
        ]);
        assert.deepEqual(
          deliveries.map((response) => response.status),
          [200, 200],
        );
        const grant = await prisma.eventPromotion.findFirstOrThrow({
          where: { eventId: row.id },
        });
        assert.equal(
          await prisma.eventPromotion.count({ where: { eventId: row.id } }),
          1,
        );
        assert.equal(grant.checkoutId, order.id);
        const publicResponse = await fetch(base + "/events/" + row.id);
        assert.equal(publicResponse.status, 200);
        const publicBody = await publicResponse.json();
        assert.equal(publicBody.event.promotion.placement, "category");
        assert.equal(publicBody.event.promotion.startsAt, now.toISOString());
        assert.equal(publicBody.event.id, row.id);

        assert.equal(grant.endsAt.toISOString(), "2027-01-01T12:00:00.000Z");
        assert.equal(
          activePromotion(row, grant, now, true)?.placement ?? null,
          livemode ? "category" : null,
        );
        assert.equal(grant.developmentOnly, !livemode);
        assert.equal(order.livemode, livemode);
        assert.equal(
          activePromotion(row, grant, now, false, true)?.placement,
          "category",
        );
        assert.equal(
          managementPromotion(grant, true, now, false, true)?.source,
          livemode ? "STRIPE_LIVE" : "STRIPE_TEST",
        );
        assert.equal(
          activePromotion(row, grant, grant.endsAt, false, true),
          null,
        );
        assert.equal(
          (
            await prisma.eventPromotionCheckout.findUniqueOrThrow({
              where: { id: order.id },
            })
          ).status,
          "FULFILLED",
        );

        // An active paid grant cannot be purchased twice. A revoked grant
        // needs review before any new payable Stripe session can be created.
        await assert.rejects(
          checkoutService.start(ownerSubject, org, row.id, "CATEGORY_1D"),
          { status: 409 },
        );
        await prisma.eventPromotion.update({
          where: { id: grant.id },
          data: {
            revokedAt: now,
            revokedByUserId: owner.id,
            revocationReason: "Admin revoked",
          },
        });
        await assert.rejects(
          checkoutService.start(ownerSubject, org, row.id, "CATEGORY_1D"),
          { status: 409 },
        );
        assert.equal(createCalls, 1);
        assert.equal(
          activePromotion(row, { ...grant, revokedAt: now }, now, false, true),
          null,
        );
        assert.equal(
          (await (await fetch(base + "/events/" + row.id)).json()).event
            .promotion,
          null,
        );

        // If checkout completes but the webhook is delayed, an authenticated
        // status lookup retrieves the saved provider session and fulfills once.
        const recovery = await fixture();
        await checkoutService.start(
          ownerSubject,
          org,
          recovery.id,
          "CATEGORY_1D",
        );
        const recoveryOrder =
          await prisma.eventPromotionCheckout.findFirstOrThrow({
            where: { eventId: recovery.id },
          });
        assert.ok(recoveryOrder.stripeSessionId);
        const recoverySession = sessions.get(recoveryOrder.stripeSessionId);
        assert.ok(recoverySession);
        recoverySession.status = "complete";
        recoverySession.payment_status = "paid";
        recoverySession.payment_intent = "pi_test_" + recoveryOrder.id;
        const recovered = await fetch(base + path(recovery.id), {
          headers: { Authorization: "Bearer test.owner.sig" },
        });
        assert.equal(recovered.status, 200);
        const recoveredBody = await recovered.json();
        assert.equal(recoveredBody.order.status, "FULFILLED");
        assert.equal(recoveredBody.reconciled, true);
        assert.equal(recoveredBody.sandbox, !livemode);
        assert.equal((await webhook(recoverySession.id)).status, 200);
        assert.equal(
          await prisma.eventPromotion.count({
            where: { eventId: recovery.id },
          }),
          1,
        );
        const cancelled = await fixture();
        assert.equal(
          (await post(cancelled.id, "test.owner.sig", { plan: "HOMEPAGE_1D" }))
            .status,
          200,
        );
        const cancelledOrder =
          await prisma.eventPromotionCheckout.findFirstOrThrow({
            where: { eventId: cancelled.id },
          });
        assert.ok(cancelledOrder.stripeSessionId);
        const cancelledSession = sessions.get(cancelledOrder.stripeSessionId);
        assert.ok(cancelledSession);
        await prisma.event.update({
          where: { id: cancelled.id },
          data: { status: "CANCELLED" },
        });
        cancelledSession.status = "complete";
        cancelledSession.payment_status = "paid";
        cancelledSession.payment_intent = "pi_test_" + cancelledOrder.id;
        assert.equal((await webhook(cancelledSession.id)).status, 200);
        assert.equal(
          (
            await prisma.eventPromotionCheckout.findUniqueOrThrow({
              where: { id: cancelledOrder.id },
            })
          ).status,
          "REVIEW_REQUIRED",
        );
        assert.equal(
          await prisma.eventPromotion.count({
            where: { eventId: cancelled.id },
          }),
          0,
        );

        const expired = await fixture();
        assert.equal((await post(expired.id, "test.owner.sig")).status, 200);
        const expiredOrder =
          await prisma.eventPromotionCheckout.findFirstOrThrow({
            where: { eventId: expired.id },
          });
        assert.ok(expiredOrder.stripeSessionId);
        const expiredSession = sessions.get(expiredOrder.stripeSessionId);
        assert.ok(expiredSession);
        expiredSession.status = "expired";
        assert.equal(
          (
            await webhook(
              expiredSession.id,
              livemode,
              false,
              "checkout.session.expired",
            )
          ).status,
          200,
        );
        assert.equal(
          (
            await prisma.eventPromotionCheckout.findUniqueOrThrow({
              where: { id: expiredOrder.id },
            })
          ).status,
          "EXPIRED",
        );
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await prisma.eventPromotion.deleteMany({
          where: { event: { organizationId: org } },
        });
        await prisma.eventPromotionCheckout.deleteMany({
          where: { organizationId: org },
        });
        await prisma.event.deleteMany({ where: { organizationId: org } });
        await prisma.organizationMembership.deleteMany({
          where: { organizationId: org },
        });
        await prisma.organization.delete({ where: { id: org } });
        await prisma.organizerApplication.delete({
          where: { id: appRecord.id },
        });
        await prisma.user.deleteMany({
          where: {
            clerkUserId: { in: [ownerSubject, staffSubject, strangerSubject] },
          },
        });
        await prisma.$disconnect();
      }
    },
  );
