import type { OrganizationRole } from "../../generated/prisma/client.js";

export type OrganizationPermission =
  | "organization:read"
  | "organization:manage"
  | "members:read"
  | "members:manage"
  | "events:read"
  | "events:manage"
  | "tickets:scan"
  | "sales:read";

export type OrganizationAccess = {
  organizationId: string;
  userId: string;
  role: OrganizationRole;
};

export type OrganizationSummary = {
  id: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
};

export type OrganizationMembershipView = OrganizationSummary & {
  role: OrganizationRole;
  permissions: readonly OrganizationPermission[];
  contactEmail?: string;
};
