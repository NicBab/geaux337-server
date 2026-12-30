import {
  flyerExtractSchema,
  flyerDraftsSchema,
} from "./imports/flyer.schemas.js";
import {
  googleDiscoverySchema,
  googleDraftsSchema,
} from "./imports/google-discovery.schemas.js";
import { webDiscoverySchema } from "./imports/web-ingestion.service.js";
import {
  discoverySearchSchema,
  localImportPreviewSchema,
  importDraftsSchema,
  publishImportsSchema,
  updateImportSchema,
} from "./imports/imports.schemas.js";
import type { Request, RequestHandler } from "express";
import type { z } from "zod";
import { OrganizationError } from "../organizations/organizations.service.js";
import { ImageError } from "./images/images.service.js";
import { EventError, type EventService } from "./events.service.js";
import {
  analyticsRangeSchema,
  locationSearchSchema,
  backfillImportLocationsSchema,
  engagementSchema,
  cancelEventSchema,
  createAdminEventRequestSchema,
  duplicateEventSchema,
  deleteDraftsSchema,
  createCategorySchema,
  createEventRequestSchema,
  eventIdSchema,
  managementEventListSchema,
  moderateEventSchema,
  promotionActionSchema,
  publicEventListSchema,
  updateAdminEventSchema,
  updateEventSchema,
} from "./events.schemas.js";

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join(".");
    throw new EventError(
      400,
      field ? `Invalid ${field}: ${issue?.message}` : "Invalid event input",
    );
  }
  return result.data;
}

const id = (req: Request, key: "id" | "organizationId" | "imageId") =>
  parse(eventIdSchema, req.params[key]);

function respond(
  work: (req: Request) => Promise<unknown>,
  status = 200,
): RequestHandler {
  return async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      res.status(status).json(await work(req));
    } catch (error) {
      if (
        error instanceof EventError ||
        error instanceof OrganizationError ||
        error instanceof ImageError
      ) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  };
}

function protectedResponse(
  work: (subject: string, req: Request) => Promise<unknown>,
  status = 200,
): RequestHandler {
  return respond((req) => {
    if (!req.verifiedClerkUserId)
      throw new EventError(401, "Authentication required");
    return work(req.verifiedClerkUserId, req);
  }, status);
}

export function eventControllers(service: EventService) {
  const imageBody = (req: Request) => {
    if (!req.is("application/octet-stream"))
      throw new ImageError(
        415,
        "Use application/octet-stream for image uploads.",
      );
    if (!Buffer.isBuffer(req.body) || !req.body.length)
      throw new ImageError(400, "Upload a JPEG, PNG or WebP file.");
    return req.body;
  };
  return {
    automationStatus: protectedResponse((subject) =>
      service.automationStatus(subject),
    ),
    listWebSources: protectedResponse((subject) =>
      service.listWebSources(subject),
    ),
    discoverGoogleImports: protectedResponse((subject, req) =>
      service.discoverGoogleImports(
        subject,
        parse(googleDiscoverySchema, req.body),
      ),
    ),
    discoverWebImports: protectedResponse((subject, req) =>
      service.discoverWebImports(subject, parse(webDiscoverySchema, req.body)),
    ),
    discoverAdminImports: protectedResponse((subject, req) =>
      service.discoverAdminImports(
        subject,
        parse(discoverySearchSchema, req.body),
      ),
    ),
    previewAdminImports: protectedResponse((subject, req) =>
      service.previewAdminImports(
        subject,
        parse(localImportPreviewSchema, req.body).candidates,
      ),
    ),
    extractAdminFlyer: protectedResponse((subject, req) =>
      service.extractAdminFlyer(subject, parse(flyerExtractSchema, req.body)),
    ),
    createAdminFlyerDrafts: protectedResponse((subject, req) =>
      service.createAdminFlyerDrafts(
        subject,
        parse(flyerDraftsSchema, req.body),
      ),
    ),
    createGoogleDrafts: protectedResponse((subject, req) =>
      service.createAdminImportDrafts(
        subject,
        parse(googleDraftsSchema, req.body).candidates,
        true,
      ),
    ),
    createAdminImportDrafts: protectedResponse((subject, req) =>
      service.createAdminImportDrafts(
        subject,
        parse(importDraftsSchema, req.body).candidates,
      ),
    ),
    updateAdminImport: protectedResponse((subject, req) =>
      service.updateAdminImport(subject, parse(updateImportSchema, req.body)),
    ),
    publishAdminImports: protectedResponse((subject, req) =>
      service.publishAdminImports(
        subject,
        parse(publishImportsSchema, req.body).events,
      ),
    ),
    adminUploadImage: protectedResponse(
      (subject, req) => service.adminUploadImage(subject, imageBody(req)),
      201,
    ),
    organizationUploadImage: protectedResponse(
      (subject, req) =>
        service.organizationUploadImage(
          subject,
          id(req, "organizationId"),
          imageBody(req),
        ),
      201,
    ),
    adminImagePreview: protectedResponse((subject, req) =>
      service.adminImagePreview(subject, id(req, "imageId")),
    ),
    organizationImagePreview: protectedResponse((subject, req) =>
      service.organizationImagePreview(
        subject,
        id(req, "organizationId"),
        id(req, "imageId"),
      ),
    ),
    backfillImportLocations: protectedResponse((subject, req) =>
      service.backfillImportLocations(
        subject,
        parse(backfillImportLocationsSchema, req.body).events,
      ),
    ),
    adminLocationSearch: protectedResponse((subject, req) =>
      service.adminLocationSearch(
        subject,
        parse(locationSearchSchema, req.body),
      ),
    ),
    organizationLocationSearch: protectedResponse((subject, req) =>
      service.organizationLocationSearch(
        subject,
        id(req, "organizationId"),
        parse(locationSearchSchema, req.body),
      ),
    ),
    listCategories: respond(() => service.listCategories()),
    createCategory: protectedResponse(
      (subject, req) =>
        service.createCategory(
          subject,
          parse(createCategorySchema, req.body).label,
        ),
      201,
    ),
    publicList: respond((req) =>
      service.publicList(parse(publicEventListSchema, req.query)),
    ),
    publicDetail: respond((req) => service.publicDetail(id(req, "id"))),
    trackEngagement: respond((req) =>
      service.trackEngagement(id(req, "id"), parse(engagementSchema, req.body)),
    ),
    recordActivity: protectedResponse((subject) =>
      service.recordActivity(subject),
    ),
    adminAnalytics: protectedResponse((subject, req) =>
      service.adminAnalytics(
        subject,
        parse(analyticsRangeSchema, req.query).days,
      ),
    ),
    savedList: protectedResponse((subject) => service.savedList(subject)),
    save: protectedResponse((subject, req) =>
      service.save(subject, id(req, "id")),
    ),
    unsave: protectedResponse((subject, req) =>
      service.unsave(subject, id(req, "id")),
    ),
    organizationList: protectedResponse((subject, req) =>
      service.organizationList(
        subject,
        id(req, "organizationId"),
        parse(managementEventListSchema, req.query),
      ),
    ),
    organizationDetail: protectedResponse((subject, req) =>
      service.organizationDetail(
        subject,
        id(req, "organizationId"),
        id(req, "id"),
      ),
    ),
    organizationCreate: protectedResponse(
      (subject, req) =>
        service.createOrganizationEvent(
          subject,
          id(req, "organizationId"),
          parse(createEventRequestSchema, req.body),
        ),
      201,
    ),
    organizationDuplicate: protectedResponse((subject, req) => {
      const input = parse(duplicateEventSchema, req.body);
      return service.duplicateOrganizationEvent(
        subject,
        id(req, "organizationId"),
        id(req, "id"),
        input.version,
        input.requestId,
      );
    }, 201),
    deleteAdminDrafts: protectedResponse((subject, req) =>
      service.deleteAdminDrafts(subject, parse(deleteDraftsSchema, req.body)),
    ),
    adminDuplicate: protectedResponse((subject, req) => {
      const input = parse(duplicateEventSchema, req.body);
      return service.duplicateAdminEvent(
        subject,
        id(req, "id"),
        input.version,
        input.requestId,
      );
    }, 201),
    organizationUpdate: protectedResponse((subject, req) =>
      service.updateOrganizationEvent(
        subject,
        id(req, "organizationId"),
        id(req, "id"),
        parse(updateEventSchema, req.body),
      ),
    ),
    organizationCancel: protectedResponse((subject, req) =>
      service.cancelOrganizationEvent(
        subject,
        id(req, "organizationId"),
        id(req, "id"),
        parse(cancelEventSchema, req.body).version,
      ),
    ),
    adminList: protectedResponse((subject, req) =>
      service.adminList(subject, parse(managementEventListSchema, req.query)),
    ),
    adminDetail: protectedResponse((subject, req) =>
      service.adminDetail(subject, id(req, "id")),
    ),
    adminCreate: protectedResponse(
      (subject, req) =>
        service.createAdminEvent(
          subject,
          parse(createAdminEventRequestSchema, req.body),
        ),
      201,
    ),
    adminUpdate: protectedResponse((subject, req) =>
      service.updateAdminEvent(
        subject,
        id(req, "id"),
        parse(updateAdminEventSchema, req.body),
      ),
    ),
    changePromotion: protectedResponse((subject, req) =>
      service.changePromotion(
        subject,
        id(req, "id"),
        parse(promotionActionSchema, req.body),
      ),
    ),
    moderate: protectedResponse((subject, req) =>
      service.moderate(
        subject,
        id(req, "id"),
        parse(moderateEventSchema, req.body),
      ),
    ),
  };
}
