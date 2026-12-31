import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client.js";
import { createGeoapifyLocationSearch } from "../../src/platform/geocoding.js";
import { createApp } from "../../src/app.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createAuthService } from "../../src/modules/auth/auth.service.js";
import { createOrganizationRepository } from "../../src/modules/organizations/organizations.repository.js";
import { createOrganizationService } from "../../src/modules/organizations/organizations.service.js";
import { createEventSchema } from "../../src/modules/events/events.schemas.js";
import { createEventRepository } from "../../src/modules/events/events.repository.js";
import {
  createEventService,
  eventArchiveAt,
} from "../../src/modules/events/events.service.js";

const database = process.env.TEST_DATABASE_URL;

test("3am Central archive cutoff follows civil days, including spring and fall DST changes", () => {
  for (const [end, cutoff] of [
    ["2026-12-23T04:00:00Z", "2026-12-23T09:00:00.000Z"],
    ["2026-03-07T23:00:00Z", "2026-03-08T08:00:00.000Z"],
    ["2026-10-31T23:00:00Z", "2026-11-01T09:00:00.000Z"],
    ["2026-12-23T07:00:00Z", "2026-12-24T09:00:00.000Z"],
  ] as const) {
    assert.equal(eventArchiveAt(new Date(end)).toISOString(), cutoff);
  }
});

test(
  "event publication, moderation, visibility and tenant security",
  { skip: !database },
  async (t) => {
    assert.ok(database);
    assert.notEqual(
      database,
      process.env.DATABASE_URL,
      "Use a separate test database",
    );
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database }),
    });
    const suffix = randomUUID().replaceAll("-", "");
    const subjects = {
      owner: "user_owner_" + suffix,
      second: "user_second_" + suffix,
      staff: "user_staff_" + suffix,
      revoked: "user_revoked_" + suffix,
      neighbor: "user_neighbor_" + suffix,
      admin: "user_admin_" + suffix,
    };
    type Subject = keyof typeof subjects;
    const tokens = Object.fromEntries(
      Object.keys(subjects).map((subject, i) => [
        subject,
        `test.token${i}.signature`,
      ]),
    );
    const verify = async (token: string) => {
      const entry = Object.entries(tokens).find(
        ([, candidate]) => candidate === token,
      );
      return entry ? subjects[entry[0] as Subject] : null;
    };
    const auth = createAuthService(createAuthRepository(prisma));
    const organizations = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [subjects.admin],
    });
    let now = new Date("2026-12-22T16:00:00Z");
    let geocodingCalls = 0;
    const searchLocations = createGeoapifyLocationSearch(
      "test-only-key",
      async (url) => {
        geocodingCalls++;
        const target = new URL(String(url));
        assert.equal(target.origin, "https://api.geoapify.com");
        assert.equal(target.pathname, "/v1/geocode/autocomplete");
        assert.equal(target.searchParams.get("filter"), "countrycode:us");
        assert.equal(target.searchParams.get("apiKey"), "test-only-key");
        if (target.searchParams.get("text")?.startsWith("fail"))
          return new Response("", { status: 503 });
        const premise = {
          formatted: "100 Test St, Lafayette, Louisiana",
          street: "Test St",
          housenumber: "100",
          city: "Lafayette",
          state_code: "LA",
          country_code: "us",
          result_type: "building",
          lat: 30.2241,
          lon: -92.0198,
        };
        return Response.json({
          results: [
            premise,
            premise,
            { ...premise, result_type: "city" },
            { ...premise, city: "Baton Rouge" },
            { ...premise, lat: 999 },
          ],
        });
      },
    );
    const events = createEventService({
      searchLocations,
      repository: createEventRepository(prisma),
      organizations,
      auth,
      adminSubjects: [subjects.admin],
      clock: () => new Date(now),
    });
    const server = createApp({
      databaseProbe: async () => true,
      authService: auth,
      organizationService: organizations,
      eventService: events,
      verifySession: verify,
      authorizedParties: [
        "http://localhost:3001",
        "http://localhost:3002",
        "http://localhost:3003",
      ],
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}/api/v1/events`;

    async function http(
      subject: Subject | null,
      path = "",
      method = "GET",
      body?: object,
    ) {
      const response = await fetch(base + path, {
        method,
        headers: {
          ...(subject ? { Authorization: "Bearer " + tokens[subject] } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return {
        status: response.status,
        body: await response.json(),
        cache: response.headers.get("Cache-Control"),
      };
    }
    async function fixture(subject: Subject, name: string) {
      const owner = await auth.ensureIdentity(subjects[subject]);
      const application = await prisma.organizerApplication.create({
        data: {
          userId: owner.id,
          organization: name,
          contactEmail: "owner@example.test",
          eventFocus: "Art",
          message: "",
          verifiedPhone: "+13375550101",
          smsConsentAt: new Date(),
          status: "ACTIVE",
          activatedAt: new Date(),
          approvedOrganization: {
            create: {
              name,
              contactEmail: "owner@example.test",
              memberships: { create: { userId: owner.id, role: "OWNER" } },
            },
          },
        },
        include: { approvedOrganization: true },
      });
      assert.ok(application.approvedOrganization);
      return {
        id: application.approvedOrganization.id,
        applicationId: application.id,
        name,
      };
    }

    try {
      const first = await fixture("owner", "Art studio " + suffix);
      const second = await fixture("second", "Music venue " + suffix);
      const staff = await auth.ensureIdentity(subjects.staff);
      const revoked = await auth.ensureIdentity(subjects.revoked);
      await prisma.organizationMembership.createMany({
        data: [
          { organizationId: first.id, userId: staff.id, role: "STAFF" },
          { organizationId: second.id, userId: staff.id, role: "STAFF" },
          {
            organizationId: first.id,
            userId: revoked.id,
            role: "STAFF",
            revokedAt: new Date(),
          },
        ],
      });
      const firstPath = "/organizations/" + first.id;
      const secondPath = "/organizations/" + second.id;
      const draft = {
        title: "Draft class " + suffix,
        category: "ARTS",
        city: "Lafayette",
        intent: "DRAFT",
      };
      const published = {
        title: "Watercolor class " + suffix,
        description: "A local event.",
        category: "ARTS",
        startsAt: "2026-12-22T22:00:00Z",
        endsAt: "2026-12-23T04:00:00Z",
        venueName: "Studio",
        address: "Test venue address",
        city: "Lafayette",
        ageInfo: "All ages",
        ticketMode: "EXTERNAL",
        ticketUrl: "https://example.test/tickets",
        priceCents: 1250,
        websiteUrl: "https://example.test",
        imageUrl: "https://example.test/photo.jpg",
        requestedPromotionPlan: "CATEGORY_1D",
        intent: "PUBLISH",
      };
      const nativeDraft = {
        ...published,
        title: "Native class " + suffix,
        intent: "DRAFT",
        ticketMode: "NATIVE",
        ticketUrl: null,
        capacity: 8,
        maxPerOrder: 2,
      };
      let draftId = "";
      let publishedId = "";
      let publicVersion = 0;
      let nativeId = "";
      let secondId = "";
      let adminId = "";

      await t.test(
        "geocoding is manager-only, city-scoped and returns safe address matches",
        async () => {
          const path = firstPath + "/location-search";
          const input = { address: "100 Test", city: "Lafayette" };
          assert.equal((await http(null, path, "POST", input)).status, 401);
          for (const subject of [
            "neighbor",
            "second",
            "revoked",
            "admin",
          ] as const)
            assert.equal(
              (await http(subject, path, "POST", input)).status,
              404,
            );
          assert.equal((await http("staff", path, "POST", input)).status, 403);
          assert.equal(
            (await http("owner", "/admin/location-search", "POST", input))
              .status,
            403,
          );
          assert.equal(
            (await http("owner", path, "POST", { ...input, address: "a" }))
              .status,
            400,
          );
          assert.equal(
            (
              await http("owner", path, "POST", {
                ...input,
                apiKey: "override",
              })
            ).status,
            400,
          );
          assert.equal(geocodingCalls, 0);
          const result = await http("owner", path, "POST", input);
          assert.equal(result.status, 200);
          assert.equal(result.cache, "no-store");
          assert.deepEqual(result.body, {
            locations: [
              {
                label: "100 Test St, Lafayette, Louisiana",
                address: "100 Test St",
                city: "Lafayette",
                latitude: 30.2241,
                longitude: -92.0198,
              },
            ],
          });
          assert.equal(
            (await http("admin", "/admin/location-search", "POST", input))
              .status,
            200,
          );
          assert.equal(
            (await http("owner", path, "POST", { ...input, address: "fail" }))
              .status,
            503,
          );
          assert.equal(geocodingCalls, 3);
        },
      );
      await t.test(
        "invalid JSON and oversized bodies fail without exposing internals",
        async () => {
          for (const [body, expected] of [
            ["{invalid", 400],
            [JSON.stringify({ description: "x".repeat(70000) }), 413],
          ] as const) {
            const response = await fetch(base + firstPath, {
              method: "POST",
              headers: {
                Authorization: "Bearer " + tokens.owner,
                "Content-Type": "application/json",
              },
              body,
            });
            assert.equal(response.status, expected);
            assert.equal(response.headers.get("Cache-Control"), "no-store");
            assert.doesNotMatch(
              await response.text(),
              /SyntaxError|stack|node_modules/,
            );
          }
        },
      );

      await t.test(
        "auth, strict validation, native checkout gate and cross-tenant denials",
        async () => {
          assert.equal(
            (await http(null, firstPath, "POST", published)).status,
            401,
          );
          for (const subject of [
            "neighbor",
            "second",
            "revoked",
            "admin",
          ] as const)
            assert.equal(
              (await http(subject, firstPath, "POST", published)).status,
              404,
            );
          assert.equal(
            (await http("staff", firstPath, "POST", published)).status,
            403,
          );
          assert.equal(
            (
              await http("owner", "/admin", "POST", {
                ...published,
                hostName: "Platform",
              })
            ).status,
            403,
          );
          const invalid = [
            { ...published, organizationId: second.id },
            { ...published, status: "PUBLISHED" },
            { ...published, hostName: "Forged host" },
            { ...published, priceCents: 12.5 },
            { ...published, priceCents: -1 },
            { ...published, websiteUrl: "javascript:alert(1)" },
            { ...published, ticketUrl: "https://user:pass@example.test" },
            { ...published, imageUrl: "data:image/png;base64,aaaa" },
            { ...published, latitude: 30 },
            { ...published, startsAt: "2026-12-22T22:00" },
            { ...published, endsAt: published.startsAt },
            { ...published, ticketUrl: null },
            { ...published, description: "" },
            { ...published, ticketMode: "NONE" },
            { ...nativeDraft, capacity: 1, maxPerOrder: 2 },
            { ...draft, intent: "PUBLISH" },
          ];
          for (const input of invalid)
            assert.equal(
              (await http("owner", firstPath, "POST", input)).status,
              400,
              JSON.stringify(input),
            );
          assert.equal(
            (
              await http("owner", firstPath, "POST", {
                ...nativeDraft,
                intent: "PUBLISH",
              })
            ).status,
            409,
          );
          assert.equal(
            (
              await http("owner", firstPath, "POST", {
                ...published,
                startsAt: "2026-12-20T00:00:00Z",
                endsAt: "2026-12-20T01:00:00Z",
              })
            ).status,
            409,
          );
          assert.equal((await http(null, "?pageSize=101")).status, 400);
          assert.equal((await http(null, "?status=DRAFT")).status, 400);
          assert.equal(
            (await http("owner", firstPath + "?organizationId=" + second.id))
              .status,
            400,
          );
        },
      );

      await t.test(
        "draft creation, direct publication and public/private field boundaries",
        async () => {
          const result = await http("owner", firstPath, "POST", {
            ...draft,
            address: "100 Test St",
            latitude: 30.2241,
            longitude: -92.0198,
          });
          assert.equal(result.status, 201);
          draftId = result.body.event.id;
          assert.equal(result.body.event.status, "DRAFT");
          assert.equal(result.body.event.hostName, first.name);
          assert.equal(result.body.event.startsAt, null);
          assert.equal(result.body.event.version, 0);
          assert.equal(result.body.event.latitude, 30.2241);
          assert.equal(result.body.event.longitude, -92.0198);
          assert.equal(result.body.event.statusHistory.length, 1);
          assert.equal((await http(null, "/" + draftId)).status, 404);
          assert.equal(
            (await http("staff", firstPath + "/" + draftId)).status,
            404,
          );
          assert.equal(
            (await http("second", secondPath + "/" + draftId)).status,
            404,
          );
          const create = await http("owner", firstPath, "POST", {
            ...published,
            latitude: 30.2241,
            longitude: -92.0198,
          });
          assert.equal(create.status, 201);
          publishedId = create.body.event.id;
          const mapped = await http(null, "/" + publishedId);
          assert.equal(mapped.body.event.latitude, 30.2241);
          assert.equal(mapped.body.event.longitude, -92.0198);
          assert.equal(create.body.event.status, "PUBLISHED");
          assert.equal(
            create.body.event.organizerApplicationId,
            first.applicationId,
          );
          assert.equal(create.body.event.requestedPromotionPlan, "CATEGORY_1D");
          assert.equal(create.body.event.priceCents, 1250);
          assert.equal(create.body.event.archiveAt, "2026-12-23T09:00:00.000Z");
          const detail = await http(null, "/" + publishedId);
          assert.equal(detail.status, 200);
          assert.equal(detail.cache, "no-store");
          assert.equal(detail.body.event.status, "PUBLISHED");
          assert.equal(detail.body.event.ticketUrl, published.ticketUrl);
          assert.equal(detail.body.event.websiteUrl, published.websiteUrl);
          assert.equal(detail.body.event.imageUrl, published.imageUrl);
          for (const field of [
            "organizationId",
            "organizerApplicationId",
            "createdByUserId",
            "version",
            "statusHistory",
            "requestedPromotionPlan",
            "capacity",
          ])
            assert.equal(detail.body.event[field], undefined, field);
          const list = await http(
            null,
            "?search=" + suffix + "&category=ARTS&city=lafayette",
          );
          assert.equal(list.body.total, 1);
          assert.equal(list.body.events[0].id, publishedId);
          const range = await http(
            null,
            "?search=" +
              suffix +
              "&from=2026-12-23T04%3A00%3A00Z&to=2026-12-24T00%3A00%3A00Z",
          );
          assert.equal(range.body.total, 0);
          const native = await http("owner", firstPath, "POST", nativeDraft);
          assert.equal(native.status, 201);
          nativeId = native.body.event.id;
          assert.equal(native.body.event.capacity, 8);
          assert.equal((await http(null, "/" + nativeId)).status, 404);
          assert.equal(
            (
              await http("admin", "/admin/" + nativeId + "/moderate", "POST", {
                version: 0,
                action: "PUBLISH",
                reason: "Approve",
              })
            ).status,
            409,
          );
        },
      );

      await t.test(
        "saved events require verified identity, are idempotent and private",
        async () => {
          const savePath = "/" + publishedId + "/save";
          const unsavePath = "/" + publishedId + "/unsave";
          assert.equal((await http(null, "/saved")).status, 401);
          assert.equal((await http(null, savePath, "POST")).status, 401);
          assert.equal((await http(null, unsavePath, "POST")).status, 401);
          const invalid = await fetch(base + "/saved", {
            headers: { Authorization: "Bearer invalid.token.signature" },
          });
          assert.equal(invalid.status, 401);
          assert.equal(
            (await http("neighbor", "/saved")).body.events.length,
            0,
          );
          assert.equal(
            (await http("neighbor", "/bad-id/save", "POST")).status,
            400,
          );
          assert.equal(
            (await http("neighbor", "/" + randomUUID() + "/save", "POST"))
              .status,
            404,
          );
          for (const hiddenId of [draftId, nativeId]) {
            assert.equal(
              (await http("neighbor", "/" + hiddenId + "/save", "POST")).status,
              404,
            );
          }
          const firstSave = await http("neighbor", savePath, "POST", {
            userId: staff.id,
            role: "ADMIN",
          });
          assert.equal(firstSave.status, 200);
          assert.equal(firstSave.cache, "no-store");
          assert.equal(firstSave.body.event.id, publishedId);
          assert.equal(firstSave.body.event.organizationId, undefined);
          assert.equal(firstSave.body.event.statusHistory, undefined);
          assert.equal((await http("neighbor", savePath, "POST")).status, 200);
          const saved = await http("neighbor", "/saved");
          assert.equal(saved.cache, "no-store");
          assert.equal(saved.body.events.length, 1);
          assert.equal(saved.body.events[0].id, publishedId);
          assert.equal((await http("staff", "/saved")).body.events.length, 0);
          assert.equal((await http("admin", "/saved")).body.events.length, 0);
          const neighbor = await auth.ensureIdentity(subjects.neighbor);
          assert.equal(
            await prisma.savedEvent.count({
              where: { userId: neighbor.id, eventId: publishedId },
            }),
            1,
          );
          assert.equal(
            (await http("staff", unsavePath, "POST", { userId: neighbor.id }))
              .status,
            200,
          );
          assert.equal(
            (await http("neighbor", "/saved")).body.events.length,
            1,
          );
          assert.equal(
            (await http("neighbor", unsavePath, "POST")).status,
            200,
          );
          assert.equal(
            (await http("neighbor", unsavePath, "POST")).status,
            200,
          );
          assert.equal(
            (await http("neighbor", "/saved")).body.events.length,
            0,
          );
          const parallel = await Promise.all([
            http("neighbor", savePath, "POST"),
            http("neighbor", savePath, "POST"),
          ]);
          assert.ok(parallel.every((item) => [200, 409].includes(item.status)));
          assert.ok(parallel.some((item) => item.status === 200));
          assert.equal(
            await prisma.savedEvent.count({
              where: { userId: neighbor.id, eventId: publishedId },
            }),
            1,
          );
          // Admin, organizer and staff retain the same consumer favorites ability.
          for (const role of ["admin", "owner", "staff"] as const) {
            assert.equal((await http(role, savePath, "POST")).status, 200);
            assert.equal(
              (await http(role, "/saved")).body.events[0].id,
              publishedId,
            );
          }
        },
      );

      await t.test(
        "engagement is idempotent, visibility-gated, and daily analytics is administrator-only",
        async () => {
          const path = "/" + publishedId + "/engagement";
          const view = { requestId: randomUUID(), kind: "VIEW" };
          assert.equal((await http(null, path, "POST", view)).status, 200);
          assert.equal((await http(null, path, "POST", view)).status, 200);
          assert.equal(
            (
              await http(null, path, "POST", {
                requestId: randomUUID(),
                kind: "TICKET_CLICK",
              })
            ).status,
            200,
          );
          assert.equal(
            (
              await http(null, path, "POST", {
                requestId: randomUUID(),
                kind: "SAVE",
              })
            ).status,
            400,
          );
          assert.equal(
            (await http(null, path, "POST", { ...view, count: 1000 })).status,
            400,
          );
          assert.equal(
            (await http(null, "/bad-id/engagement", "POST", view)).status,
            400,
          );
          assert.equal(
            (
              await http(null, "/" + nativeId + "/engagement", "POST", {
                ...view,
                requestId: randomUUID(),
              })
            ).status,
            404,
          );
          assert.equal(
            (
              await http(null, "/" + draftId + "/engagement", "POST", {
                ...view,
                requestId: randomUUID(),
              })
            ).status,
            404,
          );
          assert.equal((await http(null, "/activity", "POST")).status, 401);
          assert.equal(
            (await http("neighbor", "/activity", "POST")).status,
            200,
          );
          assert.equal(
            (await http("neighbor", "/activity", "POST")).status,
            200,
          );
          assert.equal((await http("staff", "/activity", "POST")).status, 200);
          for (const subject of ["owner", "staff", "neighbor"] as const)
            assert.equal((await http(subject, "/admin/analytics")).status, 403);
          assert.equal((await http(null, "/admin/analytics")).status, 401);
          assert.equal(
            (await http("admin", "/admin/analytics?days=100")).status,
            400,
          );
          const analytics = await http("admin", "/admin/analytics?days=7");
          assert.equal(analytics.status, 200);
          assert.equal(analytics.cache, "no-store");
          assert.equal(analytics.body.records.length, 7);
          const day = analytics.body.records.at(-1);
          assert.equal(day.id, "2026-12-22");
          assert.equal(day.activeUsers, 2);
          assert.equal(day.eventViews, 1);
          assert.equal(day.ticketClicks, 1);
          assert.equal(day.saves, 5);
          assert.equal(
            (await http("admin", "/admin/analytics")).body.records.length,
            14,
          );
          const adminMetrics = (await http("admin", "/admin/" + publishedId))
            .body.event.metrics;
          assert.deepEqual(adminMetrics, {
            views: 1,
            saves: 5,
            ticketClicks: 1,
          });
          assert.deepEqual(
            (await http("owner", firstPath + "/" + publishedId)).body.event
              .metrics,
            adminMetrics,
          );
          assert.equal(
            (await http("staff", firstPath + "/" + publishedId)).body.event
              .metrics,
            undefined,
          );
          assert.equal(
            (await http(null, "/" + publishedId)).body.event.metrics,
            undefined,
          );
          assert.equal(
            (await http("neighbor", "/saved")).body.events[0].metrics,
            undefined,
          );
          assert.equal(
            (await http("second", secondPath + "/" + publishedId)).status,
            404,
          );
          // Verify a view and active user roll over at Central midnight, not UTC midnight.
          now = new Date("2026-12-22T05:59:59.999Z");
          assert.equal(
            (await http("neighbor", "/activity", "POST")).body.day,
            "2026-12-21",
          );
          assert.equal(
            (
              await http(null, path, "POST", {
                requestId: randomUUID(),
                kind: "VIEW",
              })
            ).status,
            200,
          );
          now = new Date("2026-12-22T06:00:00.000Z");
          assert.equal(
            (await http("neighbor", "/activity", "POST")).body.day,
            "2026-12-22",
          );
          const days = (await http("admin", "/admin/analytics?days=7")).body
            .records;
          assert.equal(days.at(-2).id, "2026-12-21");
          assert.equal(days.at(-2).eventViews, 1);
          assert.equal(days.at(-2).activeUsers, 1);
          assert.equal(days.at(-1).activeUsers, 2);
          assert.equal(days.at(-1).eventViews, 1);
          now = new Date("2026-12-22T16:00:00Z");
        },
      );

      await t.test(
        "staff read only authorized, publicly visible events; owner draft publish and cancel",
        async () => {
          const other = await http("second", secondPath, "POST", {
            ...published,
            title: "Second event " + suffix,
          });
          assert.equal(other.status, 201);
          secondId = other.body.event.id;
          const list = await http("staff", firstPath);
          assert.equal(list.body.total, 1);
          assert.equal(list.body.events[0].id, publishedId);
          assert.equal(list.body.events[0].statusHistory, undefined);
          assert.equal(
            (await http("staff", secondPath)).body.events[0].id,
            secondId,
          );
          assert.equal(
            (await http("staff", firstPath + "/" + secondId)).status,
            404,
          );
          assert.equal((await http("revoked", firstPath)).status, 404);
          assert.equal((await http("neighbor", firstPath)).status, 404);
          assert.equal(
            (
              await http("staff", firstPath + "/" + publishedId, "PATCH", {
                ...published,
                version: 0,
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await http(
                "staff",
                firstPath + "/" + publishedId + "/cancel",
                "POST",
                { version: 0 },
              )
            ).status,
            403,
          );
          const publishDraft = await http(
            "owner",
            firstPath + "/" + draftId,
            "PATCH",
            { ...published, title: draft.title, version: 0 },
          );
          assert.equal(publishDraft.status, 200);
          assert.equal(publishDraft.body.event.status, "PUBLISHED");
          assert.equal(publishDraft.body.event.version, 1);
          assert.equal((await http(null, "/" + draftId)).status, 200);
          const canceled = await http(
            "owner",
            firstPath + "/" + draftId + "/cancel",
            "POST",
            { version: 1 },
          );
          assert.equal(canceled.status, 200);
          assert.equal(canceled.body.event.status, "CANCELLED");
          assert.equal(canceled.body.event.statusHistory.length, 3);
          assert.equal((await http(null, "/" + draftId)).status, 404);
          assert.equal(
            (await http("owner", firstPath + "/" + draftId)).status,
            200,
          );
          assert.equal(
            (
              await http("owner", firstPath + "/" + draftId, "PATCH", {
                ...published,
                version: 2,
              })
            ).status,
            409,
          );
        },
      );

      await t.test(
        "owner edits are versioned and cannot bypass administrator moderation",
        async () => {
          const edited = await http(
            "owner",
            firstPath + "/" + publishedId,
            "PATCH",
            { ...published, title: "Updated " + suffix, version: 0 },
          );
          assert.equal(edited.status, 200);
          assert.equal(edited.body.event.version, 1);
          assert.equal(edited.body.event.statusHistory.length, 1);
          assert.equal(
            (
              await http("owner", firstPath + "/" + publishedId, "PATCH", {
                ...published,
                version: 0,
              })
            ).status,
            409,
          );
          assert.equal(
            (
              await http("owner", firstPath + "/" + publishedId, "PATCH", {
                ...published,
                intent: "DRAFT",
                version: 1,
              })
            ).status,
            409,
          );
          assert.equal(
            (
              await http(
                "owner",
                "/admin/" + publishedId + "/moderate",
                "POST",
                { action: "REJECT", reason: "Invalid", version: 1 },
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await http(
                "admin",
                "/admin/" + publishedId + "/moderate",
                "POST",
                { action: "REJECT", reason: "", version: 1 },
              )
            ).status,
            400,
          );
          const rejected = await http(
            "admin",
            "/admin/" + publishedId + "/moderate",
            "POST",
            {
              action: "REJECT",
              reason: "Listing requires correction",
              version: 1,
            },
          );
          assert.equal(rejected.status, 200);
          assert.equal(rejected.body.event.status, "REJECTED");
          assert.equal(
            rejected.body.event.lastReason,
            "Listing requires correction",
          );
          assert.equal(rejected.body.event.statusHistory[0].actorKind, "ADMIN");
          assert.equal((await http(null, "/" + publishedId)).status, 404);
          assert.equal(
            (
              await http("owner", firstPath + "/" + publishedId, "PATCH", {
                ...published,
                version: 1,
              })
            ).status,
            409,
          );
          assert.equal(
            (
              await http("owner", firstPath + "/" + publishedId, "PATCH", {
                ...published,
                version: 2,
              })
            ).status,
            409,
          );
          assert.equal(
            (
              await http("admin", "/admin/" + publishedId, "PATCH", {
                ...published,
                hostName: "Altered host",
                version: 2,
              })
            ).status,
            403,
          );
          assert.equal(
            (await http("neighbor", "/saved")).body.events.length,
            0,
          );
          assert.equal(
            (await http("neighbor", "/" + publishedId + "/save", "POST"))
              .status,
            404,
          );
          const restored = await http(
            "admin",
            "/admin/" + publishedId + "/moderate",
            "POST",
            { action: "PUBLISH", reason: "Reviewed", version: 2 },
          );
          assert.equal(restored.status, 200);
          assert.equal((await http(null, "/" + publishedId)).status, 200);
          assert.equal(
            (await http("neighbor", "/saved")).body.events[0].id,
            publishedId,
          );
          const unpublished = await http(
            "admin",
            "/admin/" + publishedId + "/moderate",
            "POST",
            { action: "UNPUBLISH", reason: "Correction needed", version: 3 },
          );
          assert.equal(unpublished.status, 200);
          assert.equal((await http(null, "/" + publishedId)).status, 404);
          assert.equal(
            (
              await http(
                "admin",
                "/admin?search=" + suffix + "&status=UNPUBLISHED",
              )
            ).body.total,
            1,
          );
          assert.equal(
            (
              await http("owner", firstPath + "/" + publishedId, "PATCH", {
                ...published,
                version: 4,
              })
            ).status,
            409,
          );
          assert.equal(
            (await http("neighbor", "/saved")).body.events.length,
            0,
          );
          const republished = await http(
            "admin",
            "/admin/" + publishedId + "/moderate",
            "POST",
            { action: "PUBLISH", reason: "Corrected", version: 4 },
          );
          assert.equal(republished.status, 200);
          publicVersion = republished.body.event.version;
        },
      );

      await t.test(
        "platform-created events are independent; admin metrics-ready list preserves all records",
        async () => {
          const result = await http("admin", "/admin", "POST", {
            ...published,
            title: "Platform event " + suffix,
            hostName: "Geaux337",
          });
          assert.equal(result.status, 201);
          adminId = result.body.event.id;
          assert.equal(result.body.event.organizationId, null);
          assert.equal(result.body.event.organizerApplicationId, null);
          assert.equal((await http(null, "/" + adminId)).status, 200);
          assert.equal(
            (await http("owner", firstPath + "/" + adminId)).status,
            404,
          );
          assert.equal(
            (
              await http("owner", firstPath + "/" + adminId, "PATCH", {
                ...published,
                version: 0,
              })
            ).status,
            404,
          );
          const updated = await http("admin", "/admin/" + adminId, "PATCH", {
            ...published,
            title: "Updated platform event " + suffix,
            hostName: "Geaux337 events",
            version: 0,
          });
          assert.equal(updated.status, 200);
          assert.equal(updated.body.event.hostName, "Geaux337 events");
          const list = await http(
            "admin",
            "/admin?search=" + suffix + "&pageSize=2",
          );
          assert.equal(list.status, 200);
          assert.equal(list.body.total, 5);
          assert.equal(list.body.events.length, 2);
          assert.equal((await http("staff", "/admin")).status, 403);
          const canceled = await http(
            "admin",
            "/admin/" + adminId + "/moderate",
            "POST",
            { version: 1, action: "CANCEL", reason: "Host canceled" },
          );
          assert.equal(canceled.status, 200);
          assert.equal((await http(null, "/" + adminId)).status, 404);
          assert.equal(
            (await http("admin", "/admin/" + adminId)).body.event.status,
            "CANCELLED",
          );
        },
      );

      await t.test(
        "concurrent edits and moderation cannot overwrite each other; DB constraints guard native publication",
        async () => {
          const requests = await Promise.all([
            http("second", secondPath + "/" + secondId, "PATCH", {
              ...published,
              title: "Edited " + suffix,
              version: 0,
            }),
            http("admin", "/admin/" + secondId + "/moderate", "POST", {
              version: 0,
              action: "REJECT",
              reason: "Review",
            }),
          ]);
          assert.equal(
            requests.filter((response) => response.status === 200).length,
            1,
          );
          assert.equal(
            requests.filter((response) => response.status === 409).length,
            1,
          );
          const current = await http("admin", "/admin/" + secondId);
          assert.equal(current.body.event.version, 1);
          await assert.rejects(
            prisma.event.update({
              where: { id: nativeId },
              data: { status: "PUBLISHED", publishedAt: now },
            }),
          );
          assert.equal(
            (await http("owner", firstPath + "/" + nativeId)).body.event.status,
            "DRAFT",
          );
        },
      );

      await t.test(
        "inactive organizer scope hides published events without deleting their records",
        async () => {
          await prisma.organizerApplication.update({
            where: { id: first.applicationId },
            data: { status: "REJECTED" },
          });
          try {
            assert.equal((await http(null, "/" + publishedId)).status, 404);
            assert.equal(
              (await http("neighbor", "/saved")).body.events.length,
              0,
            );
            assert.equal(
              (await http("staff", firstPath + "/" + publishedId)).status,
              404,
            );
            assert.equal(
              (await http("owner", firstPath + "/" + publishedId)).status,
              404,
            );
            assert.equal(
              (await http("owner", firstPath, "POST", published)).status,
              404,
            );
            assert.equal(
              (await http("admin", "/admin/" + publishedId)).status,
              200,
            );
            assert.equal(
              await prisma.event.count({ where: { id: publishedId } }),
              1,
            );
          } finally {
            await prisma.organizerApplication.update({
              where: { id: first.applicationId },
              data: { status: "ACTIVE" },
            });
          }
          assert.equal((await http(null, "/" + publishedId)).status, 200);
        },
      );

      await t.test(
        "passed then archived at exactly 3am Central; record/history retained",
        async () => {
          now = new Date("2026-12-23T04:00:00Z");
          assert.equal(
            (await http(null, "/" + publishedId)).body.event.status,
            "PASSED",
          );
          assert.equal(
            (await http("neighbor", "/saved")).body.events[0].status,
            "PASSED",
          );
          assert.equal(
            (
              await http(null, "/" + publishedId + "/engagement", "POST", {
                requestId: randomUUID(),
                kind: "TICKET_CLICK",
              })
            ).status,
            404,
          );
          assert.equal(
            (
              await http(null, "/" + publishedId + "/engagement", "POST", {
                requestId: randomUUID(),
                kind: "VIEW",
              })
            ).status,
            200,
          );
          const passedList = await http(
            "admin",
            "/admin?search=" + suffix + "&status=PASSED",
          );
          assert.ok(
            passedList.body.events.some(
              (event: { id: string }) => event.id === publishedId,
            ),
          );
          now = new Date("2026-12-23T08:59:59.999Z");
          assert.equal((await http(null, "/" + publishedId)).status, 200);
          assert.equal(
            (await http("neighbor", "/saved")).body.events.length,
            1,
          );
          now = new Date("2026-12-23T09:00:00Z");
          assert.equal(
            (await http("neighbor", "/saved")).body.events.length,
            0,
          );
          assert.equal(
            (await http("neighbor", "/" + publishedId + "/save", "POST"))
              .status,
            404,
          );
          // Historical favorites are retained, but none are exposed in the saved feed.
          assert.equal(
            await prisma.savedEvent.count({ where: { eventId: publishedId } }),
            4,
          );
          assert.equal(
            (await http("neighbor", "/" + publishedId + "/unsave", "POST"))
              .status,
            200,
          );
          assert.equal(
            await prisma.savedEvent.count({ where: { eventId: publishedId } }),
            3,
          );
          assert.equal((await http(null, "/" + publishedId)).status, 404);
          assert.equal(
            (await http("staff", firstPath + "/" + publishedId)).status,
            404,
          );
          assert.equal(
            (
              await http(null, "/" + publishedId + "/engagement", "POST", {
                requestId: randomUUID(),
                kind: "VIEW",
              })
            ).status,
            404,
          );
          const history = await http("admin", "/admin/" + publishedId);
          assert.deepEqual(history.body.event.metrics, {
            views: 3,
            saves: 5,
            ticketClicks: 1,
          });
          assert.equal(history.body.event.status, "ARCHIVED");
          assert.equal(history.body.event.storedStatus, "PUBLISHED");
          assert.equal(history.body.event.statusHistory.length, 5);
          assert.equal(
            (await http("owner", firstPath + "/" + publishedId)).body.event
              .status,
            "ARCHIVED",
          );
          const archive = await http(
            "admin",
            "/admin?search=" + suffix + "&status=ARCHIVED",
          );
          assert.ok(
            archive.body.events.some(
              (event: { id: string }) => event.id === publishedId,
            ),
          );
          assert.equal(
            (
              await http(
                "admin",
                "/admin/" + publishedId + "/moderate",
                "POST",
                {
                  version: publicVersion,
                  action: "PUBLISH",
                  reason: "Restore",
                },
              )
            ).status,
            409,
          );
          assert.equal(
            await prisma.event.count({ where: { id: publishedId } }),
            1,
          );
        },
      );
      await t.test(
        "promotion requests are not grants; admin authorization, input validation and optimistic concurrency",
        async () => {
          now = new Date("2026-12-22T16:00:00Z");
          const owned = await http("owner", firstPath, "POST", {
            ...published,
            title: "Promotion test " + suffix,
            endsAt: "2026-12-27T04:00:00Z",
            requestedPromotionPlan: "CATEGORY_3D",
          });
          assert.equal(owned.status, 201);
          const eventId = owned.body.event.id;
          const url = "/admin/" + eventId + "/promotion";
          const grant = {
            action: "GRANT",
            version: 0,
            reason: "Complimentary launch placement",
          };
          assert.equal(owned.body.event.promotionGrant, null);
          assert.equal(
            (await http(null, "/" + eventId)).body.event.promotion,
            null,
          );
          assert.equal((await http(null, url, "POST", grant)).status, 401);
          for (const subject of [
            "owner",
            "staff",
            "neighbor",
            "second",
            "revoked",
          ] as const) {
            assert.equal((await http(subject, url, "POST", grant)).status, 403);
          }
          for (const extra of [
            { reason: " " },
            { version: -1 },
            { plan: "STANDARD" },
            { durationHours: 169 },
            { paid: true },
            { endsAt: "2029-01-01" },
          ]) {
            assert.equal(
              (await http("admin", url, "POST", { ...grant, ...extra })).status,
              400,
            );
          }
          const forged = await http(
            "owner",
            firstPath + "/" + eventId,
            "PATCH",
            {
              ...published,
              version: 0,
              promotionGrant: { status: "ACTIVE" },
            },
          );
          assert.equal(forged.status, 400);
          const attempts = await Promise.all([
            http("admin", url, "POST", grant),
            http("admin", url, "POST", grant),
          ]);
          assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
          const winning = attempts.find((r) => r.status === 200);
          assert.ok(winning);
          const current = winning.body.event;
          assert.equal(current.version, 1);
          assert.equal(current.promotionGrant.status, "ACTIVE");
          assert.equal(current.promotionGrant.source, "COMPLIMENTARY");
          assert.equal(
            current.promotionGrant.endsAt,
            "2026-12-25T16:00:00.000Z",
          );
          assert.equal(
            (await http("admin", url, "POST", { ...grant, version: 1 })).status,
            409,
          );
          assert.equal(
            await prisma.eventPromotion.count({ where: { eventId } }),
            1,
          );
          const publicEvent = (await http(null, "/" + eventId)).body.event;
          assert.deepEqual(publicEvent.promotion, {
            placement: "category",
            startsAt: "2026-12-22T16:00:00.000Z",
            endsAt: "2026-12-25T16:00:00.000Z",
          });
          assert.equal(publicEvent.promotionGrant, undefined);
          assert.equal(publicEvent.promotions, undefined);
          assert.equal(publicEvent.requestedPromotionPlan, undefined);
          assert.deepEqual(
            (await http("owner", firstPath + "/" + eventId)).body.event
              .promotionGrant,
            current.promotionGrant,
          );
          assert.equal(
            (await http("staff", firstPath + "/" + eventId)).body.event
              .promotionGrant,
            undefined,
          );
          assert.equal(
            (await http("second", secondPath + "/" + eventId)).status,
            404,
          );
          const revokedPromo = await http("admin", url, "POST", {
            action: "REVOKE",
            reason: "End complimentary placement",
            version: 1,
          });
          assert.equal(revokedPromo.status, 200);
          assert.equal(
            revokedPromo.body.event.promotionGrant.status,
            "REVOKED",
          );
          assert.equal(
            (await http(null, "/" + eventId)).body.event.promotion,
            null,
          );
          assert.equal(
            (
              await http("admin", url, "POST", {
                action: "REVOKE",
                reason: "Repeat",
                version: 2,
              })
            ).status,
            409,
          );
          const audit = await prisma.eventPromotion.findFirstOrThrow({
            where: { eventId },
          });
          assert.equal(audit.grantReason, grant.reason);
          assert.equal(audit.revocationReason, "End complimentary placement");
          assert.equal(audit.grantedByUserId, audit.revokedByUserId);
          // A fresh grant after revocation has its own history and expires at
          // the plan deadline even though the event itself remains upcoming.
          const secondGrant = await http("admin", url, "POST", {
            ...grant,
            version: 2,
          });
          assert.equal(secondGrant.status, 200);
          now = new Date("2026-12-25T15:59:59.999Z");
          assert.equal(
            (await http(null, "/" + eventId)).body.event.promotion.placement,
            "category",
          );
          now = new Date("2026-12-25T16:00:00Z");
          const afterDeadline = (await http(null, "/" + eventId)).body.event;
          assert.equal(afterDeadline.status, "PUBLISHED");
          assert.equal(afterDeadline.promotion, null);
          assert.equal(
            (await http("admin", "/admin/" + eventId)).body.event.promotionGrant
              .status,
            "EXPIRED",
          );
          assert.equal(
            await prisma.eventPromotion.count({ where: { eventId } }),
            2,
          );
        },
      );

      await t.test(
        "homepage priority expires at event end; no promotion on drafts, standard requests or inactive organizations",
        async () => {
          now = new Date("2026-12-22T16:00:00Z");
          const platform = await http("admin", "/admin", "POST", {
            ...published,
            hostName: "Geaux337",
            title: "Homepage grant " + suffix,
            requestedPromotionPlan: "HOMEPAGE_1D",
          });
          assert.equal(platform.status, 201);
          const id = platform.body.event.id;
          const grant = {
            action: "GRANT",
            reason: "Homepage test",
            version: 0,
          };
          assert.equal(
            (await http("admin", "/admin/" + id + "/promotion", "POST", grant))
              .status,
            200,
          );
          assert.deepEqual((await http(null, "/" + id)).body.event.promotion, {
            placement: "homepage",
            startsAt: "2026-12-22T16:00:00.000Z",
            endsAt: "2026-12-23T04:00:00.000Z",
          });
          const standard = await http("owner", firstPath, "POST", {
            ...published,
            title: "Standard " + suffix,
            requestedPromotionPlan: "STANDARD",
          });
          assert.equal(
            (
              await http(
                "admin",
                "/admin/" + standard.body.event.id + "/promotion",
                "POST",
                grant,
              )
            ).status,
            409,
          );
          const draftPromo = await http("owner", firstPath, "POST", {
            ...published,
            title: "Draft promotion " + suffix,
            intent: "DRAFT",
          });
          assert.equal(
            (
              await http(
                "admin",
                "/admin/" + draftPromo.body.event.id + "/promotion",
                "POST",
                grant,
              )
            ).status,
            409,
          );
          const inactive = await http("second", secondPath, "POST", {
            ...published,
            title: "Inactive organization " + suffix,
          });
          assert.equal(inactive.status, 201);
          await prisma.organizerApplication.update({
            where: { id: second.applicationId },
            data: { status: "APPROVED" },
          });
          try {
            assert.equal(
              (
                await http(
                  "admin",
                  "/admin/" + inactive.body.event.id + "/promotion",
                  "POST",
                  grant,
                )
              ).status,
              409,
            );
            assert.equal(
              (await http(null, "/" + inactive.body.event.id)).status,
              404,
            );
          } finally {
            await prisma.organizerApplication.update({
              where: { id: second.applicationId },
              data: { status: "ACTIVE" },
            });
          }
          now = new Date("2026-12-23T03:59:59.999Z");
          assert.equal(
            (await http(null, "/" + id)).body.event.promotion.placement,
            "homepage",
          );
          now = new Date("2026-12-23T04:00:00Z");
          assert.equal((await http(null, "/" + id)).body.event.promotion, null);
          assert.equal(
            (await http("admin", "/admin/" + id)).body.event.promotionGrant
              .status,
            "EXPIRED",
          );
          assert.equal(
            (
              await http("admin", "/admin/" + id + "/promotion", "POST", {
                ...grant,
                version: 1,
              })
            ).status,
            409,
          );
          now = new Date("2026-12-23T09:00:00Z");
          assert.equal((await http(null, "/" + id)).status, 404);
          assert.equal(
            await prisma.eventPromotion.count({ where: { eventId: id } }),
            1,
          );
        },
      );

      await t.test(
        "shortened schedule never extends a grant; category edits and moderation revoke without resurrection",
        async () => {
          now = new Date("2026-12-22T16:00:00Z");
          const content = {
            ...published,
            title: "Promotion lifecycle " + suffix,
            endsAt: "2026-12-27T04:00:00Z",
            requestedPromotionPlan: "CATEGORY_7D",
          };
          const item = await http("owner", firstPath, "POST", content);
          assert.equal(item.status, 201);
          const id = item.body.event.id;
          const path = "/admin/" + id + "/promotion";
          const grant = { action: "GRANT", reason: "Launch placement" };
          assert.equal(
            (await http("admin", path, "POST", { ...grant, version: 0 }))
              .status,
            200,
          );
          const shorter = "2026-12-23T04:00:00Z";
          const shortened = await http("owner", firstPath + "/" + id, "PATCH", {
            ...content,
            version: 1,
            endsAt: shorter,
          });
          assert.equal(shortened.status, 200);
          assert.equal(
            shortened.body.event.promotionGrant.endsAt,
            "2026-12-23T04:00:00.000Z",
          );
          const extended = await http("owner", firstPath + "/" + id, "PATCH", {
            ...content,
            version: 2,
          });
          assert.equal(extended.status, 200);
          assert.equal(
            extended.body.event.promotionGrant.endsAt,
            "2026-12-23T04:00:00.000Z",
          );
          const category = await http("owner", firstPath + "/" + id, "PATCH", {
            ...content,
            version: 3,
            category: "MUSIC",
          });
          assert.equal(category.status, 200);
          assert.equal(category.body.event.promotionGrant.status, "REVOKED");
          assert.equal((await http(null, "/" + id)).body.event.promotion, null);
          assert.equal(
            (await http("admin", path, "POST", { ...grant, version: 4 }))
              .status,
            200,
          );
          const moderated = await http(
            "admin",
            "/admin/" + id + "/moderate",
            "POST",
            { action: "UNPUBLISH", reason: "Review", version: 5 },
          );
          assert.equal(moderated.status, 200);
          assert.equal(moderated.body.event.promotionGrant.status, "REVOKED");
          assert.equal((await http(null, "/" + id)).status, 404);
          const restore = await http(
            "admin",
            "/admin/" + id + "/moderate",
            "POST",
            { action: "PUBLISH", reason: "Reviewed", version: 6 },
          );
          assert.equal(restore.status, 200);
          assert.equal((await http(null, "/" + id)).body.event.promotion, null);
          assert.equal(
            await prisma.eventPromotion.count({ where: { eventId: id } }),
            2,
          );
          assert.equal(
            (await http("admin", path, "POST", { ...grant, version: 7 }))
              .status,
            200,
          );
          now = new Date("2026-12-27T04:00:00Z");
          assert.equal((await http(null, "/" + id)).body.event.promotion, null);
          assert.equal(
            (await http("admin", "/admin/" + id)).body.event.promotionGrant
              .status,
            "EXPIRED",
          );
        },
      );
      await t.test(
        "administrator can grant any placement, modify duration and revoke",
        async () => {
          now = new Date("2026-12-22T16:00:00Z");
          const item = await http("owner", firstPath, "POST", {
            ...published,
            requestedPromotionPlan: "STANDARD",
            endsAt: "2026-12-27T04:00:00Z",
          });
          assert.equal(item.status, 201);
          const id = item.body.event.id;
          const url = "/admin/" + id + "/promotion";
          const grant = await http("admin", url, "POST", {
            action: "GRANT",
            plan: "HOMEPAGE_1D",
            durationHours: 48,
            reason: "Homepage trial",
            version: 0,
          });
          assert.equal(grant.status, 200, JSON.stringify(grant.body));
          assert.equal(
            grant.body.event.promotionGrant.endsAt,
            "2026-12-24T16:00:00.000Z",
          );
          assert.equal(
            (await http(null, "/" + id)).body.event.promotion.placement,
            "homepage",
          );
          const modify = await http("admin", url, "POST", {
            action: "MODIFY",
            plan: "CATEGORY_1D",
            durationHours: 72,
            reason: "Change placement",
            version: 1,
          });
          assert.equal(modify.status, 200, JSON.stringify(modify.body));
          assert.equal(
            (await http(null, "/" + id)).body.event.promotion.placement,
            "category",
          );
          assert.equal(
            await prisma.eventPromotion.count({
              where: { eventId: id, revokedAt: { not: null } },
            }),
            1,
          );
          assert.equal(
            (
              await http("admin", url, "POST", {
                action: "REVOKE",
                reason: "Done",
                version: 2,
              })
            ).status,
            200,
          );
          assert.equal((await http(null, "/" + id)).body.event.promotion, null);
        },
      );
      await t.test(
        "development grants activate on publication and changed selection but never appear with mode disabled",
        async () => {
          now = new Date("2026-12-22T16:00:00Z");
          const dev = createEventService({
            repository: createEventRepository(prisma),
            organizations,
            auth,
            adminSubjects: [subjects.admin],
            clock: () => new Date(now),
            developmentPromotions: true,
          });
          const content = createEventSchema.parse({
            ...published,
            endsAt: "2026-12-27T04:00:00Z",
            requestedPromotionPlan: "CATEGORY_1D",
          });
          const created = await dev.createOrganizationEvent(
            subjects.owner,
            first.id,
            content,
          );
          const id = created.event.id;
          assert.equal(created.event.promotionGrant?.source, "DEVELOPMENT");
          assert.equal(
            (await dev.publicDetail(id)).event.promotion?.placement,
            "category",
          );
          assert.equal((await http(null, "/" + id)).body.event.promotion, null);
          const changed = await dev.updateOrganizationEvent(
            subjects.owner,
            first.id,
            id,
            {
              ...content,
              requestedPromotionPlan: "HOMEPAGE_1D",
              version: created.event.version,
            },
          );
          assert.equal(
            (await dev.publicDetail(id)).event.promotion?.placement,
            "homepage",
          );
          assert.equal(
            await prisma.eventPromotion.count({
              where: { eventId: id, revokedAt: null },
            }),
            1,
          );
          const same = await dev.updateOrganizationEvent(
            subjects.owner,
            first.id,
            id,
            {
              ...content,
              requestedPromotionPlan: "HOMEPAGE_1D",
              version: changed.event.version,
            },
          );
          assert.equal(
            await prisma.eventPromotion.count({ where: { eventId: id } }),
            2,
          );
          const revoked = await http(
            "admin",
            "/admin/" + id + "/promotion",
            "POST",
            {
              action: "REVOKE",
              version: same.event.version,
              reason: "Stop test",
            },
          );
          assert.equal(revoked.status, 200);
          await dev.updateOrganizationEvent(subjects.owner, first.id, id, {
            ...content,
            requestedPromotionPlan: "HOMEPAGE_1D",
            version: revoked.body.event.version,
          });
          assert.equal((await dev.publicDetail(id)).event.promotion, null);
        },
      );
      await t.test(
        "multi-day event slots, exact interval filtering, lifecycle and protected updates",
        async () => {
          now = new Date("2026-12-22T16:00:00Z");
          const title = "Festival schedule " + suffix;
          const schedule = [
            {
              startsAt: "2026-12-22T18:00:00Z",
              endsAt: "2026-12-22T21:00:00Z",
            },
            {
              startsAt: "2026-12-23T18:00:00Z",
              endsAt: "2026-12-23T23:00:00Z",
            },
          ];
          const input = { ...published, title, schedule };
          const created = await http("owner", firstPath, "POST", input);
          assert.equal(created.status, 201, JSON.stringify(created.body));
          const id = created.body.event.id;
          assert.equal(created.body.event.startsAt, "2026-12-22T18:00:00.000Z");
          assert.equal(created.body.event.endsAt, "2026-12-23T23:00:00.000Z");
          assert.equal(
            created.body.event.archiveAt,
            "2026-12-24T09:00:00.000Z",
          );
          assert.equal(created.body.event.schedule.length, 2);
          const query = "?search=" + encodeURIComponent(title);
          const secondDay = await http(
            null,
            query +
              "&from=2026-12-23T17%3A00%3A00Z&to=2026-12-23T20%3A00%3A00Z",
          );
          assert.equal(secondDay.body.total, 1);
          assert.equal(secondDay.body.events[0].id, id);
          assert.equal(secondDay.body.events[0].schedule.length, 2);
          const overnight = await http(
            null,
            query +
              "&from=2026-12-23T06%3A00%3A00Z&to=2026-12-23T12%3A00%3A00Z",
          );
          assert.equal(overnight.body.total, 0);
          assert.equal(
            (
              await http("owner", firstPath, "POST", {
                ...input,
                schedule: [schedule[1], schedule[0]],
              })
            ).status,
            400,
          );
          assert.equal(
            (await http("staff", firstPath, "POST", input)).status,
            403,
          );
          assert.equal(
            (
              await http("second", secondPath + "/" + id, "PATCH", {
                ...input,
                version: 0,
              })
            ).status,
            404,
          );
          const updated = await http("owner", firstPath + "/" + id, "PATCH", {
            ...published,
            title,
            version: 0,
          });
          assert.equal(updated.status, 200, JSON.stringify(updated.body));
          assert.equal(updated.body.event.schedule.length, 2);
          now = new Date("2026-12-23T06:00:00Z");
          assert.equal(
            (await http(null, "/" + id)).body.event.status,
            "PUBLISHED",
          );
          now = new Date("2026-12-24T00:00:00Z");
          assert.equal(
            (await http(null, "/" + id)).body.event.status,
            "PASSED",
          );
          now = new Date("2026-12-24T09:00:00Z");
          assert.equal((await http(null, "/" + id)).status, 404);
          now = new Date("2026-12-22T16:00:00Z");
        },
      );
      await t.test(
        "same-day showtimes and mixed schedules preserve identity and exact intervals",
        async () => {
          now = new Date("2026-12-22T16:00:00Z");
          const title = "Same-day showtimes " + suffix;
          const schedule = [
            {
              startsAt: "2026-12-22T18:00:00Z",
              endsAt: "2026-12-22T19:00:00Z",
            },
            {
              startsAt: "2026-12-22T23:00:00Z",
              endsAt: "2026-12-23T01:00:00Z",
            },
          ];
          const input = { ...published, title, schedule };
          const created = await http("owner", firstPath, "POST", input);
          assert.equal(created.status, 201, JSON.stringify(created.body));
          const id = created.body.event.id;
          assert.equal(created.body.event.schedule.length, 2);
          assert.equal(created.body.event.startsAt, "2026-12-22T18:00:00.000Z");
          assert.equal(created.body.event.endsAt, "2026-12-23T01:00:00.000Z");
          assert.equal(
            created.body.event.archiveAt,
            "2026-12-23T09:00:00.000Z",
          );
          const query = "?search=" + encodeURIComponent(title);
          assert.equal(
            (
              await http(
                null,
                query + "&from=2026-12-22T20:00:00Z&to=2026-12-22T22:00:00Z",
              )
            ).body.total,
            0,
          );
          assert.equal(
            (
              await http(
                null,
                query + "&from=2026-12-22T23:00:00Z&to=2026-12-23T00:00:00Z",
              )
            ).body.total,
            1,
          );
          now = new Date("2026-12-22T20:00:00Z");
          assert.equal(
            (await http(null, "/" + id)).body.event.status,
            "PUBLISHED",
          );
          now = new Date("2026-12-22T16:00:00Z");
          for (const invalid of [
            [schedule[0], schedule[0]],
            [schedule[1], schedule[0]],
            [
              schedule[0],
              {
                startsAt: "2026-12-22T18:30:00Z",
                endsAt: "2026-12-22T20:00:00Z",
              },
            ],
            [
              schedule[0],
              {
                startsAt: "2026-12-24T18:00:00Z",
                endsAt: "2026-12-24T20:00:00Z",
              },
            ],
          ]) {
            assert.equal(
              (
                await http("owner", firstPath, "POST", {
                  ...input,
                  schedule: invalid,
                })
              ).status,
              400,
            );
          }
          const mixed = [
            ...schedule,
            {
              startsAt: "2026-12-23T18:00:00Z",
              endsAt: "2026-12-23T20:00:00Z",
            },
          ];
          const updated = await http("owner", firstPath + "/" + id, "PATCH", {
            ...input,
            schedule: mixed,
            version: created.body.event.version,
          });
          assert.equal(updated.status, 200, JSON.stringify(updated.body));
          assert.equal(updated.body.event.id, id);
          assert.equal(updated.body.event.schedule.length, 3);
          const manual = await http("admin", "/admin", "POST", {
            ...input,
            title: "Admin showtimes " + suffix,
            hostName: "Geaux337",
          });
          assert.equal(manual.status, 201, JSON.stringify(manual.body));
          const edited = await http(
            "admin",
            "/admin/" + manual.body.event.id,
            "PATCH",
            {
              ...input,
              title: "Admin showtimes " + suffix,
              schedule: mixed,
              hostName: "Geaux337",
              version: manual.body.event.version,
            },
          );
          assert.equal(edited.status, 200, JSON.stringify(edited.body));
          assert.equal(edited.body.event.id, manual.body.event.id);
          assert.equal(edited.body.event.schedule.length, 3);
          now = new Date("2026-12-23T21:00:00Z");
          assert.equal(
            (await http(null, "/" + id)).body.event.status,
            "PASSED",
          );
          now = new Date("2026-12-24T09:00:00Z");
          assert.equal((await http(null, "/" + id)).status, 404);
          now = new Date("2026-12-22T16:00:00Z");
        },
      );
      await t.test(
        "admin-managed categories are persisted, public, usable by both publishers and protected",
        async () => {
          now = new Date("2026-12-22T16:00:00Z");
          const label = "Workshops " + suffix;
          const key = "WORKSHOPS_" + suffix.toUpperCase();
          const before = await http(null, "/categories");
          assert.equal(before.status, 200);
          assert.ok(
            before.body.categories.some(
              (row: { id: string }) => row.id === "ARTS",
            ),
          );
          assert.equal(
            (await http(null, "/admin/categories", "POST", { label })).status,
            401,
          );
          assert.equal(
            (await http("owner", "/admin/categories", "POST", { label }))
              .status,
            403,
          );
          assert.equal(
            (await http("admin", "/admin/categories", "POST", { label: "All" }))
              .status,
            400,
          );
          const created = await http("admin", "/admin/categories", "POST", {
            label,
          });
          assert.equal(created.status, 201, JSON.stringify(created.body));
          assert.deepEqual(created.body.category, { id: key, label });
          assert.equal(
            (
              await http("admin", "/admin/categories", "POST", {
                label: label.toUpperCase(),
              })
            ).status,
            409,
          );
          const after = await http(null, "/categories");
          assert.ok(
            after.body.categories.some((row: { id: string }) => row.id === key),
          );
          assert.equal(
            (
              await http("owner", firstPath, "POST", {
                ...draft,
                category: "NONEXISTENT",
              })
            ).status,
            400,
          );
          const adminEvent = await http("admin", "/admin", "POST", {
            ...published,
            title: "Admin workshop " + suffix,
            category: key,
            hostName: "Geaux337",
          });
          assert.equal(adminEvent.status, 201, JSON.stringify(adminEvent.body));
          const organizerEvent = await http("owner", firstPath, "POST", {
            ...published,
            title: "Organizer workshop " + suffix,
            category: key,
          });
          assert.equal(
            organizerEvent.status,
            201,
            JSON.stringify(organizerEvent.body),
          );
          const feed = await http(null, "?category=" + key);
          assert.equal(feed.body.total, 2);
          assert.ok(
            feed.body.events.every(
              (row: { categoryLabel: string }) => row.categoryLabel === label,
            ),
          );
          assert.equal(
            (await http(null, "/" + adminEvent.body.event.id)).body.event
              .categoryLabel,
            label,
          );
        },
      );
      await t.test(
        "batch request IDs are scoped and retry-safe; duplication creates an independent draft",
        async () => {
          now = new Date("2026-12-22T16:00:00Z");
          const requestId = randomUUID();
          const input = {
            ...published,
            title: "Batch retry " + suffix,
            requestId,
            schedule: [
              {
                startsAt: "2026-12-22T18:00:00Z",
                endsAt: "2026-12-22T21:00:00Z",
              },
              {
                startsAt: "2026-12-23T18:00:00Z",
                endsAt: "2026-12-23T23:00:00Z",
              },
            ],
          };
          const created = await http("owner", firstPath, "POST", input);
          assert.equal(created.status, 201, JSON.stringify(created.body));
          assert.equal(created.body.event.id, requestId);
          const replay = await http("owner", firstPath, "POST", input);
          assert.equal(replay.status, 201);
          assert.equal(replay.body.event.id, requestId);
          assert.equal(
            (await http("second", secondPath, "POST", input)).status,
            409,
          );
          assert.equal(
            (await http("staff", firstPath, "POST", input)).status,
            403,
          );
          const other = await http("owner", firstPath, "POST", {
            ...input,
            requestId: randomUUID(),
            title: "Another " + suffix,
          });
          assert.equal(other.status, 201);
          assert.notEqual(other.body.event.id, requestId);
          const duplicateId = randomUUID();
          const path = firstPath + "/" + requestId + "/duplicate";
          const body = {
            version: created.body.event.version,
            requestId: duplicateId,
          };
          assert.equal((await http(null, path, "POST", body)).status, 401);
          assert.equal((await http("staff", path, "POST", body)).status, 403);
          assert.equal(
            (
              await http(
                "second",
                secondPath + "/" + requestId + "/duplicate",
                "POST",
                body,
              )
            ).status,
            404,
          );
          assert.equal(
            (
              await http(
                "admin",
                "/admin/" + requestId + "/duplicate",
                "POST",
                body,
              )
            ).status,
            403,
          );
          assert.equal(
            (await http("owner", path, "POST", { ...body, version: 99 }))
              .status,
            409,
          );
          const copied = await http("owner", path, "POST", body);
          assert.equal(copied.status, 201, JSON.stringify(copied.body));
          assert.equal(copied.body.event.id, duplicateId);
          assert.equal(copied.body.event.status, "DRAFT");
          assert.equal(copied.body.event.requestedPromotionPlan, "STANDARD");
          assert.equal(copied.body.event.promotionGrant, null);
          assert.deepEqual(
            copied.body.event.schedule,
            created.body.event.schedule,
          );
          assert.equal(copied.body.event.metrics.views, 0);
          assert.equal((await http(null, "/" + duplicateId)).status, 404);
          const repeated = await http("owner", path, "POST", body);
          assert.equal(repeated.status, 201);
          assert.equal(repeated.body.event.id, duplicateId);
          const admin = await http("admin", "/admin", "POST", {
            ...input,
            requestId: randomUUID(),
            hostName: "Geaux337",
          });
          assert.equal(admin.status, 201);
          const adminCopy = await http(
            "admin",
            "/admin/" + admin.body.event.id + "/duplicate",
            "POST",
            { version: 0, requestId: randomUUID() },
          );
          assert.equal(adminCopy.status, 201);
          assert.equal(adminCopy.body.event.status, "DRAFT");
          assert.equal(adminCopy.body.event.organizationId, null);
        },
      );
      await t.test(
        "draft cleanup is admin-only, atomic, and protects published, organizer-owned and stale records",
        async () => {
          const path = "/admin/drafts/delete";
          const create = async (title: string) => {
            const response = await http("admin", "/admin", "POST", {
              ...draft,
              title,
              hostName: "Geaux337",
            });
            assert.equal(response.status, 201);
            return {
              id: response.body.event.id as string,
              version: response.body.event.version as number,
            };
          };
          const firstDraft = await create("Obsolete first " + suffix);
          const secondDraft = await create("Obsolete second " + suffix);
          const payload = {
            events: [firstDraft, secondDraft],
            reason: "Duplicate older listings",
            confirmed: true,
          };
          assert.equal((await http(null, path, "POST", payload)).status, 401);
          for (const actor of ["owner", "neighbor", "staff"] as const)
            assert.equal(
              (await http(actor, path, "POST", payload)).status,
              403,
            );
          assert.equal(
            (
              await http("admin", path, "POST", {
                ...payload,
                confirmed: false,
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await http("admin", path, "POST", {
                ...payload,
                events: [firstDraft, firstDraft],
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await http("admin", path, "POST", {
                ...payload,
                events: [firstDraft, { ...secondDraft, version: 99 }],
              })
            ).status,
            409,
          );
          const ownerDraft = await http("owner", firstPath, "POST", {
            ...draft,
            title: "Protected owner draft " + suffix,
          });
          assert.equal(ownerDraft.status, 201);
          assert.equal(
            (
              await http("admin", path, "POST", {
                ...payload,
                events: [
                  firstDraft,
                  {
                    id: ownerDraft.body.event.id,
                    version: ownerDraft.body.event.version,
                  },
                ],
              })
            ).status,
            409,
          );
          const live = await http("admin", "/admin", "POST", {
            ...published,
            title: "Protected live event " + suffix,
            hostName: "Geaux337",
            requestedPromotionPlan: "STANDARD",
          });
          assert.equal(live.status, 201);
          assert.equal(
            (
              await http("admin", path, "POST", {
                ...payload,
                events: [
                  firstDraft,
                  { id: live.body.event.id, version: live.body.event.version },
                ],
              })
            ).status,
            409,
          );
          assert.equal(
            await prisma.event.count({
              where: { id: { in: [firstDraft.id, secondDraft.id] } },
            }),
            2,
          );
          assert.equal(
            (
              await prisma.event.findUniqueOrThrow({
                where: { id: firstDraft.id },
              })
            ).version,
            firstDraft.version,
          );
          const result = await http("admin", path, "POST", payload);
          assert.equal(result.status, 200, JSON.stringify(result.body));
          assert.deepEqual(result.body.deletedIds, [
            firstDraft.id,
            secondDraft.id,
          ]);
          assert.equal(
            await prisma.event.count({
              where: { id: { in: [firstDraft.id, secondDraft.id] } },
            }),
            0,
          );
          assert.equal(
            await prisma.eventStatusHistory.count({
              where: { eventId: { in: [firstDraft.id, secondDraft.id] } },
            }),
            0,
          );
          assert.equal(
            (await http("admin", "/admin/" + firstDraft.id)).status,
            404,
          );
          assert.equal(
            (await http("admin", "/admin/" + live.body.event.id)).status,
            200,
          );
          assert.equal(
            (await http("admin", path, "POST", payload)).status,
            409,
          );
        },
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      const users = { clerkUserId: { in: Object.values(subjects) } };
      const applications = { user: users };
      await prisma.eventEngagement.deleteMany({
        where: { event: { createdBy: users } },
      });
      await prisma.dailyActiveUser.deleteMany({ where: { user: users } });
      await prisma.savedEvent.deleteMany({
        where: { OR: [{ user: users }, { event: { createdBy: users } }] },
      });
      await prisma.eventStatusHistory.deleteMany({
        where: { event: { createdBy: users } },
      });
      await prisma.eventPromotion.deleteMany({
        where: { event: { createdBy: users } },
      });
      await prisma.eventSchedule.deleteMany({
        where: { event: { createdBy: users } },
      });
      await prisma.event.deleteMany({ where: { createdBy: users } });
      await prisma.eventCategory.deleteMany({
        where: { id: "WORKSHOPS_" + suffix.toUpperCase() },
      });
      await prisma.organizationMembership.deleteMany({
        where: { organization: { application: applications } },
      });
      await prisma.organization.deleteMany({
        where: { application: applications },
      });
      await prisma.organizerApplication.deleteMany({ where: applications });
      await prisma.user.deleteMany({ where: users });
      await prisma.$disconnect();
    }
  },
);
