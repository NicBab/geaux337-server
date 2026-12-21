import type { Request, RequestHandler } from "express";
import { clerkUserIdSchema, clientListSchema } from "./clients.schemas.js";
import { ClientDirectoryError, type ClientService } from "./clients.service.js";

function handle(
  work: (subject: string, request: Request) => Promise<unknown>,
): RequestHandler {
  return async (req, res, next) => {
    if (!req.verifiedClerkUserId) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    try {
      res.json(await work(req.verifiedClerkUserId, req));
    } catch (error) {
      if (error instanceof ClientDirectoryError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  };
}

export function clientControllers(service: ClientService) {
  return {
    list: handle((subject, req) => {
      const input = clientListSchema.safeParse(req.query);
      if (!input.success)
        throw new ClientDirectoryError(400, "Invalid client query");
      return service.list(subject, input.data);
    }),
    detail: handle((subject, req) => {
      const id = clerkUserIdSchema.safeParse(req.params.id);
      if (!id.success)
        throw new ClientDirectoryError(400, "Invalid client account ID");
      return service.detail(subject, id.data);
    }),
  };
}
