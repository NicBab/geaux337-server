import type { Prisma, PrismaClient } from "../../../generated/prisma/client.js";
import type { ActivityDay, EventMetricCounts } from "../events.types.js";

export function createAnalyticsRepository(prisma: PrismaClient) {
  return {
    async counts(scope: Prisma.EventWhereInput, ids: string[]) {
      const counts = new Map<string, EventMetricCounts>();
      if (!ids.length) return counts;
      const rows = await prisma.eventEngagement.groupBy({
        by: ["eventId", "kind"],
        where: { eventId: { in: ids }, event: { is: scope } },
        _count: { _all: true },
      });
      for (const row of rows) {
        const current = counts.get(row.eventId) ?? {
          views: 0,
          saves: 0,
          ticketClicks: 0,
        };
        if (row.kind === "VIEW") current.views = row._count._all;
        if (row.kind === "SAVE") current.saves = row._count._all;
        if (row.kind === "TICKET_CLICK") current.ticketClicks = row._count._all;
        counts.set(row.eventId, current);
      }
      return counts;
    },
    recordActive(userId: string, day: Date) {
      return prisma.dailyActiveUser.createMany({
        data: [{ userId, day }],
        skipDuplicates: true,
      });
    },
    daily(day: string, days: number) {
      // PostgreSQL timestamps are UTC without time zone. Convert to the Central
      // civil day for reporting, and filter by UTC boundaries to use indexes.
      return prisma.$queryRaw<ActivityDay[]>`
        WITH bounds AS (
          SELECT ${day}::date AS last_day,
                 ${day}::date - (${days}::integer - 1) AS first_day
        ), instants AS (
          SELECT first_day, last_day,
            (first_day::timestamp AT TIME ZONE 'America/Chicago') AT TIME ZONE 'UTC' AS start_at,
            ((last_day + 1)::timestamp AT TIME ZONE 'America/Chicago') AT TIME ZONE 'UTC' AS end_at
          FROM bounds
        ), dates AS (
          SELECT generate_series(first_day, last_day, interval '1 day')::date AS day FROM bounds
        ), engagement AS (
          SELECT (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Chicago')::date AS day,
            count(*) FILTER (WHERE kind = 'VIEW')::int AS views,
            count(*) FILTER (WHERE kind = 'SAVE')::int AS saves,
            count(*) FILTER (WHERE kind = 'TICKET_CLICK')::int AS clicks
          FROM "EventEngagement", instants
          WHERE "createdAt" >= start_at AND "createdAt" < end_at
          GROUP BY 1
        ), actives AS (
          SELECT "day", count(*)::int AS total
          FROM "DailyActiveUser", bounds
          WHERE "day" BETWEEN first_day AND last_day
          GROUP BY "day"
        ), accounts AS (
          SELECT (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Chicago')::date AS day,
            count(*)::int AS total
          FROM "User", instants
          WHERE "createdAt" >= start_at AND "createdAt" < end_at
          GROUP BY 1
        )
        SELECT to_char(dates.day, 'YYYY-MM-DD') AS id,
          to_char(dates.day, 'YYYY-MM-DD') || 'T12:00:00.000Z' AS day,
          coalesce(actives.total, 0) AS "activeUsers",
          coalesce(engagement.views, 0) AS "eventViews",
          coalesce(engagement.saves, 0) AS saves,
          coalesce(engagement.clicks, 0) AS "ticketClicks",
          coalesce(accounts.total, 0) AS "newAccounts"
        FROM dates
        LEFT JOIN engagement USING (day)
        LEFT JOIN actives USING (day)
        LEFT JOIN accounts USING (day)
        ORDER BY dates.day
      `;
    },
  };
}
