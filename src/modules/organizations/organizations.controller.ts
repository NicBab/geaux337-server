import type { Request, RequestHandler } from "express";
import {
  organizationIdSchema,
  organizationListSchema,
  organizationProfileSchema,
} from "./organizations.schemas.js";
import {
  OrganizationError,
  type OrganizationService,
} from "./organizations.service.js";

function handle(
  work: (subject: string, req: Request) => Promise<unknown>,
): RequestHandler {
  return async (req, res, next) => {
    if (!req.verifiedClerkUserId) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    try {
      res.json(await work(req.verifiedClerkUserId, req));
    } catch (error) {
      if (error instanceof OrganizationError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  };
}

function organizationId(req: Request) {
  const id = organizationIdSchema.safeParse(req.params.id);
  if (!id.success) throw new OrganizationError(400, "Invalid organization ID");
  return id.data;
}

export function organizationControllers(service: OrganizationService) {
  return {
    mine: handle((subject) => service.mine(subject)),
    detail: handle((subject, req) =>
      service.detail(subject, organizationId(req)),
    ),
    updateProfile: handle((subject, req) => {
      const input = organizationProfileSchema.safeParse(req.body);
      if (!input.success)
        throw new OrganizationError(
          400,
          "Enter a valid organization name or contact email",
        );
      return service.updateProfile(subject, organizationId(req), input.data);
    }),
    members: handle((subject, req) =>
      service.members(subject, organizationId(req)),
    ),
    adminList: handle((subject, req) => {
      const input = organizationListSchema.safeParse(req.query);
      if (!input.success)
        throw new OrganizationError(400, "Invalid organization filters");
      return service.adminList(subject, input.data);
    }),
    adminDetail: handle((subject, req) =>
      service.adminDetail(subject, organizationId(req)),
    ),
  };
}
