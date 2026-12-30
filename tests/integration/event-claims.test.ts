import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client.js";
import { createApp } from "../../src/app.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createAuthService } from "../../src/modules/auth/auth.service.js";
import { createOrganizerRepository } from "../../src/modules/organizers/organizers.repository.js";
import { createOrganizerService } from "../../src/modules/organizers/organizers.service.js";
import { createOrganizationRepository } from "../../src/modules/organizations/organizations.repository.js";
import { createOrganizationService } from "../../src/modules/organizations/organizations.service.js";
import { createClaimRepository } from "../../src/modules/events/claims/claims.repository.js";
import {
  createClaimService,
  type ClaimService,
} from "../../src/modules/events/claims/claims.service.js";
import { createEventRepository } from "../../src/modules/events/events.repository.js";
import { createEventService } from "../../src/modules/events/events.service.js";
import { createAutomationRepository } from "../../src/modules/events/imports/automation.repository.js";
import { createWebIngestion } from "../../src/modules/events/imports/web-ingestion.service.js";
import { importMetadata } from "../../src/modules/events/imports/imports.service.js";
import { importCandidateSchema } from "../../src/modules/events/imports/imports.schemas.js";

const database = process.env.TEST_DATABASE_URL;

test(
  "claim onboarding, review, verified venue bulk requests, atomic transfer and scraper protection",
  { skip: !database },
  async () => {
    assert.ok(database);
    assert.notEqual(database, process.env.DATABASE_URL);
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database }),
    });
    const suffix = randomUUID(),
      now = new Date();
    const subjects = {
      admin: "claim_admin_" + suffix,
      owner: "claim_owner_" + suffix,
      competitor: "claim_competitor_" + suffix,
      unverified: "claim_unverified_" + suffix,
    };
    const tokens = new Map(
      Object.entries(subjects).map(([role, subject]) => [
        "test." + role + ".signature",
        subject,
      ]),
    );
    const auth = createAuthService(createAuthRepository(prisma));
    let code = "";
    const organizers = createOrganizerService({
      repository: createOrganizerRepository(prisma),
      auth,
      adminSubjects: [subjects.admin],
      contacts: async (subject) => ({
        phone: subject === subjects.unverified ? null : "+13375550101",
        email: "example@example.test",
      }),
      notifications: {
        sms: async (_to, body) => {
          code = body.match(/using code (\d{6})/)?.[1] ?? "";
          return true;
        },
        email: async () => true,
      },
      activationSecret: "local-test-only-claim-secret",
      clientUrl: "http://localhost:3001",
      onActivated: async (subject) => {
        await claims.finalize(subject);
      },
    });
    const claims: ClaimService = createClaimService({
      repository: createClaimRepository(prisma),
      auth,
      organizers,
      adminSubjects: [subjects.admin],
      clock: () => now,
    });
    const organizations = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [subjects.admin],
    });
    const startsAt = new Date(now.getTime() + 86400000 * 5),
      endsAt = new Date(startsAt.getTime() + 7200000);
    const actor = await auth.ensureIdentity(subjects.admin);
    const fixture = (name: string, address = "100 Claim Test Street") =>
      importCandidateSchema.parse({
        source: "LOCAL_LISTING",
        externalId: suffix + name,
        sourceUrl: "https://www.rocknbowl.com/events/" + suffix + name,
        title: "Claim " + name + " " + suffix,
        category: "MUSIC",
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        city: "Lafayette",
        venueName: "Claim Venue " + suffix,
        address,
        hostName: "Original host",
        description: "Original event",
        priceCents: 0,
        admissionMode: "NONE",
        imageUrl: "https://example.test/cover.jpg",
        ageInfo: "All ages",
      });
    const row = fixture("primary"),
      second = fixture("second"),
      wrong = fixture("outside", "200 Other Street"),
      stale = fixture("stale");
    let incoming = [{ ...row, description: "Changed publisher description" }];
    const eventService = createEventService({
      repository: createEventRepository(prisma),
      auth,
      organizations,
      adminSubjects: [subjects.admin],
      clock: () => now,
      webIngestion: createWebIngestion(
        "http://127.0.0.1:8765",
        "test-secret",
        async (url) =>
          String(url).endsWith("/v1/sources")
            ? Response.json({
                sources: [
                  {
                    id: "rocknbowl",
                    name: "Fixture",
                    kind: "VENUE",
                    url: "https://www.rocknbowl.com/lafayette",
                    status: "ENABLED",
                  },
                ],
              })
            : Response.json({ candidates: incoming, skipped: 0 }),
      ),
      automation: {
        settings: {
          enabled: true,
          sourceIds: ["rocknbowl"],
          autoPublishSourceIds: ["rocknbowl"],
          intervalHours: 6,
          days: 30,
          actorSubject: subjects.admin,
        },
        repository: createAutomationRepository(prisma),
      },
    });
    const fixtureImage = await prisma.eventImage.create({
      data: { uploadedByUserId: actor.id, width: 100, height: 100, bytes: 100 },
    });
    const events = [];
    for (const candidate of [row, second, wrong, stale]) {
      events.push(
        await prisma.event.create({
          data: {
            ...importMetadata(candidate, now),
            createdByUserId: actor.id,
            hostName: "Original host",
            title: candidate.title,
            description: candidate.description,
            category: "MUSIC",
            status: "PUBLISHED",
            startsAt,
            endsAt,
            archiveAt: new Date(endsAt.getTime() + 86400000),
            venueName: candidate.venueName!,
            address: candidate.address!,
            city: "Lafayette",
            ageInfo: "All ages",
            ticketMode: "NONE",
            priceCents: 0,
            imageUrl: candidate.imageUrl,
            ...(candidate === row ? { imageId: fixtureImage.id } : {}),
            publishedAt: now,
            latitude: 30.2,
            longitude: -92,
            statusHistory: {
              create: {
                actorKind: "ADMIN",
                actorUserId: actor.id,
                status: "PUBLISHED",
                eventVersion: 0,
              },
            },
            schedule: { create: { startsAt, endsAt } },
          },
        }),
      );
    }
    const [primary, other, outside, staleEvent] = events;
    assert.ok(primary && other && outside && staleEvent);
    const consumer = await auth.ensureIdentity(subjects.competitor);
    await prisma.savedEvent.create({
      data: { userId: consumer.id, eventId: primary.id },
    });
    await prisma.eventEngagement.create({
      data: { eventId: primary.id, kind: "VIEW" },
    });
    const promotion = await prisma.eventPromotion.create({
      data: {
        eventId: primary.id,
        eventVersion: 0,
        plan: "CATEGORY_1D",
        startsAt: now,
        endsAt: new Date(now.getTime() + 86400000),
        grantedByUserId: actor.id,
        grantReason: "Fixture",
      },
    });
    const app = createApp({
      databaseProbe: async () => true,
      authService: auth,
      organizerService: organizers,
      organizationService: organizations,
      eventService,
      claimService: claims,
      verifySession: async (token) => tokens.get(token) ?? null,
      authorizedParties: [],
    }).listen(0, "127.0.0.1");
    await once(app, "listening");
    const address = app.address();
    assert.ok(address && typeof address === "object");
    const port = address.port;
    async function request(
      role: keyof typeof subjects | null,
      path: string,
      body?: object,
    ) {
      const response = await fetch(
        "http://127.0.0.1:" + port + "/api/v1/" + path,
        {
          method: body === undefined ? "GET" : "POST",
          headers: {
            ...(role
              ? { Authorization: "Bearer test." + role + ".signature" }
              : {}),
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        },
      );
      return { status: response.status, data: await response.json() };
    }
    const application = {
      organization: "Claim fixture",
      contact_email: "example@example.test",
      event_focus: "Live music",
      message: "Verification information",
      smsConsent: true,
    };
    const intent = {
      eventId: primary.id,
      relationship: "MANAGER",
      evidence: "Authorized venue manager with approval from event promoter",
      officialUrl: "https://example.test/venue",
      authorized: true,
      requestVenueVerification: true,
      application,
    };
    const review = {
      decision: "APPROVE",
      reason: "Verified via direct contact",
      verifyVenue: true,
    };
    try {
      const initial = await request(null, "events/" + primary.id);
      assert.equal(initial.data.event.claimable, true);
      assert.equal("importKey" in initial.data.event, false);
      assert.equal("organizationId" in initial.data.event, false);
      assert.equal((await request(null, "event-claims", intent)).status, 401);
      assert.equal((await request("owner", "event-claims/admin")).status, 403);
      assert.equal(
        (
          await request("owner", "event-claims", {
            ...intent,
            organizationId: randomUUID(),
          })
        ).status,
        400,
      );
      assert.equal(
        (await request("unverified", "event-claims", intent)).status,
        403,
      );
      assert.equal(
        (
          await request("owner", "event-claims", {
            ...intent,
            eventId: randomUUID(),
          })
        ).status,
        404,
      );
      const submitted = await request("owner", "event-claims", intent);
      assert.equal(submitted.status, 200, JSON.stringify(submitted.data));
      const claim = submitted.data.claims[0];
      assert.equal(claim.status, "PENDING");
      assert.equal(claim.application.status, "PENDING");
      assert.equal(
        (await request("owner", "event-claims", intent)).status,
        409,
      );
      const competing = await request("competitor", "event-claims", intent);
      assert.equal(competing.status, 200);
      const otherClaim = competing.data.claims[0];
      assert.equal(
        (await request("competitor", "event-claims/mine")).data.claims.length,
        1,
      );
      assert.equal(
        (
          await request(
            "competitor",
            "event-claims/admin/" + claim.id + "/review",
            review,
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await request(
            "admin",
            "event-claims/admin/" + claim.id + "/review",
            review,
          )
        ).data.claim.status,
        "APPROVED",
      );
      assert.equal(
        (
          await request(
            "admin",
            "event-claims/admin/" + otherClaim.id + "/review",
            review,
          )
        ).status,
        409,
      );
      assert.equal(
        (await prisma.event.findUniqueOrThrow({ where: { id: primary.id } }))
          .organizationId,
        null,
      );
      assert.equal(
        (await request("owner", "event-claims/finalize", {})).data.transferred,
        0,
      );
      assert.equal(
        (
          await request(
            "admin",
            "organizers/admin/" + claim.application.id + "/approve",
            {},
          )
        ).status,
        200,
      );
      assert.match(code, /^\d{6}$/);
      assert.equal(
        (await request("competitor", "organizers/activate", { code })).status,
        403,
      );
      const activation = await request("owner", "organizers/activate", {
        code,
      });
      assert.equal(activation.status, 200, JSON.stringify(activation.data));
      const transferred = await prisma.event.findUniqueOrThrow({
        where: { id: primary.id },
      });
      assert.ok(transferred.organizationId);
      assert.equal(transferred.id, primary.id);
      assert.equal(transferred.version, 1);
      assert.equal(transferred.createdByUserId, actor.id);
      assert.equal(transferred.importKey, primary.importKey);
      assert.equal(
        transferred.publishedAt?.getTime(),
        primary.publishedAt?.getTime(),
      );
      assert.equal(
        (
          await prisma.eventImage.findUniqueOrThrow({
            where: { id: fixtureImage.id },
          })
        ).organizationId,
        transferred.organizationId,
      );
      assert.equal(
        await prisma.savedEvent.count({ where: { eventId: primary.id } }),
        1,
      );
      assert.equal(
        await prisma.eventEngagement.count({ where: { eventId: primary.id } }),
        1,
      );
      assert.equal(
        await prisma.eventPromotion.count({
          where: { id: promotion.id, eventId: primary.id },
        }),
        1,
      );
      assert.equal(
        await prisma.eventSchedule.count({ where: { eventId: primary.id } }),
        1,
      );
      assert.equal(
        (await request(null, "events/" + primary.id)).data.event.claimable,
        false,
      );
      const after = await request("owner", "event-claims/mine");
      assert.equal(after.data.claims[0].status, "TRANSFERRED");
      assert.deepEqual(
        after.data.claims[0].history.map((h: { status: string }) => h.status),
        ["PENDING", "APPROVED", "TRANSFERRED"],
      );
      assert.equal(
        (await request("owner", "event-claims/finalize", {})).data.transferred,
        0,
      );
      const venues = await request("owner", "event-claims/venues");
      assert.equal(venues.status, 200);
      assert.equal(venues.data.venues.length, 1);
      const venueId = venues.data.venues[0].id;
      assert.equal(
        (
          await request(
            "competitor",
            "event-claims/venues/" + venueId + "/events",
          )
        ).status,
        404,
      );
      const candidates = await request(
        "owner",
        "event-claims/venues/" + venueId + "/events",
      );
      assert.ok(
        candidates.data.events.some(
          (event: { id: string }) => event.id === other.id,
        ),
      );
      assert.ok(
        !candidates.data.events.some(
          (event: { id: string }) => event.id === outside.id,
        ),
      );
      const bulk = {
        venueId,
        eventIds: [other.id, outside.id],
        relationship: "MANAGER",
        evidence: "Verified documents specific to the selected events",
        officialUrl: "https://example.test/venue",
        authorized: true,
      };
      assert.equal(
        (await request("owner", "event-claims/bulk", bulk)).status,
        409,
      );
      const bulkResult = await request("owner", "event-claims/bulk", {
        ...bulk,
        eventIds: [other.id, staleEvent.id],
      });
      assert.equal(bulkResult.status, 200, JSON.stringify(bulkResult.data));
      const bulkClaim = bulkResult.data.claims.find(
        (c: { eventId: string }) => c.eventId === other.id,
      );
      const staleClaim = bulkResult.data.claims.find(
        (c: { eventId: string }) => c.eventId === staleEvent.id,
      );
      await prisma.event.update({
        where: { id: staleEvent.id },
        data: { version: { increment: 1 } },
      });
      assert.equal(
        (
          await request(
            "admin",
            "event-claims/admin/" + staleClaim.id + "/review",
            { ...review, verifyVenue: false },
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await request(
            "admin",
            "event-claims/admin/" + bulkClaim.id + "/review",
            { ...review, verifyVenue: false },
          )
        ).data.claim.status,
        "TRANSFERRED",
      );
      assert.equal(
        (await prisma.event.findUniqueOrThrow({ where: { id: other.id } }))
          .organizationId,
        transferred.organizationId,
      );
      assert.equal(
        (
          await request(
            "admin",
            "event-claims/admin/" + otherClaim.id + "/review",
            {
              decision: "REJECT",
              reason: "Another claim was verified",
              verifyVenue: false,
            },
          )
        ).status,
        200,
      );
      const summary = await eventService.automateSource("rocknbowl");
      assert.equal(summary.created, 0);
      assert.equal(summary.enriched, 0);
      assert.equal(summary.duplicates, 1);
      assert.equal(
        (await prisma.event.findUniqueOrThrow({ where: { id: primary.id } }))
          .description,
        "Original event",
      );
      assert.equal(
        (
          await request("admin", "events/admin/imports/update", {
            id: primary.id,
            version: 1,
            candidate: incoming[0],
            mode: "REPLACE",
            confirmed: true,
          })
        ).status,
        409,
      );
      // A claimant cannot access another organization's verified venue or approve claims.
      assert.equal(
        (
          await request("competitor", "event-claims/bulk", {
            ...bulk,
            eventIds: [outside.id],
          })
        ).status,
        403,
      );
      incoming = [];
    } finally {
      await new Promise<void>((resolve) => app.close(() => resolve()));
      const ids = events.map((event) => event.id);
      await prisma.eventClaimAudit.deleteMany({
        where: { claim: { eventId: { in: ids } } },
      });
      await prisma.eventClaim.deleteMany({ where: { eventId: { in: ids } } });
      await prisma.savedEvent.deleteMany({ where: { eventId: { in: ids } } });
      await prisma.eventEngagement.deleteMany({
        where: { eventId: { in: ids } },
      });
      await prisma.eventPromotion.deleteMany({
        where: { eventId: { in: ids } },
      });
      await prisma.eventSchedule.deleteMany({
        where: { eventId: { in: ids } },
      });
      await prisma.eventStatusHistory.deleteMany({
        where: { eventId: { in: ids } },
      });
      await prisma.event.deleteMany({ where: { id: { in: ids } } });
      await prisma.eventImage.deleteMany({ where: { id: fixtureImage.id } });
      const users = { clerkUserId: { in: Object.values(subjects) } };
      await prisma.verifiedEventVenue.deleteMany({
        where: { organization: { application: { user: users } } },
      });
      await prisma.organizationMembership.deleteMany({
        where: { user: users },
      });
      await prisma.organization.deleteMany({
        where: { application: { user: users } },
      });
      await prisma.organizerApplication.deleteMany({ where: { user: users } });
      await prisma.user.deleteMany({ where: users });
      await prisma.$disconnect();
    }
  },
);
