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
import { createEventRepository } from "../../src/modules/events/events.repository.js";
import { createEventService } from "../../src/modules/events/events.service.js";
import { createAutomationRepository } from "../../src/modules/events/imports/automation.repository.js";
import { createAutomationScheduler } from "../../src/modules/events/imports/automation.service.js";
import type { AutomationSettings } from "../../src/modules/events/imports/automation.types.js";
import { createWebIngestion } from "../../src/modules/events/imports/web-ingestion.service.js";
import { importCandidateSchema } from "../../src/modules/events/imports/imports.schemas.js";

const database = process.env.TEST_DATABASE_URL;

test(
  "scheduled ingestion, exact enrichment, publication gate, duplicate review, suppression and durable scheduler lease",
  { skip: !database },
  async () => {
    assert.ok(database);
    assert.notEqual(database, process.env.DATABASE_URL);
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database }),
    });
    const suffix = randomUUID();
    const admin = "automation_admin_" + suffix;
    const neighbor = "automation_neighbor_" + suffix;
    const users = { clerkUserId: { in: [admin, neighbor] } };
    const auth = createAuthService(createAuthRepository(prisma));
    const organizations = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [admin],
    });
    const repository = createAutomationRepository(prisma);
    const settings: AutomationSettings = {
      enabled: true,
      sourceIds: ["rocknbowl"],
      autoPublishSourceIds: ["rocknbowl"],
      intervalHours: 6,
      days: 30,
      actorSubject: admin,
    };
    let now = new Date("2026-12-28T16:00:00Z");
    function candidate(name: string, day: number) {
      return importCandidateSchema.parse({
        source: "LOCAL_LISTING",
        externalId: suffix + name,
        sourceUrl: "https://www.rocknbowl.com/events/" + suffix + name,
        title: name + " " + suffix,
        category: "MUSIC",
        city: "Lafayette",
        startsAt: `2027-01-${String(day).padStart(2, "0")}T01:00:00Z`,
        endsAt: `2027-01-${String(day).padStart(2, "0")}T03:00:00Z`,
        hostName: "Fixture host",
        venueName: "Fixture venue " + name + suffix,
        address: "100 Test Street",
        description: "Fixture description",
        ageInfo: "All ages",
        priceCents: 0,
        admissionMode: "NONE",
        imageUrl: "https://example.test/cover.jpg",
      });
    }
    const complete = candidate("complete", 2);
    const incomplete = {
      ...candidate("incomplete", 3),
      imageUrl: null,
      priceCents: null,
      admissionMode: "UNKNOWN" as const,
    };
    const discarded = { ...candidate("discarded", 4), imageUrl: null };
    const manual = candidate("manual", 5);
    let rows = [complete, incomplete, discarded];
    let authorized = true;
    let searches = 0;
    const webIngestion = createWebIngestion(
      "http://127.0.0.1:8765",
      "test-secret",
      async (url) => {
        if (String(url).endsWith("/v1/sources"))
          return Response.json({
            sources: [
              {
                id: "rocknbowl",
                name: "Test publisher",
                kind: "VENUE",
                url: "https://www.rocknbowl.com/lafayette",
                status: authorized ? "ENABLED" : "AUTHORIZATION_REQUIRED",
              },
            ],
          });
        searches++;
        return Response.json({ candidates: rows, skipped: 0 });
      },
    );
    const events = createEventService({
      auth,
      organizations,
      repository: createEventRepository(prisma),
      adminSubjects: [admin],
      clock: () => now,
      webIngestion,
      automation: { settings, repository },
      searchLocations: async ({ address, city }) => [
        { address, label: address, city, latitude: 30.2, longitude: -92 },
      ],
    });
    const app = createApp({
      authService: auth,
      eventService: events,
      databaseProbe: async () => true,
      verifySession: async (token) =>
        token === "test.admin.token"
          ? admin
          : token === "test.neighbor.token"
            ? neighbor
            : null,
      authorizedParties: [],
    }).listen(0, "127.0.0.1");
    await once(app, "listening");
    try {
      const address = app.address();
      assert.ok(address && typeof address === "object");
      const statusUrl = `http://127.0.0.1:${address.port}/api/v1/events/admin/imports/automation`;
      assert.equal((await fetch(statusUrl)).status, 401);
      assert.equal(
        (
          await fetch(statusUrl, {
            headers: { Authorization: "Bearer test.neighbor.token" },
          })
        ).status,
        403,
      );
      const status = await fetch(statusUrl, {
        headers: { Authorization: "Bearer test.admin.token" },
      });
      assert.equal(status.status, 200);
      assert.equal((await status.json()).enabled, true);
      const first = await events.automateSource("rocknbowl");
      assert.equal(first.created, 3);
      assert.equal(first.published, 1);
      assert.equal(first.review, 2);
      const published = await prisma.event.findFirstOrThrow({
        where: { title: complete.title },
      });
      assert.equal(published.status, "PUBLISHED");
      assert.equal(published.latitude, 30.2);
      const history = await prisma.eventStatusHistory.findMany({
        where: { eventId: published.id },
      });
      assert.ok(
        history.every(
          (row) => row.actorKind === "SYSTEM" && row.actorUserId === null,
        ),
      );
      const drop = await prisma.event.findFirstOrThrow({
        where: { title: discarded.title },
      });
      await events.deleteAdminDrafts(admin, {
        confirmed: true,
        reason: "Discard incomplete occurrence",
        events: [{ id: drop.id, version: drop.version }],
      });
      assert.ok(
        await prisma.eventImportSuppression.findUnique({
          where: { importKey: drop.importKey! },
        }),
      );
      const initialManual = (
        await events.createAdminImportDrafts(admin, [
          { ...manual, imageUrl: null },
        ])
      ).results[0];
      assert.ok(initialManual?.status === "CREATED");
      const enriched = {
        ...incomplete,
        imageUrl: "https://example.test/new.jpg",
        priceCents: 0,
        admissionMode: "NONE" as const,
      };
      const duplicate = {
        ...complete,
        externalId: suffix + "near",
        sourceUrl: "https://www.rocknbowl.com/events/" + suffix + "near",
        title: complete.title.toUpperCase(),
        startsAt: "2027-01-02T01:10:00Z",
      };
      rows = [complete, enriched, discarded, manual, duplicate];
      const second = await events.automateSource("rocknbowl");
      assert.equal(second.published, 1);
      assert.equal(second.enriched, 2);
      assert.equal(second.suppressed, 1);
      assert.equal(second.created, 0);
      assert.ok(second.duplicates >= 2);
      assert.equal(
        (
          await prisma.event.findUniqueOrThrow({
            where: { id: initialManual.eventId },
          })
        ).status,
        "DRAFT",
      );
      assert.equal(
        (
          await prisma.event.findFirstOrThrow({
            where: { title: incomplete.title },
          })
        ).status,
        "PUBLISHED",
      );
      const next = candidate("draft-only", 6);
      rows = [next];
      settings.autoPublishSourceIds = [];
      const draftOnly = await events.automateSource("rocknbowl");
      assert.equal(draftOnly.created, 1);
      assert.equal(draftOnly.published, 0);
      authorized = false;
      const before = searches;
      await assert.rejects(events.automateSource("rocknbowl"));
      assert.equal(searches, before);
      authorized = true;
      // Test isolated scheduler source key to avoid affecting other fixture runs.
      const leaseSource = "test-" + suffix;
      const leaseSettings = { ...settings, sourceIds: [leaseSource] };
      const lease = await repository.claim(leaseSource, now, 6);
      assert.ok(lease);
      assert.equal(await repository.claim(leaseSource, now, 6), null);
      await repository.finish(leaseSource, lease, now, second);
      let runs = 0;
      const scheduler = createAutomationScheduler({
        settings: leaseSettings,
        repository,
        clock: () => now,
        runSource: async () => {
          runs++;
          return first;
        },
      });
      await scheduler.tick();
      assert.equal(runs, 0);
      now = new Date(now.getTime() + 6 * 3600000);
      await Promise.all([scheduler.tick(), scheduler.tick()]);
      assert.equal(runs, 1);
      await scheduler.tick();
      assert.equal(runs, 1);
      scheduler.stop();
      assert.equal(
        (await repository.list()).find((r) => r.sourceId === leaseSource)
          ?.status,
        "COMPLETED",
      );
    } finally {
      await new Promise<void>((resolve) => app.close(() => resolve()));
      await prisma.eventStatusHistory.deleteMany({
        where: { event: { createdBy: users } },
      });
      await prisma.eventSchedule.deleteMany({
        where: { event: { createdBy: users } },
      });
      await prisma.event.deleteMany({ where: { createdBy: users } });
      await prisma.eventImportSuppression.deleteMany({
        where: { sourceUrl: { contains: suffix } },
      });
      await prisma.eventIngestionRun.deleteMany({
        where: { sourceId: "test-" + suffix },
      });
      await prisma.user.deleteMany({ where: users });
      await prisma.$disconnect();
    }
  },
);
