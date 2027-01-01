import { z } from "zod";
export const auditQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  search: z.string().trim().max(200).default(""),
  domain: z
    .enum(["all", "clients", "organizers", "events", "security", "payments"])
    .default("all"),
  outcome: z.enum(["all", "success", "denied", "error"]).default("all"),
  sort: z
    .enum(["timestamp", "actor", "action", "resource", "outcome", "detail"])
    .default("timestamp"),
  direction: z.enum(["asc", "desc"]).default("desc"),
});
export type AuditQuery = z.infer<typeof auditQuery>;
