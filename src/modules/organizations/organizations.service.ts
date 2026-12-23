import type { z } from "zod";
import type { OrganizationRole } from "../../generated/prisma/client.js";
import type { AuthService } from "../auth/auth.service.js";
import type { OrganizationRepository } from "./organizations.repository.js";
import type {
  organizationListSchema,
  organizationProfileSchema,
} from "./organizations.schemas.js";
import type {
  OrganizationAccess,
  OrganizationMembershipView,
  OrganizationPermission,
} from "./organizations.types.js";

const permissions: Record<OrganizationRole, readonly OrganizationPermission[]> =
  {
    OWNER: [
      "organization:read",
      "organization:manage",
      "members:read",
      "members:manage",
      "events:read",
      "events:manage",
      "tickets:scan",
      "sales:read",
    ],
    STAFF: ["organization:read", "events:read", "tickets:scan"],
  };

export class OrganizationError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Membership = NonNullable<
  Awaited<ReturnType<OrganizationRepository["findMembership"]>>
>;

function membershipView(membership: Membership): OrganizationMembershipView {
  const { id, name, createdAt, updatedAt, contactEmail } =
    membership.organization;
  return {
    id,
    name,
    createdAt,
    updatedAt,
    role: membership.role,
    permissions: permissions[membership.role],
    ...(membership.role === "OWNER" ? { contactEmail } : {}),
  };
}

function adminView(
  record: NonNullable<
    Awaited<ReturnType<OrganizationRepository["findForAdmin"]>>
  >,
) {
  const { _count, ...organization } = record;
  return { ...organization, memberCount: _count.memberships };
}

export function createOrganizationService(options: {
  repository: OrganizationRepository;
  auth: AuthService;
  adminSubjects: readonly string[];
}) {
  const { repository, auth, adminSubjects } = options;

  async function requireMembership(
    subject: string,
    organizationId: string,
    permission: OrganizationPermission,
  ) {
    const user = await auth.ensureIdentity(subject);
    const membership = await repository.findMembership(organizationId, user.id);
    // Unknown organizations and organizations outside the caller's scope are
    // indistinguishable to non-members.
    if (!membership) throw new OrganizationError(404, "Organization not found");
    if (!permissions[membership.role].includes(permission))
      throw new OrganizationError(403, "Organization permission denied");
    return membership;
  }

  function requireAdmin(subject: string) {
    if (!adminSubjects.includes(subject))
      throw new OrganizationError(
        403,
        "Platform administrator access required",
      );
  }

  return {
    // Trusted service boundary for future events, ticketing and staff modules.
    // This never grants tenant access solely because the caller is an admin.
    async authorize(
      subject: string,
      organizationId: string,
      permission: OrganizationPermission,
    ): Promise<OrganizationAccess> {
      const membership = await requireMembership(
        subject,
        organizationId,
        permission,
      );
      return {
        organizationId: membership.organizationId,
        userId: membership.userId,
        role: membership.role,
      };
    },
    async mine(subject: string) {
      const user = await auth.ensureIdentity(subject);
      return {
        organizations: (await repository.listMemberships(user.id)).map(
          membershipView,
        ),
      };
    },
    async detail(subject: string, organizationId: string) {
      const membership = await requireMembership(
        subject,
        organizationId,
        "organization:read",
      );
      return { organization: membershipView(membership) };
    },
    async updateProfile(
      subject: string,
      organizationId: string,
      input: z.infer<typeof organizationProfileSchema>,
    ) {
      const membership = await requireMembership(
        subject,
        organizationId,
        "organization:manage",
      );
      const updated = await repository.updateProfile(
        organizationId,
        membership.userId,
        input,
      );
      if (!updated)
        throw new OrganizationError(
          409,
          "Organization access changed. Refresh and try again.",
        );
      return {
        organization: membershipView({ ...membership, organization: updated }),
      };
    },
    async members(subject: string, organizationId: string) {
      const membership = await requireMembership(
        subject,
        organizationId,
        "members:read",
      );
      const result = await repository.listMembers(
        organizationId,
        membership.userId,
      );
      if (!result)
        throw new OrganizationError(
          409,
          "Organization access changed. Refresh and try again.",
        );
      return { members: result.memberships };
    },
    async adminList(
      subject: string,
      input: z.infer<typeof organizationListSchema>,
    ) {
      requireAdmin(subject);
      const result = await repository.listForAdmin(input);
      return { ...result, organizations: result.organizations.map(adminView) };
    },
    async adminDetail(subject: string, organizationId: string) {
      requireAdmin(subject);
      const record = await repository.findForAdmin(organizationId);
      if (!record) throw new OrganizationError(404, "Organization not found");
      return { organization: adminView(record) };
    },
  };
}

export type OrganizationService = ReturnType<typeof createOrganizationService>;
