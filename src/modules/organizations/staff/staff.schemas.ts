import { z } from "zod";

export const staffInvitationSchema = z
  .object({
    phone: z
      .string()
      .trim()
      .regex(/^\+[1-9]\d{7,14}$/),
    name: z.string().trim().max(120).default(""),
    smsConsent: z.literal(true),
  })
  .strict();
