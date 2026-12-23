import type { Prisma } from "../../../generated/prisma/client.js";
import type { PromotionAdjustment, PromotionChange } from "../events.types.js";

export const promotionSelection = {
  orderBy: { eventVersion: "desc" },
  take: 1,
  select: {
    id: true,
    plan: true,
    startsAt: true,
    endsAt: true,
    revokedAt: true,
  },
} as const satisfies Prisma.Event$promotionsArgs;

export function writePromotion(
  tx: Prisma.TransactionClient,
  event: { id: string; version: number },
  actorUserId: string,
  change: PromotionChange,
) {
  if (change.action === "GRANT") {
    return tx.eventPromotion.create({
      data: {
        eventId: event.id,
        eventVersion: event.version + 1,
        plan: change.plan,
        startsAt: change.startsAt,
        endsAt: change.endsAt,
        grantedByUserId: actorUserId,
        grantReason: change.reason,
      },
    });
  }
  return tx.eventPromotion.update({
    where: { id: change.promotionId, eventId: event.id },
    data: {
      revokedAt: change.revokedAt,
      revokedByUserId: actorUserId,
      revocationReason: change.reason,
    },
  });
}

export async function adjustPromotion(
  tx: Prisma.TransactionClient,
  eventId: string,
  actorUserId: string,
  adjustment: PromotionAdjustment,
  now: Date,
) {
  const active = { eventId, revokedAt: null, endsAt: { gt: now } };
  if (adjustment.action === "REVOKE") {
    await tx.eventPromotion.updateMany({
      where: active,
      data: {
        revokedAt: adjustment.revokedAt,
        revokedByUserId: actorUserId,
        revocationReason: adjustment.reason,
      },
    });
  } else {
    await tx.eventPromotion.updateMany({
      where: {
        ...active,
        endsAt: { gt: adjustment.endsAt },
        startsAt: { lt: adjustment.endsAt },
      },
      data: { endsAt: adjustment.endsAt },
    });
  }
}
