import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { z } from "zod";
import type { AuthService } from "../auth/auth.service.js";
import type { VerifiedContacts } from "../../platform/clerk-contacts.js";
import type { Notifications } from "../../platform/notifications.js";
import type { OrganizerRepository } from "./organizers.repository.js";
import type { applicationSchema, listSchema } from "./organizers.schemas.js";

export class OrganizerError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createOrganizerService(options: {
  repository: OrganizerRepository;
  auth: AuthService;
  contacts: (subject: string) => Promise<VerifiedContacts>;
  notifications: Notifications;
  adminSubjects: readonly string[];
  activationSecret: string;
  clientUrl: string;
  onActivated?: (subject: string) => Promise<void>;
}) {
  const { repository, auth, contacts, notifications } = options;
  const administrator = (subject: string) =>
    options.adminSubjects.includes(subject);
  const requireAdmin = (subject: string) => {
    if (!administrator(subject))
      throw new OrganizerError(403, "Platform administrator access required");
  };
  const identity = (subject: string) => auth.ensureIdentity(subject);
  const hash = (id: string, phone: string, code: string) =>
    createHmac("sha256", options.activationSecret)
      .update(JSON.stringify([id, phone, code]))
      .digest("hex");
  async function sendCode(
    record: NonNullable<Awaited<ReturnType<OrganizerRepository["find"]>>>,
    exposeLocalTestCode = false,
  ) {
    const now = new Date();
    const newWindow =
      !record.activationWindowAt ||
      now.getTime() - record.activationWindowAt.getTime() >= 3600000;
    if (record.status !== "APPROVED")
      throw new OrganizerError(409, "Application is not awaiting activation");
    if (
      record.activationSentAt &&
      now.getTime() - record.activationSentAt.getTime() < 60000
    )
      throw new OrganizerError(
        429,
        "Wait one minute before requesting another code",
      );
    if (!newWindow && record.activationSends >= 3)
      throw new OrganizerError(
        429,
        "Activation message limit reached. Try again later.",
      );
    const code = randomInt(0, 1000000).toString().padStart(6, "0");
    const saved = await repository.issue(record.id, record.version, {
      activationHash: hash(record.id, record.verifiedPhone, code),
      activationExpiresAt: new Date(now.getTime() + 15 * 60 * 1000),
      activationSentAt: now,
      activationWindowAt: newWindow ? now : record.activationWindowAt!,
      activationSends: newWindow ? 1 : record.activationSends + 1,
      activationAttempts: 0,
    });
    if (!saved.count)
      throw new OrganizerError(
        409,
        "Application changed. Refresh and try again.",
      );
    const url = options.clientUrl + "/organizer/activate";
    const smsAccepted = await notifications.sms(
      record.verifiedPhone,
      `Geaux337: Your organizer application is approved! Activate at ${url} using code ${code}. Code expires in 15 minutes. Do not share it.`,
    );
    // The local SMS adapter only identifies the explicitly configured fictional
    // recipient, after the startup environment has been validated. Only the
    // authenticated applicant's resend response may contain this synthetic OTP.
    return {
      smsAccepted,
      ...(exposeLocalTestCode &&
      smsAccepted &&
      notifications.isLocalTestRecipient?.(record.verifiedPhone)
        ? { developmentCode: code }
        : {}),
    };
  }
  return {
    async access(subject: string) {
      const user = await identity(subject);
      const record = await repository.find(user.id);
      return {
        user,
        platformAdmin: administrator(subject),
        organizerStatus: record?.status ?? null,
      };
    },
    async apply(subject: string, input: z.infer<typeof applicationSchema>) {
      const user = await identity(subject);
      const contact = await contacts(subject);
      if (!contact.phone)
        throw new OrganizerError(
          403,
          "Verify your phone number with Clerk before applying",
        );
      const record = await repository.submit(user.id, contact.phone, input);
      return { application: record };
    },
    async list(subject: string, input: z.infer<typeof listSchema>) {
      requireAdmin(subject);
      return repository.list(input);
    },
    async detail(subject: string, id: string) {
      requireAdmin(subject);
      const application = await repository.detail(id);
      if (!application) throw new OrganizerError(404, "Application not found");
      return { application };
    },
    async review(subject: string, id: string, approve: boolean) {
      requireAdmin(subject);
      const result = await (approve
        ? repository.approve(id, subject, new Date())
        : repository.reject(id, subject, new Date()));
      if (!result.count)
        throw new OrganizerError(409, "Application is no longer pending");
      const record = await repository.findById(id);
      if (!record) throw new OrganizerError(404, "Application not found");
      if (!approve) return { status: "REJECTED" };
      // Approval is durable even if the messaging provider is unavailable.
      const contact = await contacts(record.user.clerkUserId).catch(() => null);
      if (!contact || contact.phone !== record.verifiedPhone)
        return { status: "APPROVED", smsAccepted: false };
      const delivery = await sendCode(record);
      if (contact.email)
        await notifications.email(
          contact.email,
          "Your Geaux337 organizer application was approved",
          "Open Geaux337 and enter the activation code sent to your verified phone. After activation, your profile will link to the organizer dashboard.",
        );
      return { status: "APPROVED", smsAccepted: delivery.smsAccepted };
    },
    async resend(subject: string) {
      const user = await identity(subject);
      const record = await repository.find(user.id);
      const contact = await contacts(subject);
      if (!record || !contact.phone || contact.phone !== record.verifiedPhone)
        throw new OrganizerError(
          403,
          "Use the original account and verified phone number",
        );
      return sendCode(record, true);
    },
    async activate(subject: string, code: string) {
      const user = await identity(subject);
      const record = await repository.find(user.id);
      const contact = await contacts(subject);
      const now = new Date();
      if (
        !record ||
        record.status !== "APPROVED" ||
        !contact.phone ||
        contact.phone !== record.verifiedPhone
      )
        throw new OrganizerError(
          403,
          "Organizer activation is unavailable for this account",
        );
      if (
        !record.activationHash ||
        !record.activationExpiresAt ||
        record.activationExpiresAt <= now ||
        record.activationAttempts >= 5
      )
        throw new OrganizerError(
          400,
          "Code expired or attempt limit reached. Request a new code.",
        );
      const valid = timingSafeEqual(
        Buffer.from(record.activationHash, "hex"),
        Buffer.from(hash(record.id, contact.phone, code), "hex"),
      );
      const result = await repository.attempt(record, now, valid);
      if (!result.count)
        throw new OrganizerError(
          409,
          "Activation changed. Refresh and try again.",
        );
      if (!valid) throw new OrganizerError(400, "Incorrect activation code");
      // Activation remains durable even if a previously approved claim needs retry.
      await options.onActivated?.(subject).catch(() => undefined);
      if (contact.email)
        await notifications.email(
          contact.email,
          "Welcome to Geaux337 organizers",
          "Your organizer access is active. Open Geaux337 and continue to your organizer dashboard from Profile.",
        );
      return { status: "ACTIVE" };
    },
  };
}
export type OrganizerService = ReturnType<typeof createOrganizerService>;
