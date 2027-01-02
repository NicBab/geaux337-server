import type {
  EventStatus,
  EventPromotionPlan,
} from "../../../generated/prisma/client.js";
import type { ComplimentaryPlan, PromotionWindow } from "../events.types.js";

const planHours: Record<ComplimentaryPlan, number> = {
  CATEGORY_1D: 24,
  CATEGORY_3D: 72,
  CATEGORY_7D: 168,
  HOMEPAGE_1D: 24,
};

export function isComplimentaryPlan(
  plan: EventPromotionPlan,
): plan is ComplimentaryPlan {
  return plan !== "STANDARD";
}

export function promotionEnd(
  plan: ComplimentaryPlan,
  now: Date,
  eventEnd: Date,
  durationHours = planHours[plan],
) {
  return new Date(
    Math.min(now.getTime() + durationHours * 3600_000, eventEnd.getTime()),
  );
}

export function isOpenPromotion(
  promotion: PromotionWindow | undefined,
  now: Date,
): promotion is PromotionWindow {
  return (
    !!promotion &&
    !promotion.revokedAt &&
    promotion.startsAt <= now &&
    now < promotion.endsAt
  );
}

type Eligibility = {
  status: EventStatus;
  endsAt: Date | null;
  archiveAt: Date | null;
};
export function isPromotionEligible(
  event: Eligibility,
  now: Date,
  organizationActive = true,
) {
  return (
    organizationActive &&
    event.status === "PUBLISHED" &&
    !!event.endsAt &&
    event.endsAt > now &&
    !!event.archiveAt &&
    event.archiveAt > now
  );
}

export function activePromotion(
  event: Eligibility,
  promotion: PromotionWindow | undefined,
  now: Date,
  developmentPromotions = false,
  stripeTestPromotions = false,
) {
  if (
    (promotion?.checkoutId
      ? promotion.developmentOnly && !stripeTestPromotions
      : promotion?.developmentOnly && !developmentPromotions) ||
    !event.endsAt ||
    !isPromotionEligible(event, now) ||
    !isOpenPromotion(promotion, now) ||
    !isComplimentaryPlan(promotion.plan)
  )
    return null;
  return {
    placement:
      promotion.plan === "HOMEPAGE_1D"
        ? ("homepage" as const)
        : ("category" as const),
    startsAt: promotion.startsAt,
    endsAt: new Date(
      Math.min(promotion.endsAt.getTime(), event.endsAt.getTime()),
    ),
  };
}

export function managementPromotion(
  promotion: PromotionWindow | undefined,
  eligible: boolean,
  now: Date,
  developmentPromotions = false,
  stripeTestPromotions = false,
) {
  if (!promotion) return null;
  const status = promotion.revokedAt
    ? "REVOKED"
    : promotion.endsAt <= now
      ? "EXPIRED"
      : !eligible ||
          promotion.startsAt > now ||
          (promotion.checkoutId
            ? promotion.developmentOnly && !stripeTestPromotions
            : promotion.developmentOnly && !developmentPromotions)
        ? "INACTIVE"
        : "ACTIVE";
  return {
    plan: promotion.plan,
    startsAt: promotion.startsAt,
    endsAt: promotion.endsAt,
    status,
    source: promotion.checkoutId
      ? promotion.developmentOnly
        ? ("STRIPE_TEST" as const)
        : ("STRIPE_LIVE" as const)
      : promotion.developmentOnly
        ? ("DEVELOPMENT" as const)
        : ("COMPLIMENTARY" as const),
  };
}
