import { createAuditRepository } from "./modules/audit/audit.repository.js";
import { createAuditService } from "./modules/audit/audit.service.js";
import { createPaymentRepository } from "./modules/payments/payments.repository.js";
import {
  createPaymentService,
  type PaymentService,
} from "./modules/payments/payments.service.js";
import { createStripePayments } from "./platform/stripe-payments.js";
import { createStripeCheckout } from "./platform/stripe.js";
import { createCheckoutRepository } from "./modules/events/promotions/checkout.repository.js";
import { createCheckoutService } from "./modules/events/promotions/checkout.service.js";
import { createClaimRepository } from "./modules/events/claims/claims.repository.js";
import {
  createClaimService,
  type ClaimService,
} from "./modules/events/claims/claims.service.js";
import { createAutomationRepository } from "./modules/events/imports/automation.repository.js";
import { createAutomationScheduler } from "./modules/events/imports/automation.service.js";
import type { AutomationSettings } from "./modules/events/imports/automation.types.js";
import { createWebIngestion } from "./modules/events/imports/web-ingestion.service.js";
import { createPublicHtmlReader } from "./platform/public-https.js";
import { createLocalListingEnricher } from "./modules/events/imports/local-listings.service.js";
import { createTicketmasterDiscovery } from "./modules/events/imports/ticketmaster.service.js";
import { createContactService } from "./modules/contact/contact.service.js";
import { createR2Storage } from "./platform/r2-storage.js";
import { createImageRepository } from "./modules/events/images/images.repository.js";
import { createImageService } from "./modules/events/images/images.service.js";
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
        onActivated: async (subject) => {
          await claimService?.finalize(subject);
        },
      })
    : undefined;
const claimService: ClaimService | undefined = organizerService
  ? createClaimService({
      repository: createClaimRepository(prisma),
      auth: authService,
      organizers: organizerService,
      adminSubjects: env.PLATFORM_ADMIN_CLERK_USER_IDS,
    })
  : undefined;
const organizationService = verifySession
  ? createOrganizationService({
      repository: createOrganizationRepository(prisma),
      auth: authService,
      adminSubjects: env.PLATFORM_ADMIN_CLERK_USER_IDS,
    })
  : undefined;
const r2Storage =
  env.R2_ACCOUNT_ID &&
  env.R2_ACCESS_KEY_ID &&
  env.R2_SECRET_ACCESS_KEY &&
  env.R2_PRIVATE_BUCKET &&
  env.R2_PUBLIC_BUCKET &&
  env.R2_PUBLIC_BASE_URL
    ? createR2Storage({
        accountId: env.R2_ACCOUNT_ID,
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        privateBucket: env.R2_PRIVATE_BUCKET,
        publicBucket: env.R2_PUBLIC_BUCKET,
        publicBaseUrl: env.R2_PUBLIC_BASE_URL,
      })
    : undefined;
const automationSettings: AutomationSettings = {
  enabled: env.EVENT_AUTOMATION_ENABLED === "true",
  sourceIds: env.EVENT_AUTOMATION_SOURCES,
  autoPublishSourceIds: env.EVENT_AUTOMATION_AUTO_PUBLISH_SOURCES,
  intervalHours: env.EVENT_AUTOMATION_INTERVAL_HOURS,
  days: env.EVENT_AUTOMATION_DAYS,
  actorSubject: env.EVENT_AUTOMATION_ADMIN_SUBJECT,
};
const automationRepository = createAutomationRepository(prisma);
const auditService = createAuditService(
  createAuditRepository(prisma),
  env.PLATFORM_ADMIN_CLERK_USER_IDS,
);
const livemode = env.NODE_ENV === "production";
const checkoutService =
  organizationService &&
  env.STRIPE_PROMOTIONS_ENABLED === "true" &&
  env.STRIPE_SECRET_KEY &&
  env.STRIPE_WEBHOOK_SECRET
    ? createCheckoutService({
        repository: createCheckoutRepository(prisma, livemode),
        livemode,
        onPaymentChanged: async (intent) => {
          await paymentService?.byIntent(intent);
        },
        organizations: organizationService,
        stripe: createStripeCheckout(
          env.STRIPE_SECRET_KEY,
          env.STRIPE_WEBHOOK_SECRET,
          env.STRIPE_ORGANIZER_URL,
        ),
      })
    : undefined;
const paymentService: PaymentService | undefined = organizationService
  ? createPaymentService({
      repository: createPaymentRepository(prisma, livemode),
      livemode,
      organizations: organizationService,
      admins: env.PLATFORM_ADMIN_CLERK_USER_IDS,
      audit: auditService,
      checkout: checkoutService,
      stripe:
        checkoutService && env.STRIPE_SECRET_KEY
          ? createStripePayments(env.STRIPE_SECRET_KEY)
          : undefined,
    })
  : undefined;
const eventService = organizationService
  ? createEventService({
      repository: createEventRepository(prisma, livemode),
      automation: {
        settings: automationSettings,
        repository: automationRepository,
      },
      stripeTestPromotions: !!checkoutService && !livemode,
      developmentPromotions:
        env.NODE_ENV === "development" && env.PROMOTIONS_DEV_MODE === "true",
      images: r2Storage
        ? createImageService(createImageRepository(prisma), r2Storage)
        : undefined,
      webIngestion:
        env.EVENT_INGESTION_URL && env.EVENT_INGESTION_TOKEN
          ? createWebIngestion(
              env.EVENT_INGESTION_URL,
              env.EVENT_INGESTION_TOKEN,
            )
          : undefined,
      enrichLocalImports: createLocalListingEnricher(
        createPublicHtmlReader(env.EVENT_IMPORT_LOCAL_HOSTS),
      ),
      discoverImports: env.TICKETMASTER_API_KEY
        ? createTicketmasterDiscovery(env.TICKETMASTER_API_KEY)
        : undefined,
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
  auditService,
  paymentService,
  contactService: createContactService({
    notifications: createNotifications(),
    contactTo: env.EMAIL_CONTACT_TO,
    supportTo: env.EMAIL_REPLY_TO,
    organizersTo: env.EMAIL_ORGANIZERS_TO,
    billingTo: env.EMAIL_BILLING_TO,
  }),
  authService,
  organizerService,
  claimService,
  organizationService,
  staffService,
  eventService,
  checkoutService,
  clientService,
  verifySession,
  authorizedParties: env.CLERK_AUTHORIZED_PARTIES,
});
const scheduler = eventService
  ? createAutomationScheduler({
      settings: automationSettings,
      repository: automationRepository,
      runSource: eventService.automateSource,
    })
  : undefined;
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
  console.log(
    `R2 image storage: ${r2Storage ? "configured (not yet verified)" : "not configured"}`,
  );
  console.log(
    `Contact email: ${env.RESEND_API_KEY ? "configured (delivery not yet verified)" : "not configured"}`,
  );
  if (env.DEV_TEST_SMS_PHONE)
    console.log(
      "SMS: local test delivery enabled for the configured fictional number; real SMS disabled",
    );
  console.log(
    `Stripe ${livemode ? "live" : "sandbox"} promotions: ${checkoutService ? "enabled" : "disabled"}`,
  );
  scheduler?.start();
  console.log(
    `Scheduled event ingestion: ${automationSettings.enabled ? "enabled" : "disabled"}`,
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
  scheduler?.stop();
  const timeout = setTimeout(() => process.exit(1), 10000);
  timeout.unref();
  try {
    if (server.listening)
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    // Stop starting new runs and allow current work to finish within the existing shutdown deadline.
    await scheduler?.pending();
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
