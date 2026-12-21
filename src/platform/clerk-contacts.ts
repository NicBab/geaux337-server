import { createClerkClient } from "@clerk/backend";

export type VerifiedContacts = { phone: string | null; email: string | null };

export function createClerkContactReader(secretKey: string) {
  const clerk = createClerkClient({ secretKey });
  return async (userId: string): Promise<VerifiedContacts> => {
    const user = await clerk.users.getUser(userId);
    const phone = user.phoneNumbers.find(
      (item) =>
        item.id === user.primaryPhoneNumberId &&
        item.verification?.status === "verified",
    );
    const email = user.emailAddresses.find(
      (item) =>
        item.id === user.primaryEmailAddressId &&
        item.verification?.status === "verified",
    );
    return {
      phone: phone?.phoneNumber ?? null,
      email: email?.emailAddress ?? null,
    };
  };
}
