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
import { createStaffRepository } from "../../src/modules/organizations/staff/staff.repository.js";
import { createStaffService } from "../../src/modules/organizations/staff/staff.service.js";

const database = process.env.TEST_DATABASE_URL;
const consent = { smsConsent: true };

test(
  "staff invitation and scoped membership lifecycle",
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
      first: "user_owner_" + suffix,
      second: "user_owner2_" + suffix,
      staff: "user_staff_" + suffix,
      wrong: "user_wrong_" + suffix,
      unverified: "user_unverified_" + suffix,
      administrator: "user_admin_" + suffix,
    };
    type Subject = keyof typeof subjects;
    const phones: Record<Subject, string | null> = {
      first: "+13375550101",
      second: "+13375550102",
      staff: "+13375550103",
      wrong: "+13375550104",
      unverified: null,
      administrator: "+13375550105",
    };
    const auth = createAuthService(createAuthRepository(prisma));
    const organizations = createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth,
      adminSubjects: [subjects.administrator],
    });
    const messages: { to: string; body: string }[] = [];
    let smsAvailable = true;
    const staff = createStaffService({
      repository: createStaffRepository(prisma),
      organizations,
      auth,
      contacts: async (subject) => ({
        phone:
          phones[
            (Object.keys(subjects) as Subject[]).find(
              (key) => subjects[key] === subject,
            ) ?? "unverified"
          ],
        email: null,
      }),
      notifications: {
        sms: async (to, body) => {
          messages.push({ to, body });
          return smsAvailable;
        },
        email: async () => false,
      },
      clientUrl: "http://localhost:3001",
    });
    const tokens = new Map(
      Object.entries(subjects).map(([key, subject], index) => [
        `test.token${index}.signature`,
        { key, subject },
      ]),
    );
    const server = createApp({
      databaseProbe: async () => true,
      authService: auth,
      organizationService: organizations,
      staffService: staff,
      verifySession: async (token) => tokens.get(token)?.subject ?? null,
      authorizedParties: ["http://localhost:3001"],
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}/api/v1/organizations/`;

    async function http(subject: Subject | null, path: string, body?: object) {
      const token = [...tokens].find(([, value]) => value.key === subject)?.[0];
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
          eventFocus: "Art class",
          message: "",
          verifiedPhone: phones[subject] ?? "+13375550100",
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
      return { id: application.approvedOrganization.id, ownerId: owner.id };
    }

    try {
      const first = await fixture("first", "Art studio " + suffix);
      const second = await fixture("second", "Music venue " + suffix);
      const staffUser = await auth.ensureIdentity(subjects.staff);
      const wrongUser = await auth.ensureIdentity(subjects.wrong);
      const input = { ...consent, phone: phones.staff, name: "Test staff" };
      const firstPath = first.id + "/invitations";
      const secondPath = second.id + "/invitations";
      let invitationId = "";
      let secondInvitationId = "";

      await t.test(
        "only authorized owners can issue invites; strict phone and consent validation",
        async () => {
          assert.equal((await http(null, firstPath, input)).status, 401);
          for (const subject of ["wrong", "second", "administrator"] as const)
            assert.equal((await http(subject, firstPath, input)).status, 404);
          assert.equal(
            (await http("first", firstPath, { ...input, role: "OWNER" }))
              .status,
            400,
          );
          assert.equal(
            (await http("first", firstPath, { ...input, phone: "3375550103" }))
              .status,
            400,
          );
          assert.equal(
            (await http("first", firstPath, { ...input, smsConsent: false }))
              .status,
            400,
          );
          assert.equal(
            (await http("first", firstPath, { phone: phones.staff })).status,
            400,
          );
          assert.equal(
            (await http("first", firstPath, { ...input, phone: phones.first }))
              .status,
            409,
          );
          assert.equal(messages.length, 0);
          assert.equal(
            (await http("first", "invalid/invitations", input)).status,
            400,
          );
        },
      );

      await t.test(
        "invitation is durable, bounded and phone-scoped; SMS contains no token",
        async () => {
          const result = await http("first", firstPath, input);
          assert.equal(result.status, 200);
          assert.equal(result.cache, "no-store");
          assert.equal(result.body.smsAccepted, true);
          assert.equal(result.body.invitation.status, "PENDING");
          invitationId = result.body.invitation.id;
          assert.ok(invitationId);
          assert.equal(messages.length, 1);
          assert.equal(messages[0]?.to, phones.staff);
          assert.match(
            messages[0]?.body ?? "",
            /http:\/\/localhost:3001\/profile/,
          );
          assert.doesNotMatch(
            messages[0]?.body ?? "",
            /token=|code=|test\.token/,
          );
          assert.equal((await http("first", firstPath, input)).status, 429);
          assert.equal(messages.length, 1);
          assert.equal((await http("staff", first.id)).status, 404);
          assert.deepEqual((await http("staff", "me")).body.organizations, []);
          assert.equal(
            (await http("wrong", "invitations/me")).body.invitations.length,
            0,
          );
          assert.equal(
            (await http("unverified", "invitations/me")).status,
            403,
          );
          assert.equal((await http(null, "invitations/me")).status, 401);
          const pending = await http("staff", "invitations/me");
          assert.equal(pending.body.invitations.length, 1);
          assert.equal(pending.body.invitations[0].id, invitationId);
          assert.equal(pending.body.invitations[0].phone, undefined);
          assert.equal(pending.body.invitations[0].invitedByUserId, undefined);
          const roster = await http("first", first.id + "/staff");
          assert.equal(roster.body.members.length, 1);
          assert.equal(roster.body.invitations[0].id, invitationId);
          assert.equal((await http("second", first.id + "/staff")).status, 404);
        },
      );

      await t.test(
        "accept requires the recipient's verified phone and is single use",
        async () => {
          const path = "invitations/" + invitationId + "/accept";
          assert.equal((await http("wrong", path, {})).status, 404);
          assert.equal((await http("unverified", path, {})).status, 403);
          assert.equal((await http(null, path, {})).status, 401);
          const result = await http("staff", path, {});
          assert.equal(result.status, 200);
          assert.equal(result.body.membership.role, "STAFF");
          assert.equal(result.body.membership.organizationId, first.id);
          assert.equal((await http("staff", path, {})).status, 404);
          assert.equal(
            (await http("staff", "invitations/me")).body.invitations.length,
            0,
          );
          assert.equal((await http("staff", first.id)).status, 200);
          assert.equal((await http("first", firstPath, input)).status, 409);
          assert.equal((await http("staff", firstPath, input)).status, 403);
          assert.equal((await http("staff", first.id + "/staff")).status, 403);
          assert.equal(
            (await http("staff", first.id + "/members")).status,
            403,
          );
          assert.equal(
            (
              await http(
                "staff",
                first.id + "/staff/" + staffUser.id + "/revoke",
                {},
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await http(
                "first",
                first.id + "/staff/" + first.ownerId + "/revoke",
                {},
              )
            ).status,
            404,
          );
          assert.equal(
            (await http("first", first.id + "/staff")).body.members.length,
            2,
          );
        },
      );

      await t.test(
        "one account can join two organizations without organizer approval",
        async () => {
          const result = await http("second", secondPath, input);
          assert.equal(result.status, 200);
          secondInvitationId = result.body.invitation.id;
          assert.equal(
            (
              await http(
                "staff",
                "invitations/" + secondInvitationId + "/accept",
                {},
              )
            ).status,
            200,
          );
          assert.equal(
            (await http("staff", "me")).body.organizations.length,
            2,
          );
          assert.equal(
            await prisma.organizerApplication.count({
              where: { userId: staffUser.id },
            }),
            0,
          );
          for (const org of [first, second]) {
            const access = await organizations.authorize(
              subjects.staff,
              org.id,
              "tickets:scan",
            );
            assert.equal(access.role, "STAFF");
            for (const permission of [
              "events:manage",
              "sales:read",
              "members:manage",
            ] as const)
              await assert.rejects(
                organizations.authorize(subjects.staff, org.id, permission),
              );
          }
          assert.equal(
            (
              await http(
                "first",
                second.id + "/staff/" + staffUser.id + "/revoke",
                {},
              )
            ).status,
            404,
          );
          assert.equal(
            (
              await http(
                "first",
                second.id + "/invitations/" + secondInvitationId + "/cancel",
                {},
              )
            ).status,
            404,
          );
        },
      );

      await t.test(
        "revocation is tenant-local; only an explicit re-invitation restores access",
        async () => {
          const path = first.id + "/staff/" + staffUser.id + "/revoke";
          assert.equal((await http("first", path, {})).status, 200);
          assert.equal((await http("first", path, {})).status, 404);
          assert.equal((await http("staff", first.id)).status, 404);
          await assert.rejects(
            organizations.authorize(subjects.staff, first.id, "tickets:scan"),
          );
          assert.equal((await http("staff", second.id)).status, 200);
          assert.equal(
            (await http("staff", "me")).body.organizations.length,
            1,
          );
          assert.equal(
            (await http("staff", "invitations/" + invitationId + "/accept", {}))
              .status,
            404,
          );
          // Advance the persisted send time, without weakening production limits.
          await prisma.organizationInvitation.update({
            where: { id: invitationId },
            data: { issuedAt: new Date(Date.now() - 61000) },
          });
          const result = await http("first", firstPath, input);
          assert.equal(result.status, 200);
          assert.equal(
            (
              await http(
                "staff",
                "invitations/" + result.body.invitation.id + "/accept",
                {},
              )
            ).status,
            200,
          );
          assert.equal(
            (await http("staff", "me")).body.organizations.length,
            2,
          );
        },
      );

      await t.test(
        "expiration, cancellation, provider failure and rate-limit persistence",
        async () => {
          smsAvailable = false;
          const inviteInput = {
            ...consent,
            phone: phones.wrong,
            name: "Another staff member",
          };
          const result = await http("first", firstPath, inviteInput);
          assert.equal(result.status, 200);
          assert.equal(result.body.smsAccepted, false);
          const id = result.body.invitation.id;
          assert.equal(
            (await http("wrong", "invitations/me")).body.invitations.length,
            1,
          );
          await prisma.organizationInvitation.update({
            where: { id },
            data: { expiresAt: new Date(Date.now() - 1000) },
          });
          assert.equal(
            (await http("wrong", "invitations/me")).body.invitations.length,
            0,
          );
          assert.equal(
            (await http("wrong", "invitations/" + id + "/accept", {})).status,
            404,
          );
          assert.equal(
            (await http("first", first.id + "/staff")).body.invitations.find(
              (row: { id: string }) => row.id === id,
            ).status,
            "EXPIRED",
          );
          await prisma.organizationInvitation.update({
            where: { id },
            data: { issuedAt: new Date(Date.now() - 61000) },
          });
          smsAvailable = true;
          assert.equal(
            (await http("first", firstPath, inviteInput)).status,
            200,
          );
          assert.equal(
            (
              await http(
                "second",
                second.id + "/invitations/" + id + "/cancel",
                {},
              )
            ).status,
            404,
          );
          assert.equal(
            (
              await http(
                "first",
                first.id + "/invitations/" + id + "/cancel",
                {},
              )
            ).status,
            200,
          );
          assert.equal(
            (await http("wrong", "invitations/" + id + "/accept", {})).status,
            404,
          );
          assert.equal((await http("wrong", first.id)).status, 404);
          await prisma.organizationInvitation.update({
            where: { id },
            data: { issuedAt: new Date(Date.now() - 61000) },
          });
          assert.equal(
            (await http("first", firstPath, inviteInput)).status,
            200,
          );
          await prisma.organizationInvitation.update({
            where: { id },
            data: { issuedAt: new Date(Date.now() - 61000) },
          });
          assert.equal(
            (await http("first", firstPath, inviteInput)).status,
            429,
          );
          assert.equal(
            await prisma.organizationMembership.count({
              where: { userId: wrongUser.id },
            }),
            0,
          );
        },
      );

      await t.test(
        "concurrent acceptance cannot create duplicate memberships",
        async () => {
          const pending = await http("wrong", "invitations/me");
          assert.equal(pending.body.invitations.length, 1);
          const path =
            "invitations/" + pending.body.invitations[0].id + "/accept";
          const responses = await Promise.all([
            http("wrong", path, {}),
            http("wrong", path, {}),
          ]);
          assert.equal(
            responses.filter((result) => result.status === 200).length,
            1,
          );
          assert.ok(
            responses.some((result) => [404, 409].includes(result.status)),
          );
          assert.equal(
            await prisma.organizationMembership.count({
              where: {
                organizationId: first.id,
                userId: wrongUser.id,
                role: "STAFF",
                revokedAt: null,
              },
            }),
            1,
          );
        },
      );

      await t.test("organization-wide SMS rate cap is enforced", async () => {
        await prisma.organizationInvitation.update({
          where: { id: secondInvitationId },
          data: { sendCount: 20, sendWindowAt: new Date() },
        });
        const count = messages.length;
        assert.equal(
          (
            await http("second", secondPath, {
              ...consent,
              phone: phones.wrong,
            })
          ).status,
          429,
        );
        assert.equal(messages.length, count);
      });
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      const applications = {
        user: { clerkUserId: { in: Object.values(subjects) } },
      };
      await prisma.organizationInvitation.deleteMany({
        where: { organization: { application: applications } },
      });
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
