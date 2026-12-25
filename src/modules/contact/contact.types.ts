import type { z } from "zod";
import type { contactSchema } from "./contact.schemas.js";
export type ContactInput = z.infer<typeof contactSchema>;
