import { createPaymentRoutes } from "./modules/payments/payments.routes.js";
import type { PaymentService } from "./modules/payments/payments.service.js";
import { createAuditRoutes } from "./modules/audit/audit.routes.js";
import type { AuditService } from "./modules/audit/audit.service.js";
import { auditActivity } from "./middleware/audit-activity.js";
import { createCheckoutRoutes } from "./modules/events/promotions/checkout.routes.js";
import type { CheckoutService } from "./modules/events/promotions/checkout.service.js";
import { createClaimRoutes } from "./modules/events/claims/claims.routes.js";
import type { ClaimService } from "./modules/events/claims/claims.service.js";
import { createContactRoutes } from "./modules/contact/contact.routes.js";
import type { ContactService } from "./modules/contact/contact.service.js";
import { createEventRoutes } from "./modules/events/events.routes.js";
import type { EventService } from "./modules/events/events.service.js";
import type { StaffService } from "./modules/organizations/staff/staff.service.js";
import { createOrganizationRoutes } from "./modules/organizations/organizations.routes.js";
import type { OrganizationService } from "./modules/organizations/organizations.service.js";
import { createClientRoutes } from "./modules/clients/clients.routes.js";
import type { ClientService } from "./modules/clients/clients.service.js";
import express from "express";
import { createOrganizerRoutes } from "./modules/organizers/organizers.routes.js";
import type { OrganizerService } from "./modules/organizers/organizers.service.js";
import cors from "cors";
import helmet from "helmet";
import { createHealthRoutes } from "./routes/health.routes.js";
import { createAuthRoutes } from "./modules/auth/auth.routes.js";
import { notFound } from "./middleware/not-found.js";
import { errorHandler } from "./middleware/error-handler.js";
import type { DatabaseProbe } from "./platform/database-health.js";
import type { SessionVerifier } from "./platform/clerk.js";
import type { AuthService } from "./modules/auth/auth.service.js";

export function createApp(options: {
  databaseProbe: DatabaseProbe;
  auditService?: AuditService;
  paymentService?: PaymentService;
  authService: AuthService;
  verifySession?: SessionVerifier;
  organizerService?: OrganizerService;
  organizationService?: OrganizationService;
  staffService?: StaffService;
  clientService?: ClientService;
  eventService?: EventService;
  checkoutService?: CheckoutService;
  claimService?: ClaimService;
  contactService?: ContactService;
  authorizedParties: string[];
}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: options.authorizedParties,
      methods: ["GET", "POST", "PATCH", "OPTIONS"],
      allowedHeaders: ["Authorization", "Content-Type"],
      credentials: false,
    }),
  );
  if (options.auditService) {
    app.use(auditActivity(options.auditService));
    app.use(
      "/api/v1/audit",
      createAuditRoutes(options.auditService, options.verifySession),
    );
  }
  if (options.paymentService)
    app.use(
      "/api/v1/payments",
      createPaymentRoutes(options.paymentService, options.verifySession),
    );
  app.use("/api/v1", createHealthRoutes(options.databaseProbe));
  app.use(
    "/api/v1/auth",
    createAuthRoutes(options.authService, options.verifySession),
  );
  if (options.organizerService)
    app.use(
      "/api/v1/organizers",
      createOrganizerRoutes(options.organizerService, options.verifySession),
    );
  if (options.organizationService)
    app.use(
      "/api/v1/organizations",
      createOrganizationRoutes(
        options.organizationService,
        options.verifySession,
        options.staffService,
      ),
    );
  if (options.clientService)
    app.use(
      "/api/v1/clients",
      createClientRoutes(options.clientService, options.verifySession),
    );
  if (options.claimService)
    app.use(
      "/api/v1/event-claims",
      createClaimRoutes(options.claimService, options.verifySession),
    );
  app.use(
    "/api/v1",
    createCheckoutRoutes(options.checkoutService, options.verifySession),
  );
  if (options.eventService)
    app.use(
      "/api/v1/events",
      createEventRoutes(options.eventService, options.verifySession),
    );
  if (options.contactService)
    app.use(
      "/api/v1/contact",
      createContactRoutes(options.contactService, options.authorizedParties),
    );
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
