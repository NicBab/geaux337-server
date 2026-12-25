import { z } from "zod";

export const contactSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .refine((value) => !/[\r\n]/.test(value)),
    email: z.string().trim().email().max(254),
    topic: z.enum([
      "General question",
      "Event organizer help",
      "Local partnership",
      "Press & media",
      "Merchandise",
      "Event tip",
      "Account support",
      "Billing",
    ]),
    message: z.string().trim().min(1).max(3000),
    website: z.literal("").optional(),
  })
  .strict();
