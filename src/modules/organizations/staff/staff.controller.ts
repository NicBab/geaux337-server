import type { Request, RequestHandler } from "express";
import { organizationIdSchema } from "../organizations.schemas.js";
import { OrganizationError } from "../organizations.service.js";
import { staffInvitationSchema } from "./staff.schemas.js";
import type { StaffService } from "./staff.service.js";

function uuid(req: Request, key: "id" | "invitationId" | "userId") {
  const parsed = organizationIdSchema.safeParse(req.params[key]);
  if (!parsed.success) throw new OrganizationError(400, "Invalid resource ID");
  return parsed.data;
}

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

export function staffControllers(service: StaffService) {
  return {
    roster: handle((subject, req) => service.roster(subject, uuid(req, "id"))),
    mine: handle((subject) => service.mine(subject)),
    invite: handle((subject, req) => {
      const input = staffInvitationSchema.safeParse(req.body);
      if (!input.success)
        throw new OrganizationError(
          400,
          "Enter a valid international phone number and confirm SMS invitation consent",
        );
      return service.invite(subject, uuid(req, "id"), input.data);
    }),
    accept: handle((subject, req) =>
      service.accept(subject, uuid(req, "invitationId")),
    ),
    cancel: handle((subject, req) =>
      service.cancel(subject, uuid(req, "id"), uuid(req, "invitationId")),
    ),
    revoke: handle((subject, req) =>
      service.revoke(subject, uuid(req, "id"), uuid(req, "userId")),
    ),
  };
}
