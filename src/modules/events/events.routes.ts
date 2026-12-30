import { createEventImportLimiter } from "../../middleware/rate-limit-event-imports.js";
import { Router, json, raw, type ErrorRequestHandler } from "express";
import { createImageUploadLimiter } from "../../middleware/rate-limit-image-upload.js";
import { maxImageBytes } from "../../platform/image-processing.js";
import { createGeocodingLimiter } from "../../middleware/rate-limit-geocoding.js";
import { createEngagementLimiter } from "../../middleware/rate-limit-engagement.js";
import { requireClerkSession } from "../../middleware/require-clerk-session.js";
import type { SessionVerifier } from "../../platform/clerk.js";
import { eventControllers } from "./events.controller.js";
import type { EventService } from "./events.service.js";

export function createEventRoutes(
  service: EventService,
  verify?: SessionVerifier,
) {
  const router = Router();
  const controllers = eventControllers(service);
  const session = requireClerkSession(verify);
  const body = json({ limit: "64kb" });
  router.get("/", controllers.publicList);
  router.get("/categories", controllers.listCategories);
  router.post("/admin/categories", session, body, controllers.createCategory);
  const telemetryLimit = createEngagementLimiter();
  router.post("/activity", telemetryLimit, session, controllers.recordActivity);
  router.post(
    "/:id/engagement",
    telemetryLimit,
    json({ limit: "1kb" }),
    controllers.trackEngagement,
  );
  const geocodingLimit = createGeocodingLimiter();
  router.post(
    "/admin/location-search",
    session,
    geocodingLimit,
    json({ limit: "2kb" }),
    controllers.adminLocationSearch,
  );
  router.post(
    "/organizations/:organizationId/location-search",
    session,
    geocodingLimit,
    json({ limit: "2kb" }),
    controllers.organizationLocationSearch,
  );
  const uploadLimit = createImageUploadLimiter();
  const imageBody = raw({
    type: "application/octet-stream",
    limit: maxImageBytes,
    inflate: false,
  });
  router.post(
    "/admin/images",
    session,
    uploadLimit,
    imageBody,
    controllers.adminUploadImage,
  );
  router.get("/admin/images/:imageId", session, controllers.adminImagePreview);
  router.post(
    "/organizations/:organizationId/images",
    session,
    uploadLimit,
    imageBody,
    controllers.organizationUploadImage,
  );
  router.get(
    "/organizations/:organizationId/images/:imageId",
    session,
    controllers.organizationImagePreview,
  );
  const importLimit = createEventImportLimiter();
  const importBody = json({ limit: "512kb", inflate: false });
  const flyerBody = json({ limit: "14mb", inflate: false });
  router.post(
    "/admin/imports/flyer-extract",
    session,
    importLimit,
    flyerBody,
    controllers.extractAdminFlyer,
  );
  router.post(
    "/admin/imports/flyer-drafts",
    session,
    importLimit,
    flyerBody,
    controllers.createAdminFlyerDrafts,
  );
  router.get(
    "/admin/imports/automation",
    session,
    importLimit,
    controllers.automationStatus,
  );
  router.get(
    "/admin/imports/web-sources",
    session,
    importLimit,
    controllers.listWebSources,
  );
  router.post(
    "/admin/imports/google-drafts",
    session,
    importLimit,
    importBody,
    controllers.createGoogleDrafts,
  );
  router.post(
    "/admin/imports/google-discover",
    session,
    importLimit,
    body,
    controllers.discoverGoogleImports,
  );
  router.post(
    "/admin/imports/web-discover",
    session,
    importLimit,
    body,
    controllers.discoverWebImports,
  );
  router.post(
    "/admin/imports/discover",
    session,
    importLimit,
    body,
    controllers.discoverAdminImports,
  );
  router.post(
    "/admin/imports/preview",
    session,
    importLimit,
    importBody,
    controllers.previewAdminImports,
  );
  router.post(
    "/admin/imports/drafts",
    session,
    importLimit,
    importBody,
    controllers.createAdminImportDrafts,
  );
  router.post(
    "/admin/imports/map-missing",
    session,
    importLimit,
    body,
    controllers.backfillImportLocations,
  );
  router.post(
    "/admin/imports/update",
    session,
    importLimit,
    importBody,
    controllers.updateAdminImport,
  );
  router.post(
    "/admin/imports/publish",
    session,
    importLimit,
    body,
    controllers.publishAdminImports,
  );
  router.get("/admin/analytics", session, controllers.adminAnalytics);
  router.get("/saved", session, controllers.savedList);
  router.post("/:id/save", session, controllers.save);
  router.post("/:id/unsave", session, controllers.unsave);
  router.get("/admin", session, controllers.adminList);
  router.post("/admin", session, body, controllers.adminCreate);
  router.post(
    "/admin/drafts/delete",
    session,
    importLimit,
    body,
    controllers.deleteAdminDrafts,
  );
  router.get("/admin/:id", session, controllers.adminDetail);
  router.post(
    "/admin/:id/duplicate",
    session,
    body,
    controllers.adminDuplicate,
  );
  router.patch("/admin/:id", session, body, controllers.adminUpdate);
  router.post("/admin/:id/moderate", session, body, controllers.moderate);
  router.post(
    "/admin/:id/promotion",
    session,
    body,
    controllers.changePromotion,
  );
  router.get(
    "/organizations/:organizationId",
    session,
    controllers.organizationList,
  );
  router.post(
    "/organizations/:organizationId",
    session,
    body,
    controllers.organizationCreate,
  );
  router.get(
    "/organizations/:organizationId/:id",
    session,
    controllers.organizationDetail,
  );
  router.post(
    "/organizations/:organizationId/:id/duplicate",
    session,
    body,
    controllers.organizationDuplicate,
  );
  router.patch(
    "/organizations/:organizationId/:id",
    session,
    body,
    controllers.organizationUpdate,
  );
  router.post(
    "/organizations/:organizationId/:id/cancel",
    session,
    body,
    controllers.organizationCancel,
  );
  router.get("/:id", controllers.publicDetail);
  const inputErrors: ErrorRequestHandler = (
    error: unknown,
    _req,
    res,
    next,
  ) => {
    if (typeof error === "object" && error !== null && "type" in error) {
      if (error.type === "entity.too.large") {
        res.status(413).json({
          error: "Request is too large. Images must be 10 MB or less.",
        });
        return;
      }
      if (error.type === "encoding.unsupported") {
        res
          .status(415)
          .json({ error: "Compressed request bodies are not supported." });
        return;
      }
      if (error.type === "entity.parse.failed") {
        res.status(400).json({ error: "Invalid JSON request" });
        return;
      }
    }
    next(error);
  };
  router.use(inputErrors);
  return router;
}
