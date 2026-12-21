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
  authService: AuthService;
  verifySession?: SessionVerifier;
  organizerService?: OrganizerService;
  clientService?: ClientService;
  authorizedParties: string[];
}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: options.authorizedParties,
      methods: ["GET", "POST", "OPTIONS"],
      allowedHeaders: ["Authorization", "Content-Type"],
      credentials: false,
    }),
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
  if (options.clientService)
    app.use(
      "/api/v1/clients",
      createClientRoutes(options.clientService, options.verifySession),
    );
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
