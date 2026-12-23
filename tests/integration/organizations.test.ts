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
import {
  createOrganizationService,
  OrganizationError,
} from "../../src/modules/organizations/organizations.service.js";

const database = process.env.TEST_DATABASE_URL;

test(
  "organization access: owner, multi-organization staff, revoked membership, admin oversight and tenant isolation",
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
      secondOwner: "user_second_" + suffix,
      staff: "user_staff_" + suffix,
      revoked: "user_revoked_" + suffix,
      neighbor: "user_neighbor_" + suffix,
      admin: "user_admin_" + suffix,
    };
    const auth = createAuthService(createAuthRepository(prisma));
    const service = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [subjects.admin],
    });
    const tokens = new Map(
      Object.values(subjects).map((subject, i) => [
        `test.token${i}.signature`,
        subject,
      ]),
    );
    const server = createApp({
      databaseProbe: async () => true,
      authService: auth,
      organizationService: service,
      verifySession: async (token) => tokens.get(token) ?? null,
      authorizedParties: ["http://localhost:3002", "http://localhost:3003"],
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}/api/v1/organizations/`;

    async function http(
      subject: keyof typeof subjects | null,
      path: string,
      body?: object,
    ) {
      const token = [...tokens].find(
        ([, id]) => subject && id === subjects[subject],
      )?.[0];
      const response = await fetch(base + path, {
        method: body === undefined ? "GET" : "PATCH",
        headers: {
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return {
        status: response.status,
        body: await response.json(),
        cache: response.headers.get("Cache-Control"),
      };
    }

    async function fixture(subject: string, name: string) {
      const owner = await auth.ensureIdentity(subject);
      const application = await prisma.organizerApplication.create({
        data: {
          userId: owner.id,
          organization: name,
          contactEmail: "owner@example.test",
          eventFocus: "Art class",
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
      return application.approvedOrganization;
    }

    try {
      const first = await fixture(subjects.owner, "Art studio " + suffix);
      const second = await fixture(
        subjects.secondOwner,
        "Cooking studio " + suffix,
      );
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

      assert.equal((await http(null, "me")).status, 401);
      assert.equal((await http(null, first.id)).status, 401);
      assert.equal((await http("neighbor", "me")).status, 200);
      assert.deepEqual((await http("neighbor", "me")).body.organizations, []);
      assert.deepEqual((await http("revoked", "me")).body.organizations, []);
      assert.equal((await http("revoked", first.id)).status, 404);
      assert.equal((await http("neighbor", first.id)).status, 404);
      assert.equal((await http("owner", second.id)).status, 404);
      assert.equal((await http("owner", randomUUID())).status, 404);
      assert.equal((await http("owner", "not-a-uuid")).status, 400);

      const owner = await http("owner", "me");
      assert.equal(owner.status, 200);
      assert.equal(owner.cache, "no-store");
      assert.equal(owner.body.organizations.length, 1);
      assert.equal(owner.body.organizations[0].id, first.id);
      assert.equal(owner.body.organizations[0].role, "OWNER");
      assert.equal(
        owner.body.organizations[0].contactEmail,
        "owner@example.test",
      );

      const staffList = await http("staff", "me");
      assert.equal(staffList.body.organizations.length, 2);
      assert.deepEqual(
        staffList.body.organizations
          .map((row: { id: string }) => row.id)
          .sort(),
        [first.id, second.id].sort(),
      );
      for (const listing of staffList.body.organizations) {
        assert.equal(listing.role, "STAFF");
        assert.equal(listing.contactEmail, undefined);
        assert.deepEqual(listing.permissions, [
          "organization:read",
          "events:read",
          "tickets:scan",
        ]);
      }
      assert.equal((await http("staff", second.id)).status, 200);
      assert.equal(
        (await http("staff", first.id, { name: "Unauthorized" })).status,
        403,
      );
      assert.equal((await http("staff", first.id + "/members")).status, 403);
      assert.equal(
        (await http("owner", second.id, { name: "Unauthorized" })).status,
        404,
      );
      assert.equal(
        (await http("revoked", first.id, { name: "Unauthorized" })).status,
        404,
      );
      assert.equal(
        (await http("owner", first.id, { role: "OWNER" })).status,
        400,
      );
      assert.equal(
        (
          await http("owner", first.id, {
            name: "Valid",
            organizationId: second.id,
          })
        ).status,
        400,
      );
      assert.equal((await http("owner", first.id, {})).status, 400);
      assert.equal(
        (await http("owner", first.id, { contactEmail: "invalid" })).status,
        400,
      );

      const updated = await http("owner", first.id, {
        name: "Updated " + suffix,
        contactEmail: "new@example.test",
      });
      assert.equal(updated.status, 200);
      assert.equal(updated.body.organization.name, "Updated " + suffix);
      assert.equal(updated.body.organization.contactEmail, "new@example.test");
      assert.equal(
        (await http("staff", first.id)).body.organization.contactEmail,
        undefined,
      );
      assert.equal(
        (
          await prisma.organization.findUniqueOrThrow({
            where: { id: second.id },
          })
        ).name,
        second.name,
      );
      const members = await http("owner", first.id + "/members");
      assert.equal(members.status, 200);
      assert.equal(members.body.members.length, 2);
      assert.equal(
        members.body.members.some(
          (row: { userId: string }) => row.userId === revoked.id,
        ),
        false,
      );

      assert.equal((await http("owner", "admin")).status, 403);
      assert.equal((await http("staff", "admin/" + first.id)).status, 403);
      assert.equal((await http("admin", first.id)).status, 404);
      assert.equal(
        (await http("admin", first.id, { name: "Unscoped" })).status,
        404,
      );
      const adminList = await http("admin", "admin?search=" + suffix);
      assert.equal(adminList.status, 200);
      assert.equal(adminList.body.total, 2);
      assert.equal(adminList.body.organizations.length, 2);
      assert.equal(
        (await http("admin", "admin/" + first.id)).body.organization
          .memberCount,
        2,
      );
      assert.equal(
        (await http("admin", "admin/" + first.id)).body.organization
          .contactEmail,
        "new@example.test",
      );
      assert.equal((await http("admin", "admin?page=0")).status, 400);
      assert.equal((await http("admin", "admin/" + randomUUID())).status, 404);
      assert.doesNotMatch(
        JSON.stringify(adminList.body),
        /activationHash|verifiedPhone|clerkUserId/,
      );

      assert.equal(
        (await service.authorize(subjects.staff, second.id, "tickets:scan"))
          .organizationId,
        second.id,
      );
      assert.equal(
        (await service.authorize(subjects.owner, first.id, "events:manage"))
          .role,
        "OWNER",
      );
      await assert.rejects(
        service.authorize(subjects.staff, first.id, "sales:read"),
        (error) => error instanceof OrganizationError && error.status === 403,
      );
      await assert.rejects(
        service.authorize(subjects.revoked, first.id, "tickets:scan"),
        (error) => error instanceof OrganizationError && error.status === 404,
      );
      await assert.rejects(
        service.authorize(subjects.admin, first.id, "events:manage"),
        (error) => error instanceof OrganizationError && error.status === 404,
      );

      const cors = await fetch(base + first.id, {
        method: "OPTIONS",
        headers: {
          Origin: "http://localhost:3002",
          "Access-Control-Request-Method": "PATCH",
        },
      });
      assert.match(
        cors.headers.get("Access-Control-Allow-Methods") ?? "",
        /PATCH/,
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      const applications = {
        user: { clerkUserId: { in: Object.values(subjects) } },
      };
      await prisma.organizationMembership.deleteMany({
        where: { organization: { application: applications } },
      });
      await prisma.organization.deleteMany({
        where: { application: applications },
      });
      await prisma.organizerApplication.deleteMany({ where: applications });
      await prisma.user.deleteMany({
        where: { clerkUserId: { in: Object.values(subjects) } },
      });
      await prisma.$disconnect();
    }
  },
);
