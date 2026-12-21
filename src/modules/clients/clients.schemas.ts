import { z } from "zod";

export const clientListSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  search: z.string().trim().max(200).default(""),
});
export const clerkUserIdSchema = z
  .string()
  .max(128)
  .regex(/^user_[A-Za-z0-9]+$/);
