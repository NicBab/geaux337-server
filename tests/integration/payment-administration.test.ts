import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client.js";
import { createApp } from "../../src/app.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createAuthService } from "../../src/modules/auth/auth.service.js";
import { createOrganizationRepository } from "../../src/modules/organizations/organizations.repository.js";
import { createOrganizationService } from "../../src/modules/organizations/organizations.service.js";

import { createAuditRepository } from "../../src/modules/audit/audit.repository.js";
import { createAuditService } from "../../src/modules/audit/audit.service.js";
import { createPaymentRepository } from "../../src/modules/payments/payments.repository.js";
import { createPaymentService } from "../../src/modules/payments/payments.service.js";
import type {
  StripePayments,
  VerifiedPayment,
} from "../../src/platform/stripe-payments.js";
const database = process.env.TEST_DATABASE_URL;
for (const livemode of [false, true])
  test(
    `payment administration (${livemode ? "live" : "test"}): persisted ledger, tenant isolation, refunds and audit`,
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

      const adminSubject = "user_admin_" + suffix;
      const intent = "pi_test_" + suffix;
      const order = await prisma.eventPromotionCheckout.create({
        data: {
          eventId: row.id,
          organizationId: org,
          buyerUserId: owner.id,
          plan: "CATEGORY_1D",
          amountCents: 999,
          livemode,
          status: "FULFILLED",
          stripePaymentIntentId: intent,
          stripeSessionId: "cs_test_" + suffix,
          paidAt: now,
          expiresAt: new Date(now.getTime() + 3600000),
        },
      });
      const opposite = await prisma.eventPromotionCheckout.create({
        data: {
          eventId: row.id,
          organizationId: org,
          buyerUserId: owner.id,
          plan: "CATEGORY_1D",
          amountCents: 999,
          livemode: !livemode,
          status: "EXPIRED",
          expiresAt: now,
        },
      });
      assert.equal(
        await createPaymentRepository(prisma, livemode).find(opposite.id),
        null,
      );
      const promotion = await prisma.eventPromotion.create({
        data: {
          eventId: row.id,
          eventVersion: row.version,
          plan: "CATEGORY_1D",
          startsAt: now,
          endsAt: new Date(now.getTime() + 86400000),
          grantedByUserId: owner.id,
          grantReason: "test",
          developmentOnly: !livemode,
          checkoutId: order.id,
        },
      });
      let snapshot: VerifiedPayment = {
        id: intent,
        livemode,
        currency: "usd",
        amountCents: 999,
        feeCents: 59,
        refundedCents: 0,
        pendingRefundCents: 0,
        disputed: false,
        receiptUrl: null,
      };
      let refundCalls = 0;
      const stripe: StripePayments = {
        async retrieve(id) {
          assert.equal(id, intent);
          return snapshot;
        },
        async refund(input) {
          assert.equal(input.amountCents, 799);
          assert.equal(input.intentId, intent);
          refundCalls++;
          snapshot = {
            ...snapshot,
            refundedCents: 999,
            requestRefund: { id: "re_" + suffix, status: "succeeded" },
          };
          return snapshot.requestRefund!;
        },
      };
      const audit = createAuditService(createAuditRepository(prisma), [
        adminSubject,
      ]);
      let time = Date.now();
      const payments = createPaymentService({
        repository: createPaymentRepository(prisma, livemode),
        livemode,
        organizations,
        admins: [adminSubject],
        audit,
        stripe,
        clock: () => new Date(++time),
      });
      const app = createApp({
        databaseProbe: async () => true,
        authService: auth,
        organizationService: organizations,
        auditService: audit,
        paymentService: payments,
        verifySession: async (token) =>
          ({
            "test.admin.sig": adminSubject,
            "test.owner.sig": ownerSubject,
            "test.staff.sig": staffSubject,
            "test.stranger.sig": strangerSubject,
          })[token] ?? null,
        authorizedParties: [],
      });
      const server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const base = "http://127.0.0.1:" + address.port + "/api/v1";
      const request = (path: string, role?: string, body?: object) =>
        fetch(base + path, {
          method: body ? "POST" : "GET",
          headers: {
            ...(role ? { Authorization: "Bearer test." + role + ".sig" } : {}),
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      const refundPath = "/payments/admin/" + order.id + "/refund";
      try {
        assert.equal((await request("/payments/admin")).status, 401);
        assert.equal((await request("/payments/admin", "owner")).status, 403);
        assert.equal((await request("/audit/admin", "owner")).status, 403);
        const own = await (
          await request("/payments/mine?search=" + suffix, "owner")
        ).json();
        assert.equal(own.total, 1);
        assert.equal(own.sandbox, !livemode);
        assert.equal(own.records[0].id, order.id);
        assert.equal("stripePaymentIntentId" in own.records[0], false);
        for (const role of ["staff", "stranger"]) {
          const other = await (
            await request("/payments/mine?search=" + suffix, role)
          ).json();
          assert.equal(other.total, 0);
        }
        assert.equal(
          (await request("/payments/mine?export=true", "owner")).status,
          403,
        );
        assert.equal(
          (
            await request(refundPath, "owner", {
              reason: "Not authorized",
              confirm: true,
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await request(refundPath, "admin", {
              reason: "Missing confirmation",
            })
          ).status,
          400,
        );
        const reconciliation = await request(
          "/payments/admin/" + order.id + "/reconcile",
          "admin",
          {},
        );
        assert.equal(reconciliation.status, 200);
        const metrics = await (
          await request("/payments/admin?search=" + suffix, "admin")
        ).json();
        assert.equal(metrics.total, 1);
        assert.equal(metrics.metrics.grossCents, 999);
        assert.equal(metrics.metrics.feeCents, 59);
        assert.equal(metrics.metrics.netCents, 940);
        snapshot = { ...snapshot, refundedCents: 200 };
        await payments.byIntent(intent);
        assert.equal(
          (
            await prisma.eventPromotion.findUniqueOrThrow({
              where: { id: promotion.id },
            })
          ).revokedAt,
          null,
        );
        const partial = await (
          await request(
            "/payments/admin?status=PARTIAL&search=" + suffix,
            "admin",
          )
        ).json();
        assert.equal(partial.total, 1);
        const refunded = await request(refundPath, "admin", {
          reason: "Test refund remaining amount",
          confirm: true,
        });
        assert.equal(refunded.status, 200, await refunded.clone().text());
        assert.equal((await refunded.json()).payment.refundedCents, 999);
        assert.ok(
          (
            await prisma.eventPromotion.findUniqueOrThrow({
              where: { id: promotion.id },
            })
          ).revokedAt,
        );
        assert.equal(
          (
            await request(refundPath, "admin", {
              reason: "Retry same purchase",
              confirm: true,
            })
          ).status,
          200,
        );
        assert.equal(refundCalls, 1);
        const filtered = await (
          await request(
            "/payments/admin?status=REFUNDED&search=" +
              suffix +
              "&sort=amountCents&direction=asc",
            "admin",
          )
        ).json();
        assert.equal(filtered.total, 1);
        assert.equal(filtered.metrics.netCents, -59);
        // Generic HTTP audit is appended asynchronously after the response.
        let entries = await prisma.platformAuditEntry.findMany({
          where: { resource: order.id },
        });
        for (
          let i = 0;
          i < 20 && !entries.some((e) => e.action.startsWith("POST"));
          i++
        ) {
          await new Promise((r) => setTimeout(r, 25));
          entries = await prisma.platformAuditEntry.findMany({
            where: { resource: order.id },
          });
        }
        assert.ok(entries.some((e) => e.action === "Refund requested"));
        assert.ok(entries.some((e) => e.action === "Payment reconciled"));
        assert.ok(
          entries.some(
            (e) => e.action.startsWith("POST") && e.outcome === "denied",
          ),
        );
        const logs = await (
          await request("/audit/admin?search=" + order.id, "admin")
        ).json();
        assert.ok(logs.total >= 3);
      } finally {
        server.close();
        await once(server, "close");
        await prisma.$disconnect();
      }
    },
  );
