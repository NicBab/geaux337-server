import type { z } from "zod";
import type {
  EventStatus,
  EventActorKind,
  EventPromotionPlan,
} from "../../generated/prisma/client.js";
import type {
  createEventSchema,
  deleteDraftsSchema,
  createAdminEventSchema,
  managementEventListSchema,
  publicEventListSchema,
  moderateEventSchema,
  promotionActionSchema,
} from "./events.schemas.js";

export type EventInput = z.infer<typeof createEventSchema>;
export type AdminEventInput = z.infer<typeof createAdminEventSchema>;
export type ManagementEventList = z.infer<typeof managementEventListSchema>;
export type PublicEventList = z.infer<typeof publicEventListSchema>;
export type ModerationInput = z.infer<typeof moderateEventSchema>;
export type EventContent = Omit<EventInput, "intent" | "schedule"> & {
  schedule: { startsAt: Date; endsAt: Date }[];
  archiveAt: Date | null;
  imageThumbnailUrl?: string | null;
  imageDetailUrl?: string | null;
};
export type EventScope =
  | { kind: "ADMIN"; userId: string }
  | { kind: "OWNER" | "STAFF"; userId: string; organizationId: string };
export type EventDisplayStatus = EventStatus | "PASSED";
export type EventDecision = {
  status: EventStatus;
  actorKind: EventActorKind;
  reason: string | null;
  publishedAt: Date | null;
};
export type EventWriteFailure = "scope" | "conflict";

export type EngagementInput = {
  requestId: string;
  kind: "VIEW" | "TICKET_CLICK";
};
export type EventMetricCounts = {
  views: number;
  saves: number;
  ticketClicks: number;
};
export type ActivityDay = {
  id: string;
  day: string;
  activeUsers: number;
  eventViews: number;
  saves: number;
  ticketClicks: number;
  newAccounts: number;
};

export type PromotionInput = z.infer<typeof promotionActionSchema>;
export type ComplimentaryPlan = Exclude<EventPromotionPlan, "STANDARD">;
export type PromotionWindow = {
  id: string;
  plan: EventPromotionPlan;
  startsAt: Date;
  endsAt: Date;
  revokedAt: Date | null;
  developmentOnly: boolean;
  checkoutId?: string | null;
};
export type PromotionChange =
  | {
      action: "GRANT";
      plan: ComplimentaryPlan;
      startsAt: Date;
      endsAt: Date;
      reason: string;
      developmentOnly?: boolean;
      replacePromotionId?: string;
    }
  | { action: "REVOKE"; promotionId: string; revokedAt: Date; reason: string };
export type PromotionAdjustment =
  | { action: "REVOKE"; revokedAt: Date; reason: string }
  | { action: "SHORTEN"; endsAt: Date };

export type DeleteDraftsInput = z.infer<typeof deleteDraftsSchema>;
