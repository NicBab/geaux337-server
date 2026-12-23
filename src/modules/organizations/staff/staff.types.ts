export type StaffInvitationInput = {
  phone: string;
  name: string;
  smsConsent: true;
};

export type InvitationPolicy = {
  now: Date;
  expiresAt: Date;
  cooldownMs: number;
  windowMs: number;
  maxPerPhone: number;
  maxPerOrganization: number;
};

export type StaffMutationFailure =
  "scope" | "conflict" | "unavailable" | "limited";
