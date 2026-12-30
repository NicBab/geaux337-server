import assert from "node:assert/strict";
import { googleDiscoverySchema } from "../../src/modules/events/imports/google-discovery.schemas.js";
import { test } from "node:test";
import {
  createWebIngestion,
  webDiscoverySchema,
} from "../../src/modules/events/imports/web-ingestion.service.js";

const input = { sourceId: "rocknbowl", days: 30 };
const row = {
  source: "LOCAL_LISTING",
  externalId: "test",
  sourceUrl: "https://www.rocknbowl.com/events/test",
  title: "Example test concert",
  category: "MUSIC",
  startsAt: "2027-01-02T01:00:00Z",
  city: "Lafayette",
  imageUrl: "https://example.test/cover.jpg",
  priceCents: 1500,
  admissionMode: "AT_DOOR",
};

test("web ingestion validates request and fixed authenticated internal endpoint", async () => {
  assert.equal(
    webDiscoverySchema.safeParse({ ...input, url: "https://evil.test" })
      .success,
    false,
  );
  let calls = 0;
  const client = createWebIngestion(
    "http://127.0.0.1:8765",
    "test-secret",
    async (url, options) => {
      calls++;
      assert.equal(url, "http://127.0.0.1:8765/v1/discover");
      assert.equal(options?.redirect, "error");
      assert.equal(
        new Headers(options?.headers).get("Authorization"),
        "Bearer test-secret",
      );
      assert.deepEqual(JSON.parse(String(options?.body)), input);
      return Response.json({ candidates: [row], skipped: 0 });
    },
  );
  const result = await client.discover(input);
  assert.equal(result.candidates[0]?.priceCents, 1500);
  await assert.rejects(client.discover({ ...input, sourceId: "constructor" }));
  assert.equal(calls, 1);
});

test("web ingestion rejects another host, unknown fields, provider errors and oversize responses", async () => {
  for (const response of [
    Response.json({
      candidates: [{ ...row, sourceUrl: "https://other.test/" }],
      skipped: 0,
    }),
    Response.json({ candidates: [{ ...row, intent: "PUBLISH" }], skipped: 0 }),
    Response.json({ candidates: [], skipped: 0 }, { status: 403 }),
    new Response("x".repeat(1024 * 1024 + 1)),
  ]) {
    const client = createWebIngestion(
      "http://127.0.0.1:8765",
      "test-secret",
      async () => response,
    );
    await assert.rejects(client.discover(input));
  }
});

import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client.js";
import { createApp } from "../../src/app.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createAuthService } from "../../src/modules/auth/auth.service.js";
import { createOrganizationRepository } from "../../src/modules/organizations/organizations.repository.js";
import { createOrganizationService } from "../../src/modules/organizations/organizations.service.js";
import { createEventRepository } from "../../src/modules/events/events.repository.js";
import { createEventService } from "../../src/modules/events/events.service.js";

const database = process.env.TEST_DATABASE_URL;
test(
  "Clerk admin only: registry and website discovery produce preview without storage",
  { skip: !database },
  async () => {
    assert.ok(database);
    assert.notEqual(database, process.env.DATABASE_URL);
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database }),
    });
    const admin = "web_admin_" + randomUUID();
    const neighbor = "web_neighbor_" + randomUUID();
    const auth = createAuthService(createAuthRepository(prisma));
    const organizations = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [admin],
    });
    let calls = 0;
    const uniqueRow = {
      ...row,
      title: "Test concert " + randomUUID(),
      externalId: randomUUID(),
    };
    const ingestion = createWebIngestion(
      "http://127.0.0.1:8765",
      "test-secret",
      async (url) => {
        calls++;
        return String(url).endsWith("/v1/sources")
          ? Response.json({
              sources: [
                {
                  id: "rocknbowl",
                  name: "Rock'n'Bowl",
                  kind: "VENUE",
                  url: "https://www.rocknbowl.com/lafayette",
                  status: "ENABLED",
                },
              ],
            })
          : Response.json({ candidates: [uniqueRow], skipped: 0 });
      },
    );
    const events = createEventService({
      repository: createEventRepository(prisma),
      organizations,
      auth,
      adminSubjects: [admin],
      webIngestion: ingestion,
      clock: () => new Date("2026-12-28T12:00:00Z"),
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
    async function request(path: string, token?: string, payload?: object) {
      return fetch(base + path, {
        method: payload ? "POST" : "GET",
        headers: {
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...(payload ? { "Content-Type": "application/json" } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
      });
    }
    try {
      assert.equal((await request("web-sources")).status, 401);
      assert.equal(
        (await request("web-sources", "test.neighbor.token")).status,
        403,
      );
      assert.equal(
        (await request("web-discover", "test.neighbor.token", input)).status,
        403,
      );
      assert.equal(calls, 0);
      assert.equal(
        (
          await request("web-discover", "test.admin.token", {
            ...input,
            url: "https://evil.test",
          })
        ).status,
        400,
      );
      assert.equal(calls, 0);
      assert.equal(
        (await request("web-sources", "test.admin.token")).status,
        200,
      );
      const result = await request("web-discover", "test.admin.token", input);
      assert.equal(result.status, 200);
      const data = await result.json();
      assert.equal(data.rows[0].candidate.title, uniqueRow.title);
      assert.equal(data.rows[0].match, null);
      assert.equal(
        await prisma.event.count({ where: { title: uniqueRow.title } }),
        0,
      );
      assert.equal(calls, 2);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await prisma.user.deleteMany({
        where: { clerkUserId: { in: [admin, neighbor] } },
      });
      await prisma.$disconnect();
    }
  },
);

test("beta venue source hosts remain fixed and pending sources cannot discover", async () => {
  for (const [sourceId, hostname] of [
    ["parc-sans-souci", "www.downtownlafayette.org"],
    ["parc-international", "www.downtownlafayette.org"],
    ["good-vibes", "www.socialentertainment.net"],
    ["chez-la-fete", "www.chezlafete.com"],
    ["social-entertainment", "www.socialentertainment.net"],
    ["lafayette-comedy", "www.lafayettecomedy.com"],
    ["moncus-park", "moncuspark.org"],
    ["cajundome", "www.cajundome.com"],
    ["heymann-center", "www.heymanncenter.com"],
  ] as const) {
    const request = { sourceId, days: 30 };
    const createClient = (sourceUrl: string) =>
      createWebIngestion("http://127.0.0.1:8765", "test-secret", async () =>
        Response.json({ candidates: [{ ...row, sourceUrl }], skipped: 0 }),
      );
    assert.equal(
      (await createClient(`https://${hostname}/event/test`).discover(request))
        .candidates.length,
      1,
    );
    await assert.rejects(
      createClient("https://unapproved.test/event/test").discover(request),
      /Unexpected publisher/,
    );
  }
  const client = createWebIngestion(
    "http://127.0.0.1:8765",
    "test-secret",
    async () => {
      assert.fail("Pending source must never call ingestion");
    },
  );
  for (const sourceId of ["blue-moon-saloon", "337-local", "acadiana-profile"])
    await assert.rejects(client.discover({ sourceId, days: 30 }));
});

const googleInput = { city: "Lafayette", topic: "music", days: 30 } as const;
const googleRow = {
  ...row,
  sourceUrl: "https://example.com/event",
  imageUrl: null,
  latitude: null,
  longitude: null,
};
const googleResponse = {
  candidates: [googleRow],
  skipped: 0,
  leads: [
    {
      title: "Venue post",
      url: "https://facebook.com/venue",
      reason: "Needs review",
    },
  ],
  query: "local events",
  providerRequests: 1,
};

test("Google search validates area, input, private transport and untrusted provider records", async () => {
  assert.equal(
    googleDiscoverySchema.safeParse({
      ...googleInput,
      url: "https://evil.test",
    }).success,
    false,
  );
  assert.equal(
    googleDiscoverySchema.safeParse({ ...googleInput, city: "Houston" })
      .success,
    false,
  );
  const client = createWebIngestion(
    "http://127.0.0.1:8765",
    "test-secret",
    async (url, options) => {
      assert.equal(url, "http://127.0.0.1:8765/v1/google-discover");
      assert.equal(
        new Headers(options?.headers).get("Authorization"),
        "Bearer test-secret",
      );
      assert.equal(options?.redirect, "error");
      assert.deepEqual(JSON.parse(String(options?.body)), googleInput);
      return Response.json(googleResponse);
    },
  );
  assert.equal((await client.discoverGoogle(googleInput)).leads.length, 1);
  for (const bad of [
    {
      ...googleResponse,
      candidates: [{ ...googleRow, imageUrl: "https://example.com/flyer.jpg" }],
    },
    { ...googleResponse, candidates: [{ ...googleRow, city: "Youngsville" }] },
    {
      ...googleResponse,
      leads: [{ title: "Bad URL", url: "https://127.0.0.1/", reason: "test" }],
    },
  ]) {
    await assert.rejects(
      createWebIngestion("http://127.0.0.1:8765", "test", async () =>
        Response.json(bad),
      ).discoverGoogle(googleInput),
    );
  }
});

test(
  "Google discovery is admin only; explicit draft save geocodes, stays draft and never enriches a match",
  { skip: !database },
  async () => {
    assert.ok(database);
    assert.notEqual(database, process.env.DATABASE_URL);
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database }),
    });
    const admin = "google_admin_" + randomUUID();
    const auth = createAuthService(createAuthRepository(prisma));
    const organizations = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [admin],
    });
    const uniqueRow = {
      ...googleRow,
      title: "Google test " + randomUUID(),
      externalId: randomUUID(),
      venueName: "Test hall " + randomUUID(),
      address: "123 Example St",
      priceCents: null,
      admissionMode: "UNKNOWN",
    };
    let calls = 0;
    const ingestion = createWebIngestion(
      "http://127.0.0.1:8765",
      "test-secret",
      async () => {
        calls++;
        return Response.json({ ...googleResponse, candidates: [uniqueRow] });
      },
    );
    const events = createEventService({
      repository: createEventRepository(prisma),
      organizations,
      auth,
      adminSubjects: [admin],
      webIngestion: ingestion,
      clock: () => new Date("2026-12-28T12:00:00Z"),
      searchLocations: async () => [
        {
          label: "123 Example St",
          city: "Lafayette",
          address: "123 Example St",
          latitude: 30.2,
          longitude: -92.02,
        },
      ],
    });
    const server = createApp({
      authService: auth,
      eventService: events,
      databaseProbe: async () => true,
      verifySession: async (token) =>
        token === "test.admin.token"
          ? admin
          : token === "test.neighbor.token"
            ? "neighbor"
            : null,
      authorizedParties: [],
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base =
      "http://127.0.0.1:" + address.port + "/api/v1/events/admin/imports/";
    const send = (path: string, payload: object, token = "test.admin.token") =>
      fetch(base + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify(payload),
      });
    try {
      assert.equal(
        (await send("google-discover", googleInput, "test.neighbor.token"))
          .status,
        403,
      );
      assert.equal(calls, 0);
      assert.equal(
        (await send("google-discover", { ...googleInput, city: "invalid" }))
          .status,
        400,
      );
      const preview = await send("google-discover", googleInput);
      assert.equal(preview.status, 200);
      const data = await preview.json();
      assert.equal(data.rows[0].candidate.latitude, 30.2);
      assert.equal(data.rows[0].match, null);
      assert.equal(
        await prisma.event.count({ where: { title: uniqueRow.title } }),
        0,
      );
      assert.equal(
        (
          await send("google-drafts", {
            candidates: [
              { ...uniqueRow, imageUrl: "https://example.com/cover.jpg" },
            ],
          })
        ).status,
        400,
      );
      const save = await send("google-drafts", { candidates: [uniqueRow] });
      assert.equal(save.status, 200);
      const saved = (await save.json()).results[0];
      assert.equal(saved.status, "CREATED", JSON.stringify(saved));
      assert.equal(saved.publishVersion, null);
      const retry = await send("google-drafts", {
        candidates: [
          { ...uniqueRow, priceCents: 2500, admissionMode: "AT_DOOR" },
        ],
      });
      assert.equal(retry.status, 200);
      assert.equal((await retry.json()).results[0].status, "IMPORTED");
      const stored = await prisma.event.findUniqueOrThrow({
        where: { id: saved.eventId },
      });
      assert.equal(stored.status, "DRAFT");
      assert.equal(stored.priceCents, null);
      assert.equal(stored.latitude, 30.2);
      assert.equal(stored.websiteUrl, null);
      assert.equal(
        await prisma.event.count({ where: { title: uniqueRow.title } }),
        1,
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      const items = await prisma.event.findMany({
        where: { title: uniqueRow.title },
        select: { id: true },
      });
      const ids = items.map((item) => item.id);
      await prisma.eventStatusHistory.deleteMany({
        where: { eventId: { in: ids } },
      });
      await prisma.eventSchedule.deleteMany({
        where: { eventId: { in: ids } },
      });
      await prisma.event.deleteMany({ where: { id: { in: ids } } });
      await prisma.user.deleteMany({ where: { clerkUserId: admin } });
      await prisma.$disconnect();
    }
  },
);
