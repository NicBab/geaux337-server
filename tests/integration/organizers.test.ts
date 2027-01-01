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

const database = process.env.TEST_DATABASE_URL;
test(
  "organizer application, admin approval, SMS failure recovery, one-time activation and authorization",
  { skip: !database },
  async () => {
    assert.ok(database);
    assert.notEqual(
      database,
      process.env.DATABASE_URL,
      "Use a separate, explicitly designated test database",
    );
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database }),
    });
    const suffix = randomUUID().replaceAll("-", "");
    const subjects = {
      owner: "user_owner_" + suffix,
      admin: "user_admin_" + suffix,
      stranger: "user_stranger_" + suffix,
      unverified: "user_unverified_" + suffix,
      rejected: "user_rejected_" + suffix,
    };
    const auth = createAuthService(createAuthRepository(prisma));
    const repository = createOrganizerRepository(prisma);
    let code = "";
    let sends = 0;
    let emails = 0;
    let acceptsSms = false;
    const fictionalPhone = "+13375550101";
    let ownerPhone = fictionalPhone;
    let testDelivery = false;
    const service = createOrganizerService({
      repository,
      auth,
      adminSubjects: [subjects.admin],
      activationSecret: "local-test-only-secret-not-for-production",
      clientUrl: "http://localhost:3001",
      contacts: async (subject) => ({
        phone:
          subject === subjects.unverified
            ? null
            : subject === subjects.owner
              ? ownerPhone
              : "+15550105678",
        email: "example@example.test",
      }),
      notifications: {
        isLocalTestRecipient: (to) => testDelivery && to === fictionalPhone,
        sms: async (to, body) => {
          assert.equal(to, ownerPhone);
          assert.match(body, /http:\/\/localhost:3001\/organizer\/activate/);
          code = body.match(/using code (\d{6})/)?.[1] ?? "";
          assert.equal(code.length, 6);
          sends++;
          return acceptsSms;
        },
        email: async () => {
          emails++;
          return true;
        },
      },
    });
    const tokens = new Map(
      Object.values(subjects).map((id, i) => [`test.token${i}.signature`, id]),
    );
    const server = createApp({
      databaseProbe: async () => true,
      authService: auth,
      organizerService: service,
      authorizedParties: ["http://localhost:3001"],
      verifySession: async (token) => tokens.get(token) ?? null,
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const base = `http://127.0.0.1:${addr.port}/api/v1/organizers/`;
    async function http(
      subject: keyof typeof subjects | null,
      path: string,
      body?: object,
    ) {
      const token = [...tokens].find(
        ([, id]) => subject && id === subjects[subject],
      )?.[0];
      const response = await fetch(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return {
        status: response.status,
        body: await response.json(),
        cacheControl: response.headers.get("Cache-Control"),
      };
    }
    const application = {
      organization: "Test studio",
      contact_email: "contact@example.test",
      event_focus: "Art class",
      message: "",
      smsConsent: true,
    };
    try {
      assert.equal((await http(null, "access")).status, 401);
      assert.equal((await http(null, "resend", {})).status, 401);
      const initialOwner = await http("owner", "access");
      assert.equal(initialOwner.status, 200);
      assert.equal(initialOwner.body.platformAdmin, false);
      assert.equal(initialOwner.body.organizerStatus, null);
      const adminAccess = await http("admin", "access");
      assert.equal(adminAccess.status, 200);
      assert.equal(adminAccess.body.platformAdmin, true);
      assert.equal(adminAccess.body.organizerStatus, null);
      assert.equal((await http("owner", "admin")).status, 403);
      assert.equal(
        (await http("unverified", "apply", application)).status,
        403,
      );
      assert.equal(
        (await http("owner", "apply", { ...application, platformAdmin: true }))
          .status,
        400,
      );
      assert.equal(
        (await http("owner", "apply", { ...application, smsConsent: false }))
          .status,
        400,
      );
      const [first, second] = await Promise.all([
        http("owner", "apply", application),
        http("owner", "apply", application),
      ]);
      assert.equal(first.status, 200);
      assert.equal(second.status, 200);
      assert.equal(first.body.application.id, second.body.application.id);
      const id = first.body.application.id as string;
      assert.equal(
        (await http("owner", "access")).body.organizerStatus,
        "PENDING",
      );
      assert.equal(
        await prisma.organization.count({ where: { applicationId: id } }),
        0,
      );
      assert.equal(
        (await http("owner", "admin/" + id + "/approve", {})).status,
        403,
      );
      assert.equal(
        (await http("owner", "activate", { code: "123456" })).status,
        403,
      );
      assert.equal(
        (await http("admin", "admin")).body.applications.some(
          (r: { id: string }) => r.id === id,
        ),
        true,
      );
      testDelivery = true;
      const approved = await http("admin", "admin/" + id + "/approve", {});
      assert.equal(approved.status, 200);
      assert.equal(approved.body.smsAccepted, false);
      assert.equal(approved.body.developmentCode, undefined);
      testDelivery = false;
      assert.equal(sends, 1);
      assert.equal(
        (await http("owner", "access")).body.organizerStatus,
        "APPROVED",
      );
      assert.equal(
        await prisma.organization.count({ where: { applicationId: id } }),
        0,
      );
      assert.equal(
        (await http("admin", "admin/" + id + "/approve", {})).status,
        409,
      );
      assert.equal((await http("owner", "resend", {})).status, 429);
      const initialCode = code;
      assert.equal(
        (await http("stranger", "activate", { code: initialCode })).status,
        403,
      );
      ownerPhone = "+15550109999";
      assert.equal(
        (await http("owner", "activate", { code: initialCode })).status,
        403,
      );
      ownerPhone = fictionalPhone;
      const wrong = initialCode === "000000" ? "111111" : "000000";
      for (let i = 0; i < 5; i++)
        assert.equal(
          (await http("owner", "activate", { code: wrong })).status,
          400,
        );
      assert.equal(
        (await http("owner", "activate", { code: initialCode })).status,
        400,
      );
      await prisma.organizerApplication.update({
        where: { id },
        data: { activationSentAt: new Date(Date.now() - 61000) },
      });
      acceptsSms = true;
      const liveResend = await http("owner", "resend", {});
      assert.equal(liveResend.body.smsAccepted, true);
      assert.equal(liveResend.body.developmentCode, undefined);
      assert.equal(sends, 2);
      const stored = await prisma.organizerApplication.findUniqueOrThrow({
        where: { id },
      });
      assert.notEqual(stored.activationHash, code);
      assert.equal(stored.activationAttempts, 0);
      await prisma.organizerApplication.update({
        where: { id },
        data: { activationExpiresAt: new Date(Date.now() - 1000) },
      });
      assert.equal((await http("owner", "activate", { code })).status, 400);
      await prisma.organizerApplication.update({
        where: { id },
        data: { activationSentAt: new Date(Date.now() - 61000) },
      });
      testDelivery = true;
      const unrelated = await http("stranger", "resend", {});
      assert.equal(unrelated.status, 403);
      assert.equal(unrelated.body.developmentCode, undefined);
      ownerPhone = "+13375550102";
      const mismatched = await http("owner", "resend", {});
      assert.equal(mismatched.status, 403);
      assert.equal(mismatched.body.developmentCode, undefined);
      ownerPhone = fictionalPhone;
      const preview = await http("owner", "resend", {});
      assert.equal(preview.status, 200);
      assert.equal(preview.body.smsAccepted, true);
      assert.match(preview.body.developmentCode, /^\d{6}$/);
      assert.equal(preview.body.developmentCode, code);
      assert.equal(preview.cacheControl, "no-store");
      await prisma.organizerApplication.update({
        where: { id },
        data: { activationSentAt: new Date(Date.now() - 61000) },
      });
      assert.equal((await http("owner", "resend", {})).status, 429);
      const testCode = preview.body.developmentCode;
      const results = await Promise.all([
        http("owner", "activate", { code: testCode }),
        http("owner", "activate", { code: testCode }),
      ]);
      assert.equal(results.filter((r) => r.status === 200).length, 1);
      assert.equal(
        (await http("owner", "access")).body.organizerStatus,
        "ACTIVE",
      );
      const activatedOwner = await http("owner", "access");
      assert.equal(activatedOwner.body.platformAdmin, false);
      assert.equal(activatedOwner.body.user.id, initialOwner.body.user.id);
      const provisioned = await prisma.organization.findUniqueOrThrow({
        where: { applicationId: id },
        include: { memberships: true },
      });
      assert.equal(provisioned.name, application.organization);
      assert.equal(provisioned.contactEmail, application.contact_email);
      assert.equal(provisioned.memberships.length, 1);
      assert.equal(provisioned.memberships[0]?.role, "OWNER");
      assert.equal(
        provisioned.memberships[0]?.userId,
        initialOwner.body.user.id,
      );
      assert.equal(
        await prisma.organization.count({ where: { applicationId: id } }),
        1,
      );
      assert.equal((await http("admin", "access")).body.platformAdmin, true);
      assert.equal((await http("owner", "activate", { code })).status, 403);
      assert.equal((await http("owner", "resend", {})).status, 409);
      assert.equal(
        (await prisma.organizerApplication.findUniqueOrThrow({ where: { id } }))
          .activationHash,
        null,
      );
      assert.equal(emails, 2);
      const rejected = await http("rejected", "apply", {
        ...application,
        organization: "ZZ Test studio",
      });
      assert.equal(
        (
          await http(
            "admin",
            "admin/" + rejected.body.application.id + "/reject",
            {},
          )
        ).status,
        200,
      );
      assert.equal(
        (await http("rejected", "access")).body.organizerStatus,
        "REJECTED",
      );
      assert.equal((await http("rejected", "resend", {})).status, 409);
      assert.equal((await http("owner", "admin/" + id)).status, 403);
      assert.equal(
        (await http("admin", "admin/" + id)).body.application.id,
        id,
      );
      const filtered = await http(
        "admin",
        "admin?status=ACTIVE&search=Test%20studio&page=1",
      );
      assert.equal(filtered.status, 200);
      assert.equal(
        filtered.body.applications.some((r: { id: string }) => r.id === id),
        true,
      );
      assert.ok(filtered.body.active >= 1);
      assert.equal((await http("admin", "admin?page=0")).status, 400);
      for (const direction of ["asc", "desc"]) {
        const sorted = await http(
          "admin",
          "admin?search=Test%20studio&sort=organization&direction=" + direction,
        );
        assert.equal(sorted.status, 200);
        const relevant = sorted.body.applications.filter(
          (row: { id: string }) =>
            [id, rejected.body.application.id].includes(row.id),
        );
        assert.deepEqual(
          relevant.map((row: { id: string }) => row.id),
          direction === "asc"
            ? [id, rejected.body.application.id]
            : [rejected.body.application.id, id],
        );
      }
      assert.equal((await http("admin", "admin?sort=invalid")).status, 400);
      assert.equal(
        (await http("admin", "admin?direction=invalid")).status,
        400,
      );
      const adminList = await http("admin", "admin");
      assert.equal(adminList.status, 200);
      assert.equal(
        JSON.stringify(adminList.body).includes("activationHash"),
        false,
      );
      assert.equal(
        JSON.stringify(adminList.body).includes("verifiedPhone"),
        false,
      );
      assert.equal(
        JSON.stringify(adminList.body).includes("developmentCode"),
        false,
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      const createdApplications = {
        user: { clerkUserId: { in: Object.values(subjects) } },
      };
      await prisma.organizationMembership.deleteMany({
        where: { organization: { application: createdApplications } },
      });
      await prisma.organization.deleteMany({
        where: { application: createdApplications },
      });
      await prisma.organizerApplication.deleteMany({
        where: createdApplications,
      });
      await prisma.user.deleteMany({
        where: { clerkUserId: { in: Object.values(subjects) } },
      });
      await prisma.$disconnect();
    }
  },
);
