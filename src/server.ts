import { createGeoapifyLocationSearch } from "./platform/geocoding.js";
import { createEventRepository } from "./modules/events/events.repository.js";
import { createEventService } from "./modules/events/events.service.js";
import { createStaffRepository } from "./modules/organizations/staff/staff.repository.js";
import { createStaffService } from "./modules/organizations/staff/staff.service.js";
import { createOrganizationRepository } from "./modules/organizations/organizations.repository.js";
import { createOrganizationService } from "./modules/organizations/organizations.service.js";
import { createClerkClient } from "@clerk/backend";
import { createClientRepository } from "./modules/clients/clients.repository.js";
import { createClientService } from "./modules/clients/clients.service.js";
import { createOrganizerRepository } from "./modules/organizers/organizers.repository.js";
import { createOrganizerService } from "./modules/organizers/organizers.service.js";
import { createClerkContactReader } from "./platform/clerk-contacts.js";
import { createNotifications } from "./platform/notifications.js";
import { env } from "./config/env.js";
import { prisma } from "./config/prisma.js";
import { createDatabaseProbe } from "./platform/database-health.js";
import { createClerkVerifier } from "./platform/clerk.js";
import { createAuthRepository } from "./modules/auth/auth.repository.js";
import { createAuthService } from "./modules/auth/auth.service.js";
import { createApp } from "./app.js";

const verifySession =
  env.CLERK_ENABLED === "true" &&
  env.CLERK_SECRET_KEY &&
  env.CLERK_PUBLISHABLE_KEY &&
  env.CLERK_ISSUER
    ? createClerkVerifier({
        secretKey: env.CLERK_SECRET_KEY,
        publishableKey: env.CLERK_PUBLISHABLE_KEY,
        issuer: env.CLERK_ISSUER,
        authorizedParties: env.CLERK_AUTHORIZED_PARTIES,
      })
    : undefined;
const authService = createAuthService(createAuthRepository(prisma));
const organizerService =
  verifySession && env.CLERK_SECRET_KEY && env.ORGANIZER_ACTIVATION_SECRET
    ? createOrganizerService({
        repository: createOrganizerRepository(prisma),
        auth: authService,
        contacts: createClerkContactReader(env.CLERK_SECRET_KEY),
        notifications: createNotifications(),
        adminSubjects: env.PLATFORM_ADMIN_CLERK_USER_IDS,
        activationSecret: env.ORGANIZER_ACTIVATION_SECRET,
        clientUrl: env.CLIENT_URL,
      })
    : undefined;
const organizationService = verifySession
  ? createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth: authService,
      adminSubjects: env.PLATFORM_ADMIN_CLERK_USER_IDS,
    })
  : undefined;
const eventService = organizationService
  ? createEventService({
      repository: createEventRepository(prisma),
      searchLocations: env.GEOAPIFY_API_KEY
        ? createGeoapifyLocationSearch(env.GEOAPIFY_API_KEY)
        : undefined,
      organizations: organizationService,
      auth: authService,
      adminSubjects: env.PLATFORM_ADMIN_CLERK_USER_IDS,
    })
  : undefined;
const staffService =
  organizationService && env.CLERK_SECRET_KEY
    ? createStaffService({
        repository: createStaffRepository(prisma),
        organizations: organizationService,
        auth: authService,
        contacts: createClerkContactReader(env.CLERK_SECRET_KEY),
        notifications: createNotifications(),
        clientUrl: env.CLIENT_URL,
      })
    : undefined;
const clientService =
  verifySession && env.CLERK_SECRET_KEY
    ? createClientService(
        createClientRepository(
          createClerkClient({ secretKey: env.CLERK_SECRET_KEY }),
        ),
        env.PLATFORM_ADMIN_CLERK_USER_IDS,
      )
    : undefined;
const databaseProbe = createDatabaseProbe(prisma);
const app = createApp({
  databaseProbe,
  authService,
  organizerService,
  organizationService,
  staffService,
  eventService,
  clientService,
  verifySession,
  authorizedParties: env.CLERK_AUTHORIZED_PARTIES,
});
const server = app.listen(env.PORT, env.HOST, () => {
  const browserHost =
    env.HOST === "0.0.0.0" || env.HOST === "::"
      ? "localhost"
      : env.HOST.includes(":")
        ? `[${env.HOST}]`
        : env.HOST;
  const baseUrl = `http://${browserHost}:${env.PORT}`;
  console.log(`Geaux337 API listening on ${baseUrl}`);
  console.log(`Health: ${baseUrl}/api/v1/health`);
  console.log(
    `Clerk authentication: ${verifySession ? "configured" : "not configured"}`,
  );
  if (env.DEV_TEST_SMS_PHONE)
    console.log(
      "SMS: local test delivery enabled for the configured fictional number; real SMS disabled",
    );
  void databaseProbe().then((connected) => {
    if (connected) {
      console.log("PostgreSQL: connected");
    } else {
      console.error(
        "PostgreSQL: unavailable — check DATABASE_URL and database connectivity",
      );
    }
  });
});
let stopping = false;
async function shutdown(exitCode: number) {
  if (stopping) return;
  stopping = true;
  const timeout = setTimeout(() => process.exit(1), 10000);
  timeout.unref();
  try {
    if (server.listening)
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    await prisma.$disconnect();
    process.exitCode = exitCode;
  } catch {
    process.exitCode = 1;
  } finally {
    clearTimeout(timeout);
  }
}
server.on("error", () => {
  console.error("Geaux337 API failed to listen");
  void shutdown(1);
});
process.once("SIGINT", () => void shutdown(0));
process.once("SIGTERM", () => void shutdown(0));
