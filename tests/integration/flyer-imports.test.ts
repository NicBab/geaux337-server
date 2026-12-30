import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { createImageRepository } from "../../src/modules/events/images/images.repository.js";
import { createImageService } from "../../src/modules/events/images/images.service.js";
import type { R2Storage } from "../../src/platform/r2-storage.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client.js";
import { createApp } from "../../src/app.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createAuthService } from "../../src/modules/auth/auth.service.js";
import { createOrganizationRepository } from "../../src/modules/organizations/organizations.repository.js";
import { createOrganizationService } from "../../src/modules/organizations/organizations.service.js";
import { createEventRepository } from "../../src/modules/events/events.repository.js";
import { createEventService } from "../../src/modules/events/events.service.js";
import { createWebIngestion } from "../../src/modules/events/imports/web-ingestion.service.js";
import {
  readFlyer,
  centralDate,
} from "../../src/modules/events/imports/flyer.service.js";

const db = process.env.TEST_DATABASE_URL;
const image = async () =>
  (
    await sharp({
      create: { width: 20, height: 20, channels: 3, background: "yellow" },
    })
      .png()
      .toBuffer()
  ).toString("base64");
const extracted = {
  title: "Test concert",
  hostName: null,
  description: null,
  category: "MUSIC",
  startLocal: "2027-01-02T20:00",
  endLocal: null,
  venueName: null,
  address: null,
  city: "Lafayette",
  ageInfo: null,
  ticketUrl: null,
  priceCents: null,
  admissionMode: null,
  warnings: [],
};

test("Flyer normalization accepts only valid bounded images and provider output", async () => {
  const normalized = await readFlyer(await image());
  assert.equal(normalized.bytes.subarray(8, 12).toString(), "WEBP");
  assert.equal(centralDate(new Date("2027-01-01T02:00:00Z")), "2026-12-31");
  await assert.rejects(readFlyer("not an image"));
  const input = {
    imageBase64: normalized.bytes.toString("base64"),
    caption: "",
    venue: "",
    categories: ["MUSIC"],
    referenceDate: "2026-12-30",
  };
  const client = createWebIngestion(
    "http://127.0.0.1:8765",
    "secret",
    async (url, init) => {
      assert.equal(url, "http://127.0.0.1:8765/v1/flyer-extract");
      assert.equal(
        new Headers(init?.headers).get("Authorization"),
        "Bearer secret",
      );
      return Response.json({
        events: [extracted, { ...extracted, title: "Second" }],
        warnings: [],
      });
    },
  );
  assert.equal((await client.extractFlyer(input)).events.length, 2);
  const bad = createWebIngestion("http://127.0.0.1:8765", "secret", async () =>
    Response.json({
      events: [{ ...extracted, intent: "PUBLISH" }],
      warnings: [],
    }),
  );
  await assert.rejects(bad.extractFlyer(input));
});

test(
  "Clerk flyer preview is read-only; reviewed draft saves without artwork and cannot enrich a match",
  { skip: !db },
  async () => {
    assert.ok(db);
    assert.notEqual(db, process.env.DATABASE_URL);
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: db }),
    });
    const admin = "flyer_admin_" + randomUUID();
    const auth = createAuthService(createAuthRepository(prisma));
    const organizations = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [admin],
    });
    const title = "Flyer test " + randomUUID();
    let providerCalls = 0;
    const ingestion = createWebIngestion(
      "http://127.0.0.1:8765",
      "secret",
      async () => {
        providerCalls++;
        return Response.json({
          events: [{ ...extracted, title }],
          warnings: [],
        });
      },
    );
    const privateObjects = new Map<string, Buffer>();
    const publicObjects = new Map<string, Buffer>();
    const storage: R2Storage = {
      publicBaseUrl: "https://images.example.test",
      async putPrivate(key, data) {
        privateObjects.set(key, data);
      },
      async getPrivate(key) {
        const value = privateObjects.get(key);
        assert.ok(value);
        return value;
      },
      async copyToPublic(source, target) {
        const value = privateObjects.get(source);
        assert.ok(value);
        publicObjects.set(target, value);
      },
      async deletePrivate(key) {
        privateObjects.delete(key);
      },
      async deletePublic(key) {
        publicObjects.delete(key);
      },
    };
    const events = createEventService({
      repository: createEventRepository(prisma),
      auth,
      organizations,
      adminSubjects: [admin],
      webIngestion: ingestion,
      images: createImageService(createImageRepository(prisma), storage),
      clock: () => new Date("2026-12-30T10:00:00Z"),
    });
    const server = createApp({
      authService: auth,
      eventService: events,
      databaseProbe: async () => true,
      verifySession: async (token) =>
        token === "test.admin.token"
          ? admin
          : token === "test.neighbor.token"
            ? "flyer_neighbor"
            : null,
      authorizedParties: [],
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const send = (path: string, payload: object, token = "test.admin.token") =>
      fetch(
        "http://127.0.0.1:" +
          address.port +
          "/api/v1/events/admin/imports/" +
          path,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify(payload),
        },
      );
    try {
      const imageBase64 = await image();
      const input = { imageBase64, caption: "", venue: "" };
      assert.equal(
        (await send("flyer-extract", input, "test.neighbor.token")).status,
        403,
      );
      assert.equal(providerCalls, 0);
      assert.equal(
        (await send("flyer-extract", { ...input, imageBase64: "broken" }))
          .status,
        400,
      );
      assert.equal((await send("flyer-extract", input)).status, 200);
      assert.equal(providerCalls, 1);
      assert.equal(await prisma.event.count({ where: { title } }), 0);
      const row = {
        source: "LOCAL_LISTING",
        externalId: "ignored",
        sourceUrl: "https://geaux337.com/",
        title,
        category: "MUSIC",
        city: "Lafayette",
        startsAt: "2027-01-03T02:00:00Z",
        venueName: "Flyer venue " + randomUUID(),
        priceCents: null,
      };
      const req = {
        imageBase64,
        sourceUrl: null,
        reuseAuthorized: false,
        candidates: [row],
      };
      const result = await send("flyer-drafts", req);
      assert.equal(result.status, 200);
      const saved = (await result.json()).results[0];
      assert.equal(saved.status, "CREATED", JSON.stringify(saved));
      assert.equal(saved.publishVersion, null);
      const retry = await send("flyer-drafts", {
        ...req,
        candidates: [{ ...row, priceCents: 1000, admissionMode: "AT_DOOR" }],
      });
      assert.equal((await retry.json()).results[0].status, "IMPORTED");
      const stored = await prisma.event.findUniqueOrThrow({
        where: { id: saved.eventId },
      });
      assert.equal(stored.status, "DRAFT");
      assert.equal(stored.imageId, null);
      assert.equal(stored.priceCents, null);
      assert.equal(privateObjects.size, 0);
      const approved = await send("flyer-drafts", {
        ...req,
        reuseAuthorized: true,
        candidates: [
          { ...row, title: title + " cover", startsAt: "2027-01-05T02:00:00Z" },
        ],
      });
      assert.equal(approved.status, 200);
      const approvedResult = (await approved.json()).results[0];
      assert.equal(
        approvedResult.status,
        "CREATED",
        JSON.stringify(approvedResult),
      );
      const approvedEvent = await prisma.event.findUniqueOrThrow({
        where: { id: approvedResult.eventId },
      });
      assert.ok(approvedEvent.imageId);
      assert.equal(privateObjects.size, 3);
      assert.equal(publicObjects.size, 0);
      assert.equal(approvedEvent.status, "DRAFT");
      assert.match(
        stored.importSourceUrl ?? "",
        /^https:\/\/geaux337.com\/#flyer-/,
      );
      assert.equal(
        (
          await send("flyer-drafts", {
            ...req,
            reuseAuthorized: false,
            candidates: [{ ...row, imageUrl: "https://example.com/image.jpg" }],
          })
        ).status,
        400,
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      const ids = (
        await prisma.event.findMany({
          where: { title: { startsWith: title } },
          select: { id: true },
        })
      ).map((row) => row.id);
      await prisma.eventStatusHistory.deleteMany({
        where: { eventId: { in: ids } },
      });
      await prisma.eventSchedule.deleteMany({
        where: { eventId: { in: ids } },
      });
      await prisma.event.deleteMany({ where: { id: { in: ids } } });
      await prisma.eventImage.deleteMany({
        where: { uploadedBy: { clerkUserId: admin } },
      });
      await prisma.user.deleteMany({ where: { clerkUserId: admin } });
      await prisma.$disconnect();
    }
  },
);
