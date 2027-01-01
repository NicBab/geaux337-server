import type { RequestHandler } from "express";
import type { AuditService } from "../modules/audit/audit.service.js";

// Capture authenticated business mutations, using route templates rather than
// request bodies, query strings, headers or unvalidated URL fragments.
export function auditActivity(service: AuditService): RequestHandler {
  return (req, res, next) => {
    if (!["POST", "PATCH", "DELETE"].includes(req.method)) {
      next();
      return;
    }
    const path = req.originalUrl.split("?")[0] ?? "";
    const match = path.match(
      /^\/api\/v1\/(events|event-claims|organizers|organizations|clients|payments)(?:\/|$)/,
    );
    if (
      !match ||
      /\/(engagement|activity|save|unsave|location-search|flyer-extract|discover|preview|web-discover|google-discover)$/.test(
        path,
      )
    ) {
      next();
      return;
    }
    const domain =
      match[1] === "payments"
        ? "payments"
        : match[1] === "clients"
          ? "clients"
          : match[1] === "organizers" || match[1] === "organizations"
            ? "organizers"
            : "events";
    res.once("finish", () => {
      const subject = req.verifiedClerkUserId;
      if (!subject || typeof req.route?.path !== "string") return;
      const resource =
        match[1] + (req.route.path === "/" ? "" : req.route.path);
      const uuid = path
        .match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)
        ?.join(" / ");
      const code = res.statusCode;
      void service
        .append({
          actor: subject,
          action: req.method + " " + resource,
          resource: uuid ?? resource,
          domain: code === 401 || code === 403 ? "security" : domain,
          outcome: code < 400 ? "success" : code >= 500 ? "error" : "denied",
          detail: "HTTP " + code,
        })
        .catch(() => console.error("Platform audit write failed"));
    });
    next();
  };
}
