import type { Notifications } from "../../platform/notifications.js";
import type { ContactInput } from "./contact.types.js";

export function createContactService(options: {
  notifications: Pick<Notifications, "email">;
  contactTo: string;
  supportTo: string;
  organizersTo: string;
  billingTo: string;
}) {
  return {
    async submit(input: ContactInput) {
      const recipient =
        input.topic === "Event organizer help"
          ? options.organizersTo
          : input.topic === "Account support"
            ? options.supportTo
            : input.topic === "Billing"
              ? options.billingTo
              : options.contactTo;
      // The visitor cannot choose recipients or spoof the verified From address.
      // Plain text prevents HTML injection. Reply directly to the submitted address.
      const text = `Name: ${input.name}\nReply email: ${input.email}\nTopic: ${input.topic}\n\n${input.message}`;
      return options.notifications.email(
        recipient,
        `Geaux337 website: ${input.topic}`,
        text,
        input.email,
      );
    },
  };
}
export type ContactService = ReturnType<typeof createContactService>;
