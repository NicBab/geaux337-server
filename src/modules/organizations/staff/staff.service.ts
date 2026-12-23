import type { AuthService } from "../../auth/auth.service.js";
import {
  OrganizationError,
  type OrganizationService,
} from "../organizations.service.js";
import type { VerifiedContacts } from "../../../platform/clerk-contacts.js";
import type { Notifications } from "../../../platform/notifications.js";
import type { StaffRepository } from "./staff.repository.js";
import type {
  StaffInvitationInput,
  StaffMutationFailure,
} from "./staff.types.js";

const hour = 60 * 60 * 1000;
const inviteLifetime = 7 * 24 * hour;

function reject(error: StaffMutationFailure): never {
  switch (error) {
    case "scope":
      throw new OrganizationError(404, "Organization not found");
    case "conflict":
      throw new OrganizationError(
        409,
        "Membership or invitation already exists or changed. Refresh and try again.",
      );
    case "unavailable":
      throw new OrganizationError(
        404,
        "Invitation or staff membership unavailable",
      );
    case "limited":
      throw new OrganizationError(
        429,
        "Invitation message limit reached. Try again later.",
      );
  }
}

export function createStaffService(options: {
  repository: StaffRepository;
  organizations: OrganizationService;
  auth: AuthService;
  contacts: (subject: string) => Promise<VerifiedContacts>;
  notifications: Notifications;
  clientUrl: string;
}) {
  const { repository, organizations, auth, contacts, notifications } = options;

  const requireOwner = (subject: string, organizationId: string) =>
    organizations.authorize(subject, organizationId, "members:manage");

  async function verifiedPhone(subject: string) {
    const contact = await contacts(subject);
    if (!contact.phone)
      throw new OrganizationError(
        403,
        "Verify your phone number with Clerk first",
      );
    return contact.phone;
  }

  return {
    async roster(subject: string, organizationId: string) {
      const access = await requireOwner(subject, organizationId);
      const roster = await repository.roster(organizationId, access.userId);
      if (!roster) throw new OrganizationError(404, "Organization not found");
      const now = new Date();
      return {
        members: roster.memberships.map(({ revokedAt, ...member }) => ({
          ...member,
          status: revokedAt ? "REVOKED" : "ACTIVE",
        })),
        invitations: roster.invitations.map(
          ({ status, expiresAt, ...invite }) => ({
            ...invite,
            expiresAt,
            status:
              status === "PENDING" && expiresAt <= now ? "EXPIRED" : status,
          }),
        ),
      };
    },

    async invite(
      subject: string,
      organizationId: string,
      input: StaffInvitationInput,
    ) {
      const access = await requireOwner(subject, organizationId);
      if ((await contacts(subject)).phone === input.phone)
        throw new OrganizationError(409, "You already have owner access");
      const now = new Date();
      const result = await repository.issue(
        organizationId,
        access.userId,
        input,
        {
          now,
          expiresAt: new Date(now.getTime() + inviteLifetime),
          cooldownMs: 60000,
          windowMs: hour,
          maxPerPhone: 3,
          maxPerOrganization: 20,
        },
      );
      if ("error" in result) reject(result.error);

      // The recipient signs into their existing Clerk account (or registers)
      // before accepting. The SMS carries no token or authorization secret.
      const smsAccepted = await notifications
        .sms(
          input.phone,
          `Geaux337: You have been invited to join ${result.organizationName} as event staff. Sign in at ${options.clientUrl}/profile with this verified phone to accept. Invitation expires in 7 days.`,
        )
        .catch(() => false);

      return { invitation: result.invitation, smsAccepted };
    },

    async mine(subject: string) {
      const phone = await verifiedPhone(subject);
      const rows = await repository.pendingForPhone(phone, new Date());
      return {
        invitations: rows.map(({ organization, ...invite }) => ({
          ...invite,
          organizationName: organization.name,
        })),
      };
    },

    async accept(subject: string, id: string) {
      const phone = await verifiedPhone(subject);
      const user = await auth.ensureIdentity(subject);
      const result = await repository.accept(id, phone, user.id, new Date());
      if ("error" in result) reject(result.error);
      return result;
    },

    async cancel(subject: string, organizationId: string, id: string) {
      const access = await requireOwner(subject, organizationId);
      const result = await repository.cancel(
        organizationId,
        access.userId,
        id,
        new Date(),
      );
      if ("error" in result) reject(result.error);
      return result;
    },

    async revoke(subject: string, organizationId: string, userId: string) {
      const access = await requireOwner(subject, organizationId);
      const result = await repository.revoke(
        organizationId,
        access.userId,
        userId,
        new Date(),
      );
      if ("error" in result) reject(result.error);
      return result;
    },
  };
}

export type StaffService = ReturnType<typeof createStaffService>;
