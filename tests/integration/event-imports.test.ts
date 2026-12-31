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
import {
  enrichLocalListing,
  createLocalListingEnricher,
} from "../../src/modules/events/imports/local-listings.service.js";
import { createPublicHtmlReader } from "../../src/platform/public-https.js";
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

test("import input is strict, stable per source occurrence, and draft mapping retains supplied cover and never publishes", () => {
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
  assert.equal(importDraftContent(unknown).priceCents, null);
  assert.equal(importDraftContent(unknown).ticketMode, "UNKNOWN");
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
  assert.equal(
    importDraftContent(row).imageUrl,
    "https://example.test/protected-cover.jpg",
  );
  assert.equal(importDraftContent(row).ticketMode, "EXTERNAL");
  assert.equal(importDraftContent(row).priceCents, null);
});

test("approved source metadata extracts matched artwork and explicit door price, never unrelated page prices", async () => {
  const row = { ...candidate("door"), priceCents: null };
  const markup = (data: object) =>
    '<script type="application/ld+json">' + JSON.stringify(data) + "</script>";
  const item = {
    "@type": "MusicEvent",
    name: row.title,
    startDate: row.startsAt,
    image: "/flyer.jpg",
    description: "Live music. $15 at the door.",
  };
  const result = enrichLocalListing(row, markup(item));
  assert.equal(result.imageUrl, "https://example.test/flyer.jpg");
  assert.equal(result.priceCents, 1500);
  assert.equal(result.admissionMode, "AT_DOOR");
  assert.equal(result.ticketUrl, null);
  assert.deepEqual(
    enrichLocalListing(row, markup({ ...item, name: "Unrelated event" })),
    row,
  );
  assert.deepEqual(
    enrichLocalListing(
      row,
      markup({ ...item, startDate: "2027-01-02T02:00:00Z" }),
    ),
    row,
  );
  assert.deepEqual(enrichLocalListing(row, markup([item, item])), row);
  const unknown = enrichLocalListing(
    row,
    markup({ ...item, description: "Music and drinks" }),
  );
  assert.equal(unknown.priceCents, null);
  assert.equal(unknown.admissionMode, "UNKNOWN");
  assert.equal(
    enrichLocalListing(
      row,
      markup({ ...item, description: "$15 at the door and $25 at the door" }),
    ).priceCents,
    null,
  );
  assert.equal(
    enrichLocalListing(
      row,
      markup({ ...item, description: "", isAccessibleForFree: true }),
    ).priceCents,
    0,
  );
  assert.equal(
    enrichLocalListing(
      row,
      markup({
        ...item,
        description: "",
        offers: {
          price: "12.50",
          priceCurrency: "USD",
          url: "https://example.test/buy",
        },
      }),
    ).admissionMode,
    "EXTERNAL",
  );
  let calls = 0;
  const batch = createLocalListingEnricher(async () => {
    calls++;
    return markup(item);
  });
  await batch([row, row]);
  assert.equal(calls, 1);
  const guarded = createPublicHtmlReader(["facebook.com", "127.0.0.1"]);
  assert.equal(await guarded("https://facebook.com/events/1"), null);
  assert.equal(await guarded("https://unapproved.example/event"), null);
  assert.equal(await guarded("https://127.0.0.1:444/event"), null);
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
        candidates: [
          {
            ...row,
            externalId: suffix + "-other",
            sourceUrl: "https://other.test/events/" + suffix,
          },
        ],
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
      const unknown = { ...candidate(suffix + "-repair"), priceCents: null };
      const unknownCreated = await http("/admin/imports/drafts", "POST", {
        candidates: [unknown],
      });
      assert.equal(
        unknownCreated.body.results[0].status,
        "CREATED",
        JSON.stringify(unknownCreated),
      );
      const repairId = unknownCreated.body.results[0].eventId;
      const changed = {
        ...unknown,
        externalId: suffix + "-new-scraper-key",
        imageUrl: "https://example.test/cover.jpg",
        priceCents: 1500,
        admissionMode: "AT_DOOR",
      };
      const matched = await http("/admin/imports/preview", "POST", {
        candidates: [changed],
      });
      assert.ok(
        matched.body.rows[0].match,
        JSON.stringify({
          matched,
          unknownCreated,
          unknown,
          persisted: await prisma.event.findUnique({
            where: { id: repairId },
            select: {
              title: true,
              city: true,
              startsAt: true,
              importSourceUrl: true,
              importKey: true,
              importReviewedAt: true,
              status: true,
            },
          }),
        }),
      );
      assert.equal(matched.body.rows[0].match.enrichable, true);
      const repaired = await http("/admin/imports/drafts", "POST", {
        candidates: [changed],
      });
      assert.equal(repaired.body.results[0].status, "ENRICHED");
      assert.equal(repaired.body.results[0].eventId, repairId);
      const repairedDetail = await http("/admin/" + repairId);
      assert.equal(repairedDetail.body.event.priceCents, 1500);
      assert.equal(repairedDetail.body.event.ticketMode, "AT_DOOR");
      assert.equal(repairedDetail.body.event.imageUrl, changed.imageUrl);
      const noOverwrite = await http("/admin/imports/drafts", "POST", {
        candidates: [
          {
            ...changed,
            priceCents: 2500,
            imageUrl: "https://example.test/other.jpg",
          },
        ],
      });
      assert.equal(noOverwrite.body.results[0].status, "IMPORTED");
      assert.equal(
        (await http("/admin/" + repairId)).body.event.priceCents,
        1500,
      );
      const repairedPublication = await http("/admin/" + repairId, "PATCH", {
        ...importDraftContent(importCandidateSchema.parse(changed)),
        hostName: unknown.hostName,
        version: repairedDetail.body.event.version,
        intent: "PUBLISH",
        importReviewConfirmed: true,
      });
      assert.equal(repairedPublication.status, 200);
      const publishedRepair = await http(
        "/" + repairId,
        "GET",
        undefined,
        null,
      );
      assert.equal(publishedRepair.body.event.priceCents, 1500);
      assert.equal(publishedRepair.body.event.ticketMode, "AT_DOOR");
      assert.equal(publishedRepair.body.event.imageUrl, changed.imageUrl);
      const complete = {
        ...candidate(suffix + "-bulk"),
        imageUrl: "https://example.test/bulk-cover.jpg",
        priceCents: 2200,
        admissionMode: "AT_DOOR",
      };
      const batch = await http("/admin/imports/drafts", "POST", {
        candidates: [complete],
      });
      const bulk = batch.body.results[0];
      assert.equal(bulk.status, "CREATED");
      assert.equal(bulk.publishVersion, 0);
      const entries = [{ id: bulk.eventId, version: bulk.publishVersion }];
      assert.equal(
        (
          await http(
            "/admin/imports/publish",
            "POST",
            { confirmed: true, events: entries },
            "neighbor",
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await http("/admin/imports/publish", "POST", {
            confirmed: false,
            events: entries,
          })
        ).status,
        400,
      );
      const stale = await events.publishAdminImports(admin, [
        { id: bulk.eventId, version: 1 },
      ]);
      assert.equal(stale.results[0]?.status, "FAILED");
      const batchPublish = await http("/admin/imports/publish", "POST", {
        confirmed: true,
        events: entries,
      });
      assert.equal(batchPublish.body.results[0].status, "PUBLISHED");
      assert.equal(
        (await http("/" + bulk.eventId, "GET", undefined, null)).body.event
          .priceCents,
        2200,
      );
      assert.equal(
        (await http("/" + bulk.eventId, "GET", undefined, null)).body.event
          .imageUrl,
        complete.imageUrl,
      );
      const missing = await events.publishAdminImports(admin, [
        { id, version: 0 },
      ]);
      assert.equal(missing.results[0]?.status, "FAILED");
      const schedule = [
        {
          startsAt: "2027-01-02T14:00:00-06:00",
          endsAt: "2027-01-02T16:00:00-06:00",
        },
        {
          startsAt: "2027-01-02T19:00:00-06:00",
          endsAt: "2027-01-02T21:00:00-06:00",
        },
      ];
      const edit = await http("/admin/" + id, "PATCH", {
        ...importDraftContent(row),
        hostName: row.hostName,
        version: 0,
        intent: "DRAFT",
        schedule,
      });
      assert.equal(edit.status, 200, JSON.stringify(edit.body));
      assert.equal(edit.body.event.id, id);
      assert.equal(edit.body.event.schedule.length, 2);
      const input = {
        ...importDraftContent(row),
        schedule,
        hostName: row.hostName,
        version: edit.body.event.version,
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
      assert.equal(publicDetail.body.event.schedule.length, 2);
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

test(
  "explicit import replacement compares fields, preserves identity, rejects unsafe updates, and updates published events in place",
  { skip: !database },
  async () => {
    assert.ok(database);
    assert.notEqual(database, process.env.DATABASE_URL);
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database }),
    });
    const suffix = randomUUID();
    const admin = "replace_admin_" + suffix;
    const neighbor = "replace_neighbor_" + suffix;
    const auth = createAuthService(createAuthRepository(prisma));
    const organizations = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [admin],
    });
    const events = createEventService({
      auth,
      organizations,
      repository: createEventRepository(prisma),
      adminSubjects: [admin],
      clock: () => now,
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
    const base =
      "http://127.0.0.1:" + address.port + "/api/v1/events/admin/imports/";
    async function update(
      payload: object,
      actor: "admin" | "neighbor" = "admin",
    ) {
      const response = await fetch(base + "update", {
        method: "POST",
        headers: {
          Authorization: "Bearer test." + actor + ".token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      return { status: response.status, body: await response.json() };
    }
    const users = { clerkUserId: { in: [admin, neighbor] } };
    try {
      const initial = {
        ...candidate(suffix),
        description: "",
        imageUrl: null,
        priceCents: null,
        admissionMode: "UNKNOWN" as const,
      };
      const created = (await events.createAdminImportDrafts(admin, [initial]))
        .results[0];
      assert.ok(created?.status === "CREATED");
      const id = created.eventId;
      const newSource = {
        ...initial,
        externalId: suffix + "-new",
        sourceUrl: "https://new-source.test/listing/" + suffix,
        description: "Newly discovered description",
        imageUrl: "https://example.test/new-cover.jpg",
        priceCents: 1500,
        admissionMode: "AT_DOOR" as const,
      };
      const preview = (await events.previewAdminImports(admin, [newSource]))
        .rows[0]!;
      assert.equal(preview.match?.kind, "DUPLICATE");
      assert.ok(preview.match?.replacement);
      assert.ok(
        preview.match.replacement.enrich.some(
          (change) => change.label === "Cover image",
        ),
      );
      assert.ok(
        preview.match.replacement.enrich.some(
          (change) => change.label === "Description",
        ),
      );
      const payload = {
        id,
        version: preview.match.replacement.version,
        candidate: newSource,
        mode: "ENRICH",
        confirmed: true,
      };
      assert.equal((await update(payload, "neighbor")).status, 403);
      assert.equal(
        (await update({ ...payload, confirmed: false })).status,
        400,
      );
      assert.equal(
        (await update({ ...payload, id: randomUUID() })).status,
        409,
      );
      assert.equal((await update(payload)).status, 200);
      const enriched = await prisma.event.findUniqueOrThrow({ where: { id } });
      assert.equal(enriched.description, newSource.description);
      assert.equal(enriched.priceCents, 1500);
      assert.equal(enriched.ticketMode, "AT_DOOR");
      assert.equal(enriched.imageUrl, newSource.imageUrl);
      assert.equal(enriched.status, "DRAFT");
      assert.equal((await update(payload)).status, 409);
      const replacement = {
        ...newSource,
        description: "Updated full description",
        imageUrl: "https://example.test/replacement.jpg",
        priceCents: null,
        admissionMode: "UNKNOWN" as const,
      };
      const preview2 = (await events.previewAdminImports(admin, [replacement]))
        .rows[0]!.match?.replacement;
      assert.ok(preview2);
      assert.equal(preview2.enrich.length, 0);
      assert.ok(
        preview2.replace.some((change) => change.label === "Cover image"),
      );
      assert.equal(
        (
          await update({
            ...payload,
            version: preview2.version,
            candidate: replacement,
            mode: "REPLACE",
          })
        ).status,
        200,
      );
      const replaced = await prisma.event.findUniqueOrThrow({ where: { id } });
      assert.equal(replaced.description, replacement.description);
      assert.equal(replaced.imageUrl, replacement.imageUrl);
      assert.equal(replaced.priceCents, 1500);
      assert.equal(replaced.importSourceUrl, initial.sourceUrl);
      assert.equal(replaced.id, id);
      assert.equal(
        await prisma.event.count({ where: { title: initial.title } }),
        1,
      );
      const published = await events.publishAdminImports(admin, [
        { id, version: replaced.version },
      ]);
      assert.equal(published.results[0]?.status, "PUBLISHED");
      const liveCandidate = {
        ...replacement,
        imageUrl: "https://example.test/live-cover.jpg",
      };
      const livePreview = (
        await events.previewAdminImports(admin, [liveCandidate])
      ).rows[0]!.match?.replacement;
      assert.ok(livePreview?.published);
      assert.equal(
        (
          await update({
            ...payload,
            version: livePreview.version,
            candidate: liveCandidate,
            mode: "REPLACE",
          })
        ).status,
        200,
      );
      const live = await prisma.event.findUniqueOrThrow({ where: { id } });
      assert.equal(live.status, "PUBLISHED");
      assert.equal(live.imageUrl, liveCandidate.imageUrl);
      assert.ok(live.publishedAt);
      assert.equal(live.priceCents, 1500);
      assert.equal(
        await prisma.eventStatusHistory.count({
          where: { eventId: id, reason: { contains: "administrator review" } },
        }),
        3,
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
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

test("import geocoding accepts exact premises, deduplicates venue requests, preserves pins, and rejects ambiguity or provider failure", async () => {
  const { createImportLocationResolver } =
    await import("../../src/modules/events/imports/import-location.service.js");
  const { createGeoapifyLocationSearch } =
    await import("../../src/platform/geocoding.js");
  let calls = 0;
  const response = {
    formatted: "905 Jefferson Street, Lafayette, LA",
    street: "Jefferson Street",
    housenumber: "905",
    city: "Lafayette",
    state_code: "LA",
    country_code: "us",
    result_type: "building",
    lat: 30.22,
    lon: -92.03,
  };
  // Synthetic provider data; these coordinates are not a real venue verification.
  const search = createGeoapifyLocationSearch("test-key", async (url) => {
    calls++;
    const text = new URL(String(url)).searchParams.get("text") ?? "";
    if (text.startsWith("999")) throw new Error("provider unavailable");
    if (text.startsWith("906")) return Response.json({ results: [response] });
    if (text.startsWith("907"))
      return Response.json({
        results: [
          { ...response, housenumber: "907" },
          { ...response, housenumber: "907", lat: 30.23 },
        ],
      });
    return Response.json({
      results: [
        response,
        { ...response, result_type: "street" },
        { ...response, city: "Broussard" },
      ],
    });
  });
  const resolver = createImportLocationResolver(search);
  const row = {
    ...candidate("geo"),
    address: "905 Jefferson St, Lafayette, LA 70501",
  };
  const rows = await resolver.resolveMany([
    row,
    { ...row, address: "905 Jefferson Street" },
    { ...row, address: "906 Jefferson St" },
    { ...row, address: "907 Jefferson St" },
    { ...row, address: "999 Jefferson St" },
    { ...row, latitude: 30.1, longitude: -92.1 },
    { ...row, address: "Jefferson Street" },
  ]);
  assert.equal(calls, 4);
  assert.equal(rows[0]?.latitude, 30.22);
  assert.equal(rows[0]?.address, row.address);
  assert.equal(rows[1]?.longitude, -92.03);
  assert.equal(rows[2]?.latitude, null);
  assert.equal(rows[3]?.latitude, null);
  assert.equal(rows[4]?.latitude, null);
  assert.equal(rows[5]?.latitude, 30.1);
  assert.equal(rows[6]?.latitude, null);
});

test(
  "automatic import pin persistence and authorized missing-pin repair protect existing coordinates and versions",
  { skip: !database },
  async () => {
    assert.ok(database);
    assert.notEqual(database, process.env.DATABASE_URL);
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database }),
    });
    const suffix = randomUUID();
    const admin = "mapping_admin_" + suffix;
    const neighbor = "mapping_neighbor_" + suffix;
    const users = { clerkUserId: { in: [admin, neighbor] } };
    const auth = createAuthService(createAuthRepository(prisma));
    const organizations = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [admin],
    });
    let available = false;
    const events = createEventService({
      auth,
      organizations,
      repository: createEventRepository(prisma),
      adminSubjects: [admin],
      clock: () => now,
      searchLocations: async ({ address, city }) =>
        available && address === "100 Test Street"
          ? [
              {
                address: "100 Test St",
                label: "Test address",
                city,
                latitude: 30.2,
                longitude: -92.0,
              },
            ]
          : [],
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
    async function map(
      body: object,
      actor: "admin" | "neighbor" | null = "admin",
    ) {
      const response = await fetch(
        `http://127.0.0.1:${address && typeof address === "object" ? address.port : 0}/api/v1/events/admin/imports/map-missing`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(actor ? { Authorization: `Bearer test.${actor}.token` } : {}),
          },
          body: JSON.stringify(body),
        },
      );
      return { status: response.status, body: await response.json() };
    }
    const rows = ["old", "live", "unresolved", "stale", "pinned"].map(
      (key) => ({
        ...candidate(suffix + key),
        imageUrl: "https://example.test/cover.jpg",
      }),
    );
    rows[2]!.address = "101 Unknown Street";
    rows[4] = { ...rows[4]!, latitude: 30.11, longitude: -92.11 };
    try {
      const created = await events.createAdminImportDrafts(admin, rows);
      const entries = created.results.map((result) => {
        assert.ok(result.status === "CREATED");
        return { id: result.eventId, version: 0 };
      });
      const published = await events.publishAdminImports(admin, [entries[1]!]);
      assert.equal(published.results[0]?.status, "PUBLISHED");
      const live = await prisma.event.findUniqueOrThrow({
        where: { id: entries[1]!.id },
      });
      entries[1]!.version = live.version;
      available = true;
      const body = {
        events: entries.map((entry, index) =>
          index === 3 ? { ...entry, version: 99 } : entry,
        ),
      };
      assert.equal((await map(body, null)).status, 401);
      assert.equal((await map(body, "neighbor")).status, 403);
      assert.equal(
        (await map({ events: [entries[0], entries[0]] })).status,
        400,
      );
      const result = await map(body);
      assert.equal(result.status, 200);
      assert.deepEqual(
        result.body.results.map((row: { status: string }) => row.status),
        ["MAPPED", "MAPPED", "UNRESOLVED", "SKIPPED", "SKIPPED"],
      );
      const repaired = await prisma.event.findUniqueOrThrow({
        where: { id: entries[0]!.id },
      });
      assert.equal(repaired.latitude, 30.2);
      assert.equal(repaired.version, 1);
      assert.equal(repaired.address, rows[0]!.address);
      const repairedLive = await prisma.event.findUniqueOrThrow({
        where: { id: entries[1]!.id },
      });
      assert.equal(repairedLive.status, "PUBLISHED");
      assert.equal(repairedLive.longitude, -92);
      assert.equal(
        (
          await prisma.event.findUniqueOrThrow({
            where: { id: entries[4]!.id },
          })
        ).latitude,
        30.11,
      );
      const upcoming = candidate(suffix + "new");
      const preview = (await events.previewAdminImports(admin, [upcoming]))
        .rows[0]!;
      assert.equal(preview.candidate.latitude, 30.2);
      const automatic = (
        await events.createAdminImportDrafts(admin, [upcoming])
      ).results[0];
      assert.ok(automatic?.status === "CREATED");
      assert.equal(
        (
          await prisma.event.findUniqueOrThrow({
            where: { id: automatic.eventId },
          })
        ).latitude,
        30.2,
      );
      const retry = await map(body);
      assert.equal(retry.body.results[0].status, "SKIPPED");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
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
