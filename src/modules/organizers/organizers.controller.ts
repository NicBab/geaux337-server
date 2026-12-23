import type { RequestHandler, Request } from "express";
import {
  applicationIdSchema,
  applicationSchema,
  activationSchema,
  listSchema,
} from "./organizers.schemas.js";
import { OrganizerError, type OrganizerService } from "./organizers.service.js";

function handle(
  work: (subject: string, req: Request) => Promise<unknown>,
): RequestHandler {
  return async (req, res, next) => {
    if (!req.verifiedClerkUserId) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    try {
      res.json(await work(req.verifiedClerkUserId, req));
    } catch (error) {
      if (error instanceof OrganizerError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  };
}

export function organizerControllers(service: OrganizerService) {
  const review = (approve: boolean) =>
    handle((subject, req) => {
      const id = applicationIdSchema.safeParse(req.params.id);
      if (!id.success) throw new OrganizerError(400, "Invalid application ID");
      return service.review(subject, id.data, approve);
    });
  return {
    access: handle((subject) => service.access(subject)),
    apply: handle((subject, req) => {
      const input = applicationSchema.safeParse(req.body);
      if (!input.success)
        throw new OrganizerError(
          400,
          "Complete all required application fields",
        );
      return service.apply(subject, input.data);
    }),
    list: handle((subject, req) => {
      const input = listSchema.safeParse(req.query);
      if (!input.success)
        throw new OrganizerError(400, "Invalid application filters");
      return service.list(subject, input.data);
    }),
    detail: handle((subject, req) => {
      const id = applicationIdSchema.safeParse(req.params.id);
      if (!id.success) throw new OrganizerError(400, "Invalid application ID");
      return service.detail(subject, id.data);
    }),
    approve: review(true),
    reject: review(false),
    resend: handle((subject) => service.resend(subject)),
    activate: handle((subject, req) => {
      const input = activationSchema.safeParse(req.body);
      if (!input.success)
        throw new OrganizerError(400, "Enter a six-digit code");
      return service.activate(subject, input.data.code);
    }),
  };
}
