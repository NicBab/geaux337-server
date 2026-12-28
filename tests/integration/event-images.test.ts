import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import sharp from "sharp";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client.js";
import { createApp } from "../../src/app.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createAuthService } from "../../src/modules/auth/auth.service.js";
import { createOrganizationRepository } from "../../src/modules/organizations/organizations.repository.js";
import { createOrganizationService } from "../../src/modules/organizations/organizations.service.js";
import { createEventRepository } from "../../src/modules/events/events.repository.js";
import { createEventService } from "../../src/modules/events/events.service.js";
import { createImageRepository } from "../../src/modules/events/images/images.repository.js";
import { createImageService } from "../../src/modules/events/images/images.service.js";
import { optimizeImage } from "../../src/platform/image-processing.js";
import type { R2Storage } from "../../src/platform/r2-storage.js";

const database = process.env.TEST_DATABASE_URL;
const image = () =>
  sharp({
    create: { width: 1800, height: 1200, channels: 3, background: "#7354cc" },
  })
    .png()
    .withMetadata()
    .toBuffer();

test("image processing re-encodes cover images without metadata or enlargement", async () => {
  const result = await optimizeImage(await image());
  assert.equal(result.width, 1800);
  assert.equal(result.height, 1200);
  for (const variant of result.variants) {
    const metadata = await sharp(variant.data).metadata();
    assert.equal(metadata.format, "webp");
    assert.equal(metadata.width, variant.width);
    assert.ok(!metadata.exif && !metadata.icc);
  }
  const small = await optimizeImage(
    await sharp({
      create: { width: 20, height: 10, channels: 3, background: "red" },
    })
      .jpeg()
      .toBuffer(),
  );
  for (const variant of small.variants)
    assert.equal((await sharp(variant.data).metadata()).width, 20);
  for (const bytes of [
    Buffer.alloc(0),
    Buffer.from("<svg/>"),
    Buffer.alloc(10 * 1024 * 1024 + 1),
    Buffer.from([255, 216, 255, 0]),
  ]) {
    await assert.rejects(optimizeImage(bytes), /Choose|Unable/);
  }
});

test(
  "event cover uploads, tenant authorization, private drafts, publication and moderation",
  { skip: !database },
  async (t) => {
    assert.ok(database);
    assert.notEqual(database, process.env.DATABASE_URL);
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database }),
    });
    const names = ["owner", "second", "staff", "neighbor", "admin"] as const;
    type Name = (typeof names)[number];
    const suffix = randomUUID().replaceAll("-", "");
    const subjects = Object.fromEntries(
      names.map((name) => [name, "user_" + name + "_" + suffix]),
    ) as Record<Name, string>;
    const verify = async (token: string) =>
      names.find((name) => token === "test." + name + ".signature")
        ? subjects[token.split(".")[1] as Name]
        : null;
    const auth = createAuthService(createAuthRepository(prisma));
    const organizations = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [subjects.admin],
    });
    const privateObjects = new Map<string, Buffer>();
    const publicObjects = new Map<string, Buffer>();
    let failCopy = false;
    const storage: R2Storage = {
      publicBaseUrl: "https://images.example.test",
      async putPrivate(key, data) {
        privateObjects.set(key, data);
      },
      async getPrivate(key) {
        const data = privateObjects.get(key);
        assert.ok(data);
        return data;
      },
      async copyToPublic(source, target) {
        const data = privateObjects.get(source);
        assert.ok(data);
        if (failCopy && target.endsWith("/800.webp"))
          throw new Error("Simulated storage outage");
        publicObjects.set(target, data);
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
      organizations,
      auth,
      adminSubjects: [subjects.admin],
      images: createImageService(createImageRepository(prisma), storage),
      clock: () => new Date("2026-12-22T16:00:00Z"),
    });
    const server = createApp({
      databaseProbe: async () => true,
      authService: auth,
      organizationService: organizations,
      eventService: events,
      verifySession: verify,
      authorizedParties: ["http://localhost:3001"],
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = "http://127.0.0.1:" + address.port + "/api/v1/events";
    const png = await image();
    async function http(
      subject: Name | null,
      path: string,
      method = "GET",
      data?: object | Buffer,
    ) {
      const binary = Buffer.isBuffer(data);
      const response = await fetch(base + path, {
        method,
        headers: {
          ...(subject
            ? { Authorization: "Bearer test." + subject + ".signature" }
            : {}),
          ...(data
            ? {
                "Content-Type": binary
                  ? "application/octet-stream"
                  : "application/json",
              }
            : {}),
        },
        body: data
          ? binary
            ? new Uint8Array(data as Buffer)
            : JSON.stringify(data)
          : undefined,
      });
      return {
        status: response.status,
        body: await response.json(),
        cache: response.headers.get("Cache-Control"),
      };
    }
    async function fixture(name: "owner" | "second") {
      const owner = await auth.ensureIdentity(subjects[name]);
      const application = await prisma.organizerApplication.create({
        data: {
          userId: owner.id,
          organization: name + " " + suffix,
          contactEmail: "owner@example.test",
          eventFocus: "Art",
          message: "",
          verifiedPhone: "+13375550101",
          smsConsentAt: new Date(),
          status: "ACTIVE",
          activatedAt: new Date(),
          approvedOrganization: {
            create: {
              name: name + " " + suffix,
              contactEmail: "owner@example.test",
              memberships: { create: { userId: owner.id, role: "OWNER" } },
            },
          },
        },
        include: { approvedOrganization: true },
      });
      assert.ok(application.approvedOrganization);
      return application.approvedOrganization.id;
    }
    try {
      const first = await fixture("owner");
      const second = await fixture("second");
      const staff = await auth.ensureIdentity(subjects.staff);
      await prisma.organizationMembership.create({
        data: { organizationId: first, userId: staff.id, role: "STAFF" },
      });
      const path = "/organizations/" + first;
      const other = "/organizations/" + second;
      const draft = {
        title: "Cover test " + suffix,
        description: "A local event.",
        category: "ARTS",
        city: "Lafayette",
        venueName: "Test venue",
        address: "Test address",
        startsAt: "2026-12-22T22:00:00Z",
        endsAt: "2026-12-23T04:00:00Z",
        intent: "DRAFT",
      };
      let imageId = "",
        eventId = "",
        version = 0;
      await t.test(
        "authenticate and scope uploads and previews; reject invalid files",
        async () => {
          assert.equal(
            (await http(null, path + "/images", "POST", png)).status,
            401,
          );
          assert.equal(
            (await http("neighbor", "/admin/images", "POST", png)).status,
            403,
          );
          assert.ok(
            [403, 404].includes(
              (await http("staff", path + "/images", "POST", png)).status,
            ),
          );
          assert.ok(
            [403, 404].includes(
              (await http("second", path + "/images", "POST", png)).status,
            ),
          );
          assert.equal(
            (
              await http(
                "owner",
                path + "/images",
                "POST",
                Buffer.from("invalid"),
              )
            ).status,
            400,
          );
          const upload = await http("owner", path + "/images", "POST", png);
          assert.equal(upload.status, 201, JSON.stringify(upload.body));
          assert.equal(upload.cache, "no-store");
          imageId = upload.body.imageId;
          assert.match(upload.body.previewDataUrl, /^data:image\/webp;base64,/);
          assert.equal(privateObjects.size, 3);
          assert.equal(publicObjects.size, 0);
          assert.equal(
            (await http("owner", path + "/images/" + imageId)).status,
            200,
          );
          assert.equal(
            (await http("second", other + "/images/" + imageId)).status,
            404,
          );
          assert.equal(
            (await http("admin", "/admin/images/" + imageId)).status,
            404,
          );
          assert.equal(
            (await http("second", other, "POST", { ...draft, imageId })).status,
            404,
          );
        },
      );
      await t.test(
        "save a private draft; allow admin preview; no public image ID or URL yet",
        async () => {
          const saved = await http("owner", path, "POST", {
            ...draft,
            imageId,
          });
          assert.equal(saved.status, 201, JSON.stringify(saved.body));
          eventId = saved.body.event.id;
          version = saved.body.event.version;
          assert.equal(saved.body.event.imageId, imageId);
          assert.equal(saved.body.event.imageUrl, null);
          assert.equal(publicObjects.size, 0);
          assert.equal((await http(null, "/" + eventId)).status, 404);
          assert.equal(
            (await http("admin", "/admin/images/" + imageId)).status,
            200,
          );
          assert.equal(
            (await http("owner", path, "POST", { ...draft, imageId })).status,
            404,
          );
        },
      );
      await t.test(
        "failed object copy leaves draft intact; successful publish returns only public derivatives",
        async () => {
          failCopy = true;
          const write = { ...draft, imageId, version, intent: "PUBLISH" };
          assert.equal(
            (await http("owner", path + "/" + eventId, "PATCH", write)).status,
            503,
          );
          assert.equal(publicObjects.size, 0);
          assert.equal((await http(null, "/" + eventId)).status, 404);
          failCopy = false;
          const published = await http(
            "owner",
            path + "/" + eventId,
            "PATCH",
            write,
          );
          assert.equal(published.status, 200, JSON.stringify(published.body));
          version = published.body.event.version;
          assert.equal(publicObjects.size, 3);
          const visible = await http(null, "/" + eventId);
          assert.equal(visible.status, 200);
          assert.equal(visible.body.event.imageId, undefined);
          for (const [field, width] of [
            ["imageUrl", 800],
            ["imageThumbnailUrl", 320],
            ["imageDetailUrl", 1600],
          ] as const) {
            const url = visible.body.event[field] as string;
            assert.ok(url.startsWith(storage.publicBaseUrl + "/events/"));
            assert.ok(url.endsWith("/" + width + ".webp"));
            assert.ok(publicObjects.has(new URL(url).pathname.slice(1)));
          }
          const update = await http("owner", path + "/" + eventId, "PATCH", {
            ...write,
            version,
          });
          assert.equal(update.status, 200);
          assert.equal(
            update.body.event.imageUrl,
            published.body.event.imageUrl,
          );
          assert.equal(publicObjects.size, 3);
          version = update.body.event.version;
        },
      );
      await t.test(
        "admin unpublish and restore; external URL replacement cleans prior public objects",
        async () => {
          const moderation = "/admin/" + eventId + "/moderate";
          const removed = await http("admin", moderation, "POST", {
            action: "UNPUBLISH",
            reason: "Test review",
            version,
          });
          assert.equal(removed.status, 200, JSON.stringify(removed.body));
          assert.equal(publicObjects.size, 0);
          assert.equal(privateObjects.size, 3);
          assert.equal((await http(null, "/" + eventId)).status, 404);
          assert.equal(
            (await http("admin", "/admin/images/" + imageId)).status,
            200,
          );
          const restored = await http("admin", moderation, "POST", {
            action: "PUBLISH",
            reason: "Test restore",
            version: removed.body.event.version,
          });
          assert.equal(restored.status, 200, JSON.stringify(restored.body));
          assert.equal(publicObjects.size, 3);
          const external = await http("owner", path + "/" + eventId, "PATCH", {
            ...draft,
            intent: "PUBLISH",
            imageId: null,
            imageUrl: "https://example.test/cover.jpg",
            version: restored.body.event.version,
          });
          assert.equal(external.status, 200, JSON.stringify(external.body));
          assert.equal(external.body.event.imageId, null);
          assert.equal(
            external.body.event.imageUrl,
            "https://example.test/cover.jpg",
          );
          assert.equal(publicObjects.size, 0);
          assert.equal(
            (
              await http("owner", path + "/" + eventId, "PATCH", {
                ...draft,
                intent: "PUBLISH",
                imageUrl: restored.body.event.imageUrl,
                version: external.body.event.version,
              })
            ).status,
            400,
          );
        },
      );
      await t.test(
        "admin own upload and event publication, and upload request size/type bounds",
        async () => {
          const upload = await http("admin", "/admin/images", "POST", png);
          assert.equal(upload.status, 201);
          const event = await http("admin", "/admin", "POST", {
            ...draft,
            intent: "PUBLISH",
            hostName: "Geaux337",
            imageId: upload.body.imageId,
          });
          assert.equal(event.status, 201, JSON.stringify(event.body));
          assert.equal(publicObjects.size, 3);
          assert.equal(
            (await http("admin", "/admin/images", "POST", { not: "a file" }))
              .status,
            415,
          );
          assert.equal(
            (
              await http(
                "admin",
                "/admin/images",
                "POST",
                Buffer.alloc(10 * 1024 * 1024 + 1),
              )
            ).status,
            413,
          );
        },
      );
      await t.test(
        "duplicate creates independent private cover variants and retry does not copy again",
        async () => {
          const upload = await http("owner", path + "/images", "POST", png);
          assert.equal(upload.status, 201);
          const source = await http("owner", path, "POST", {
            ...draft,
            imageId: upload.body.imageId,
            intent: "PUBLISH",
          });
          assert.equal(source.status, 201);
          const priorPrivate = privateObjects.size;
          const priorPublic = publicObjects.size;
          const requestId = randomUUID();
          const body = { version: 0, requestId };
          const duplicatePath =
            path + "/" + source.body.event.id + "/duplicate";
          assert.equal(
            (
              await http(
                "second",
                other + "/" + source.body.event.id + "/duplicate",
                "POST",
                body,
              )
            ).status,
            404,
          );
          const copied = await http("owner", duplicatePath, "POST", body);
          assert.equal(copied.status, 201, JSON.stringify(copied.body));
          assert.notEqual(copied.body.event.imageId, upload.body.imageId);
          assert.equal(copied.body.event.imageUrl, null);
          assert.equal(privateObjects.size, priorPrivate + 3);
          assert.equal(publicObjects.size, priorPublic);
          for (const width of [320, 800, 1600])
            assert.deepEqual(
              privateObjects.get(
                "event-images/" +
                  copied.body.event.imageId +
                  "/" +
                  width +
                  ".webp",
              ),
              privateObjects.get(
                "event-images/" + upload.body.imageId + "/" + width + ".webp",
              ),
            );
          assert.equal(
            (await http("owner", duplicatePath, "POST", body)).body.event.id,
            requestId,
          );
          assert.equal(privateObjects.size, priorPrivate + 3);
          const publish = await http("owner", path + "/" + requestId, "PATCH", {
            ...draft,
            imageId: copied.body.event.imageId,
            version: 0,
            intent: "PUBLISH",
          });
          assert.equal(publish.status, 200, JSON.stringify(publish.body));
          assert.notEqual(
            publish.body.event.imageUrl,
            source.body.event.imageUrl,
          );
          assert.equal(publicObjects.size, priorPublic + 3);
        },
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      const users = { clerkUserId: { in: Object.values(subjects) } };
      await prisma.eventStatusHistory.deleteMany({
        where: { event: { createdBy: users } },
      });
      await prisma.event.deleteMany({ where: { createdBy: users } });
      await prisma.eventImage.deleteMany({
        where: { uploadedBy: { clerkUserId: { in: Object.values(subjects) } } },
      });
      await prisma.organizationMembership.deleteMany({
        where: { organization: { application: { user: users } } },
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
