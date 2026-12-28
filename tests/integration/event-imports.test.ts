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
import {
  importCandidateSchema,
  importDraftsSchema,
  localImportPreviewSchema,
} from "../../src/modules/events/imports/imports.schemas.js";
import {
  importDraftContent,
  importMetadata,
  missingImportFacts,
} from "../../src/modules/events/imports/imports.service.js";
import { createTicketmasterDiscovery } from "../../src/modules/events/imports/ticketmaster.service.js";

const now = new Date("2026-12-28T15:00:00Z");
const city = "Lafayette";
const candidate = (externalId: string) =>
  importCandidateSchema.parse({
    source: "LOCAL_LISTING",
    externalId,
    sourceUrl: "https://example.test/events/" + externalId,
    title: "Import test " + externalId,
    city,
    category: "MUSIC",
    startsAt: "2027-01-02T19:00:00-06:00",
    endsAt: "2027-01-02T21:00:00-06:00",
    venueName: "Test venue",
    address: "100 Test Street",
    hostName: "Test organizer",
    description: "A fictional event for testing.",
    ageInfo: "All ages",
    priceCents: 0,
  });

test("import input is strict, stable per source occurrence, and draft mapping never copies cover art or publishes", () => {
  const row = candidate("one");
  const key = importMetadata(row, now).importKey;
  assert.equal(
    key,
    importMetadata(
      { ...row, title: "New title" },
      new Date(now.getTime() + 1000),
    ).importKey,
  );
  assert.notEqual(key, importMetadata(candidate("two"), now).importKey);
  assert.equal(importDraftContent(row).intent, "DRAFT");
  assert.equal(importDraftContent(row).imageUrl, null);
  const unknown = {
    ...row,
    priceCents: null,
    endsAt: null,
    hostName: null,
    ageInfo: null,
  };
  assert.ok(missingImportFacts(unknown).includes("Admission price"));
  assert.equal(importDraftContent(unknown).endsAt, null);
  assert.equal(importDraftContent(unknown).ageInfo, "Not confirmed");
  assert.equal(
    importDraftsSchema.safeParse({
      candidates: [{ ...row, intent: "PUBLISH" }],
    }).success,
    false,
  );
  assert.equal(
    importCandidateSchema.safeParse({
      ...row,
      sourceUrl: "https://user:pass@example.test",
    }).success,
    false,
  );
  assert.equal(
    importCandidateSchema.safeParse({ ...row, sourceUrl: "not a URL" }).success,
    false,
  );
  assert.equal(
    importCandidateSchema.safeParse({ ...row, endsAt: "2026-01-01T00:00:00Z" })
      .success,
    false,
  );
  assert.equal(
    localImportPreviewSchema.safeParse({
      candidates: [{ ...row, source: "TICKETMASTER" }],
    }).success,
    false,
  );
});

test("Ticketmaster discovery uses a fixed HTTPS endpoint and skips cancelled, unknown-time, non-Louisiana and test listings", async () => {
  const listing = {
    id: "provider-one",
    name: "Test concert",
    url: "https://www.ticketmaster.com/event/123",
    dates: {
      start: { dateTime: "2027-01-02T01:00:00Z" },
      status: { code: "onsale" },
    },
    classifications: [{ primary: true, segment: { name: "Music" } }],
    _embedded: {
      venues: [
        {
          name: "Test venue",
          city: { name: city },
          state: { stateCode: "LA" },
          country: { countryCode: "US" },
          address: { line1: "100 Test St" },
          location: { latitude: "30.2", longitude: "-92.0" },
        },
      ],
    },
    images: [{ url: "https://example.test/protected-cover.jpg" }],
  };
  const search = createTicketmasterDiscovery(
    "test-only-key",
    async (url, options) => {
      const target = new URL(String(url));
      assert.equal(target.origin, "https://app.ticketmaster.com");
      assert.equal(target.pathname, "/discovery/v2/events.json");
      assert.equal(target.searchParams.get("radius"), "50");
      assert.equal(target.searchParams.get("stateCode"), "LA");
      assert.equal(target.searchParams.get("apikey"), "test-only-key");
      assert.equal(options?.redirect, "error");
      return Response.json({
        page: { number: 0, totalPages: 2 },
        _embedded: {
          events: [
            listing,
            listing,
            {
              ...listing,
              id: "cancelled",
              dates: { ...listing.dates, status: { code: "cancelled" } },
            },
            {
              ...listing,
              id: "unknown-time",
              dates: {
                ...listing.dates,
                start: {
                  dateTime: listing.dates.start.dateTime,
                  timeTBA: true,
                },
              },
            },
            {
              ...listing,
              id: "other-state",
              _embedded: {
                venues: [
                  {
                    ...listing._embedded.venues[0],
                    state: { stateCode: "TX" },
                  },
                ],
              },
            },
            { ...listing, id: "test", test: true },
          ],
        },
      });
    },
  );
  const result = await search({ radiusMiles: 50, days: 30, page: 0 }, now);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.skipped, 5);
  assert.equal(result.nextPage, 1);
  const row = result.candidates[0]!;
  assert.equal(row.category, "MUSIC");
  assert.equal(row.endsAt, null);
  assert.equal(row.priceCents, null);
  assert.equal(row.latitude, 30.2);
  assert.equal(importDraftContent(row).imageUrl, null);
  assert.equal(importDraftContent(row).ticketMode, "EXTERNAL");
});

const database = process.env.TEST_DATABASE_URL;
test(
  "admin-only external import, durable deduplication and explicit publication into the public event API",
  { skip: !database },
  async () => {
    assert.ok(database);
    assert.notEqual(
      database,
      process.env.DATABASE_URL,
      "Use a separate test database",
    );
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database }),
    });
    const suffix = randomUUID();
    const admin = "import_admin_" + suffix;
    const neighbor = "import_neighbor_" + suffix;
    const auth = createAuthService(createAuthRepository(prisma));
    const organizations = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [admin],
    });
    let providerCalls = 0;
    const events = createEventService({
      auth,
      organizations,
      repository: createEventRepository(prisma),
      adminSubjects: [admin],
      clock: () => now,
      discoverImports: async () => {
        providerCalls++;
        return { candidates: [], nextPage: null, skipped: 0 };
      },
    });
    const server = createApp({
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
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}/api/v1/events`;
    async function http(
      path: string,
      method = "GET",
      body?: object,
      actor: "admin" | "neighbor" | null = "admin",
    ) {
      const response = await fetch(base + path, {
        method,
        headers: {
          ...(actor ? { Authorization: `Bearer test.${actor}.token` } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, body: await response.json() };
    }
    const row = candidate(suffix);
    try {
      assert.equal(
        (await http("/admin/imports/discover", "POST", {}, null)).status,
        401,
      );
      assert.equal(
        (await http("/admin/imports/discover", "POST", {}, "neighbor")).status,
        403,
      );
      assert.equal(providerCalls, 0);
      assert.equal(
        (await http("/admin/imports/discover", "POST", {})).status,
        200,
      );
      assert.equal(providerCalls, 1);
      assert.equal(
        (
          await http(
            "/admin/imports/drafts",
            "POST",
            { candidates: [row] },
            "neighbor",
          )
        ).status,
        403,
      );
      const preview = await http("/admin/imports/preview", "POST", {
        candidates: [row],
      });
      assert.equal(preview.body.rows[0].match, null);
      const created = await http("/admin/imports/drafts", "POST", {
        candidates: [row],
      });
      assert.equal(created.status, 200);
      assert.equal(created.body.results[0].status, "CREATED");
      const id: string = created.body.results[0].eventId;
      const detail = await http("/admin/" + id);
      assert.equal(detail.body.event.status, "DRAFT");
      assert.equal(detail.body.event.importSourceUrl, row.sourceUrl);
      assert.equal((await http("/" + id, "GET", undefined, null)).status, 404);
      const retry = await http("/admin/imports/drafts", "POST", {
        candidates: [{ ...row, title: "Source changed" }],
      });
      assert.equal(retry.body.results[0].eventId, id);
      assert.equal(retry.body.results[0].status, "IMPORTED");
      const duplicate = await http("/admin/imports/drafts", "POST", {
        candidates: [{ ...row, externalId: suffix + "-other" }],
      });
      assert.equal(duplicate.body.results[0].status, "DUPLICATE");
      assert.equal(
        (
          await http("/admin/" + id + "/moderate", "POST", {
            version: 0,
            action: "PUBLISH",
            reason: "Try bypass",
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await http("/admin/" + id + "/duplicate", "POST", {
            version: 0,
            requestId: randomUUID(),
          })
        ).status,
        409,
      );
      const input = {
        ...importDraftContent(row),
        hostName: row.hostName,
        version: 0,
        intent: "PUBLISH",
      };
      assert.equal((await http("/admin/" + id, "PATCH", input)).status, 409);
      const published = await http("/admin/" + id, "PATCH", {
        ...input,
        importReviewConfirmed: true,
      });
      assert.equal(published.status, 200);
      assert.ok(published.body.event.importReviewedAt);
      const publicDetail = await http("/" + id, "GET", undefined, null);
      assert.equal(publicDetail.status, 200);
      assert.equal(publicDetail.body.event.websiteUrl, row.sourceUrl);
      assert.equal(publicDetail.body.event.importSourceUrl, undefined);
      assert.equal(publicDetail.body.event.importReviewedAt, undefined);
      const feed = await http(
        "/?search=" + encodeURIComponent(row.title),
        "GET",
        undefined,
        null,
      );
      assert.equal(feed.status, 200);
      assert.ok(
        feed.body.events.some((value: { id: string }) => value.id === id),
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      const users = { clerkUserId: { in: [admin, neighbor] } };
      await prisma.eventStatusHistory.deleteMany({
        where: { event: { createdBy: users } },
      });
      await prisma.eventSchedule.deleteMany({
        where: { event: { createdBy: users } },
      });
      await prisma.event.deleteMany({ where: { createdBy: users } });
      await prisma.user.deleteMany({ where: users });
      await prisma.$disconnect();
    }
  },
);
