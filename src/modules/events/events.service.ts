import {
  importDraftContent,
  importMetadata,
  missingImportFacts,
  isImportExpired,
} from "./imports/imports.service.js";
import type {
  ImportCandidate,
  DiscoverySearch,
  ImportMetadata,
  ImportSearch,
} from "./imports/imports.types.js";
import {
  emptyImage,
  ImageError,
  type ImageService,
} from "./images/images.service.js";
import type {
  CurrentImage,
  ImageInput,
  PreparedImage,
} from "./images/images.types.js";
import type { LocationSearch } from "../../platform/geocoding.js";
import type { AuthService } from "../auth/auth.service.js";
import {
  OrganizationError,
  type OrganizationService,
} from "../organizations/organizations.service.js";
import type { EventRepository } from "./events.repository.js";
import type {
  AdminEventInput,
  EngagementInput,
  EventMetricCounts,
  EventContent,
  EventDecision,
  EventDisplayStatus,
  EventInput,
  EventScope,
  EventWriteFailure,
  ManagementEventList,
  ModerationInput,
  PublicEventList,
  PromotionInput,
  PromotionChange,
  PromotionAdjustment,
} from "./events.types.js";
import type { EventStatus } from "../../generated/prisma/client.js";

import {
  activePromotion,
  isComplimentaryPlan,
  isOpenPromotion,
  isPromotionEligible,
  managementPromotion,
  promotionEnd,
} from "./promotions/promotions.policy.js";

export class EventError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const central = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function civilTime(date: Date) {
  const parts = Object.fromEntries(
    central.formatToParts(date).map(({ type, value }) => [type, Number(value)]),
  );
  const { year, month, day, hour, minute, second } = parts;
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    second === undefined ||
    [year, month, day, hour, minute, second].some(
      (part) => !Number.isFinite(part),
    )
  )
    throw new EventError(400, "Invalid event schedule");
  return { year, month, day, hour, minute, second };
}

// 03:00 Central is unambiguous on both US DST transition dates. Convert the
// next civil day rather than adding 24 hours to the event's UTC end.
export function eventArchiveAt(endsAt: Date): Date {
  const end = civilTime(endsAt);
  const target = Date.UTC(end.year, end.month - 1, end.day + 1, 3);
  let candidate = target;
  for (let i = 0; i < 3; i++) {
    const local = civilTime(new Date(candidate));
    const observed = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
    );
    candidate += target - observed;
    if (target === observed) return new Date(candidate);
  }
  throw new EventError(400, "Unable to determine the Central archive time");
}

type Schedule = {
  status: EventStatus;
  endsAt: Date | null;
  archiveAt: Date | null;
};
function displayStatus(event: Schedule, now: Date): EventDisplayStatus {
  if (event.status !== "PUBLISHED") return event.status;
  if (event.archiveAt && event.archiveAt <= now) return "ARCHIVED";
  if (event.endsAt && event.endsAt <= now) return "PASSED";
  return "PUBLISHED";
}

function normalize(input: EventInput, now: Date): EventContent {
  const { intent, schedule = [], ...content } = input;
  if (schedule.length) {
    const civilDay = (date: Date) => {
      const { year, month, day } = civilTime(date);
      return Date.UTC(year, month - 1, day);
    };
    for (const [index, slot] of schedule.entries()) {
      const previous = schedule[index - 1];
      const startDay = civilDay(slot.startsAt);
      const endDay = civilDay(slot.endsAt);
      if (
        slot.endsAt <= slot.startsAt ||
        endDay - startDay > 86400000 ||
        (previous &&
          (slot.startsAt < previous.endsAt ||
            startDay - civilDay(previous.startsAt) !== 86400000))
      )
        throw new EventError(
          400,
          "Schedule days must be consecutive, ordered and non-overlapping, with valid start and end times",
        );
    }
    content.startsAt = schedule[0]!.startsAt;
    content.endsAt = schedule[schedule.length - 1]!.endsAt;
  }
  if (content.startsAt && content.endsAt && content.endsAt <= content.startsAt)
    throw new EventError(400, "Event end must be after its start");
  if ((content.latitude === null) !== (content.longitude === null))
    throw new EventError(
      400,
      "Latitude and longitude must be supplied together",
    );
  if (content.ticketMode !== "EXTERNAL" && content.ticketUrl !== null)
    throw new EventError(400, "Only external ticketing accepts a ticket URL");
  if (
    content.ticketMode !== "NATIVE" &&
    (content.capacity !== null || content.maxPerOrder !== null)
  )
    throw new EventError(
      400,
      "Capacity and order limits are reserved for native ticketing",
    );
  if (content.ticketMode === "NONE" && content.priceCents !== 0)
    throw new EventError(
      400,
      "Events without tickets must use a zero ticket price",
    );
  if (
    content.capacity !== null &&
    content.maxPerOrder !== null &&
    content.maxPerOrder > content.capacity
  )
    throw new EventError(
      400,
      "Maximum tickets per order cannot exceed capacity",
    );
  const normalized = {
    ...content,
    schedule,
    archiveAt: content.endsAt ? eventArchiveAt(content.endsAt) : null,
  };
  if (intent === "PUBLISH") requirePublishable(normalized, now);
  return normalized;
}

type Publishable = Pick<
  EventContent,
  | "description"
  | "startsAt"
  | "endsAt"
  | "archiveAt"
  | "venueName"
  | "address"
  | "ticketMode"
  | "ticketUrl"
>;
function requirePublishable(event: Publishable, now: Date) {
  if (event.ticketMode === "NATIVE")
    throw new EventError(
      409,
      "Native ticketing is not enabled. Save a draft or choose external ticketing.",
    );
  if (
    !event.description.trim() ||
    !event.venueName.trim() ||
    !event.address.trim() ||
    !event.startsAt ||
    !event.endsAt ||
    !event.archiveAt ||
    event.endsAt <= event.startsAt
  )
    throw new EventError(
      400,
      "Complete the event description, venue, address and schedule before publishing",
    );
  if (event.endsAt <= now)
    throw new EventError(409, "Past events cannot be published");
  if (event.ticketMode === "EXTERNAL" && !event.ticketUrl)
    throw new EventError(400, "Enter an HTTPS ticket link before publishing");
}

type PublicRow = Awaited<
  ReturnType<EventRepository["publicList"]>
>["events"][number];
type ManagementRow = Awaited<
  ReturnType<EventRepository["list"]>
>["events"][number];
type DetailRow = NonNullable<Awaited<ReturnType<EventRepository["find"]>>>;

function publicView(
  event: PublicRow,
  now: Date,
  developmentPromotions: boolean,
) {
  const { promotions, categoryRecord, ...record } = event;
  return {
    ...record,
    categoryLabel: categoryRecord.label,
    status: displayStatus(event, now),
    promotion: activePromotion(
      event,
      promotions[0],
      now,
      developmentPromotions,
    ),
  };
}
function managementView(
  event: ManagementRow,
  now: Date,
  metrics: EventMetricCounts | null,
  developmentPromotions: boolean,
) {
  const { statusHistory, organization, promotions, categoryRecord, ...record } =
    event;
  const eligible = isPromotionEligible(
    event,
    now,
    event.organizationId === null ||
      organization?.application.status === "ACTIVE",
  );
  return {
    ...record,
    categoryLabel: categoryRecord.label,
    metrics,
    promotionEligible: eligible,
    promotionGrant: managementPromotion(
      promotions[0],
      eligible,
      now,
      developmentPromotions,
    ),
    status: displayStatus(event, now),
    storedStatus: event.status,
    organizerApplicationId: organization?.applicationId ?? null,
    lastReason:
      statusHistory.find((entry) => entry.reason !== null)?.reason ?? null,
  };
}
function detailView(
  event: DetailRow,
  now: Date,
  metrics: EventMetricCounts | null,
  developmentPromotions: boolean,
) {
  return {
    ...managementView(event, now, metrics, developmentPromotions),
    statusHistory: event.statusHistory,
  };
}
function reject(error: EventWriteFailure): never {
  if (error === "scope") throw new EventError(404, "Organization not found");
  throw new EventError(409, "Event or access changed. Refresh and try again.");
}

export function createEventService(options: {
  repository: EventRepository;
  organizations: OrganizationService;
  auth: AuthService;
  adminSubjects: readonly string[];
  clock?: () => Date;
  searchLocations?: LocationSearch;
  discoverImports?: ImportSearch;
  images?: ImageService;
  developmentPromotions?: boolean;
}) {
  const { repository, organizations, auth, adminSubjects } = options;
  const developmentPromotions = options.developmentPromotions === true;
  const clock = options.clock ?? (() => new Date());

  const zeroMetrics = { views: 0, saves: 0, ticketClicks: 0 };
  async function managementList(
    scope: EventScope,
    rows: ManagementRow[],
    now: Date,
  ) {
    const counts = await repository
      .engagementCounts(
        scope,
        rows.map((row) => row.id),
      )
      .catch(() => null);
    return rows.map((row) =>
      managementView(
        row,
        now,
        counts ? (counts.get(row.id) ?? zeroMetrics) : null,
        developmentPromotions,
      ),
    );
  }
  async function managedDetail(scope: EventScope, row: DetailRow, now: Date) {
    // An analytics read failure must not turn a committed event write into an
    // apparent failure. Null signals unavailable rather than a false zero.
    const counts = await repository
      .engagementCounts(scope, [row.id])
      .catch(() => null);
    return detailView(
      row,
      now,
      counts ? (counts.get(row.id) ?? zeroMetrics) : null,
      developmentPromotions,
    );
  }
  function dayKey(now: Date) {
    const { year, month, day } = civilTime(now);
    return [
      year,
      String(month).padStart(2, "0"),
      String(day).padStart(2, "0"),
    ].join("-");
  }

  async function scopeFor(
    subject: string,
    organizationId: string,
    manage: boolean,
  ): Promise<EventScope> {
    const access = await organizations.authorize(
      subject,
      organizationId,
      manage ? "events:manage" : "events:read",
    );
    return { kind: access.role, userId: access.userId, organizationId };
  }
  async function adminScope(
    subject: string,
  ): Promise<Extract<EventScope, { kind: "ADMIN" }>> {
    if (!adminSubjects.includes(subject))
      throw new EventError(403, "Platform administrator access required");
    return { kind: "ADMIN", userId: (await auth.ensureIdentity(subject)).id };
  }
  async function find(scope: EventScope, id: string) {
    const event = await repository.find(scope, id);
    if (!event) throw new EventError(404, "Event not found");
    return event;
  }
  function decide(
    scope: EventScope,
    status: EventStatus,
    publishedAt: Date | null,
    reason: string | null = null,
  ): EventDecision {
    if (scope.kind === "STAFF")
      throw new OrganizationError(403, "Organization permission denied");
    return { status, actorKind: scope.kind, publishedAt, reason };
  }
  function checkVersion(event: DetailRow, version: number) {
    if (event.version !== version)
      throw new EventError(409, "Event changed. Refresh and try again.");
  }

  function promotionAdjustment(
    event: DetailRow,
    next: EventStatus,
    now: Date,
    content?: EventContent,
  ): { adjustment: PromotionAdjustment; now: Date } | undefined {
    const grant = event.promotions[0];
    if (!isOpenPromotion(grant, now)) return undefined;
    if (
      next !== "PUBLISHED" ||
      (content && content.category !== event.category)
    ) {
      return {
        now,
        adjustment: {
          action: "REVOKE",
          revokedAt: now,
          reason:
            next !== "PUBLISHED"
              ? "Listing removed from publication"
              : "Event category changed",
        },
      };
    }
    if (content?.endsAt && content.endsAt < grant.endsAt) {
      return { now, adjustment: { action: "SHORTEN", endsAt: content.endsAt } };
    }
    return undefined;
  }

  function requireImages() {
    if (!options.images)
      throw new ImageError(503, "Image uploads are not configured.");
    return options.images;
  }
  async function prepareCover(
    scope: EventScope,
    input: ImageInput,
    publish: boolean,
    current?: CurrentImage,
  ): Promise<PreparedImage> {
    if (options.images)
      return options.images.prepare(scope, input, publish, current);
    if (input.imageId || current?.imageId)
      throw new ImageError(503, "Managed image storage unavailable.");
    return {
      fields: emptyImage(input.imageUrl),
      rollback: async () => {},
      committed: async () => {},
    };
  }
  function hideCover(current: CurrentImage): PreparedImage | undefined {
    if (!current.imageId) return undefined;
    return (
      options.images?.hide(current) ?? {
        fields: { ...emptyImage(), imageId: current.imageId },
        rollback: async () => {},
        committed: async () => {},
      }
    );
  }
  // Development requests activate only on first publication or a changed plan.
  // Ordinary edits never renew a grant or undo an administrator revocation.
  function developmentChange(
    scope: EventScope,
    content: EventContent,
    publish: boolean,
    now: Date,
    current?: DetailRow,
  ): PromotionChange | undefined {
    if (
      !developmentPromotions ||
      scope.kind !== "OWNER" ||
      !publish ||
      !content.endsAt
    )
      return;
    const grant = current?.promotions[0];
    if (
      current?.status === "PUBLISHED" &&
      current.requestedPromotionPlan === content.requestedPromotionPlan &&
      grant
    )
      return;
    const open = isOpenPromotion(grant, now);
    if (!isComplimentaryPlan(content.requestedPromotionPlan)) {
      if (open && grant.developmentOnly)
        return {
          action: "REVOKE",
          promotionId: grant.id,
          revokedAt: now,
          reason: "Development plan removed",
        };
      return;
    }
    return {
      action: "GRANT",
      plan: content.requestedPromotionPlan,
      startsAt: now,
      endsAt: promotionEnd(content.requestedPromotionPlan, now, content.endsAt),
      reason: "Development-only placement",
      developmentOnly: true,
      replacePromotionId: open ? grant.id : undefined,
    };
  }
  async function create(
    scope: EventScope,
    input: EventInput,
    hostName: string | null = null,
    requestId?: string,
    imported?: ImportMetadata,
  ) {
    const now = clock();
    if (requestId) {
      const previous = await repository.findCreated(scope, requestId);
      if (previous) return { event: await managedDetail(scope, previous, now) };
    }
    const content = normalize(input, now);
    if (!(await repository.categoryExists(content.category)))
      throw new EventError(400, "Select an existing event category");
    const publish = input.intent === "PUBLISH";
    const cover = await prepareCover(scope, input, publish);
    const result = await repository.create(
      scope,
      { ...content, ...cover.fields },
      decide(
        scope,
        publish ? "PUBLISHED" : "DRAFT",
        publish ? now : null,
        imported ? "Imported external listing; source review required" : null,
      ),
      hostName,
      developmentChange(scope, content, publish, now),
      requestId,
      imported,
    );
    if ("error" in result) {
      await cover.rollback();
      if (requestId && result.error === "conflict") {
        const previous = await repository.findCreated(scope, requestId);
        if (previous)
          return { event: await managedDetail(scope, previous, now) };
      }
      reject(result.error);
    }
    await cover.committed();
    return { event: await managedDetail(scope, result.event, now) };
  }

  async function duplicate(
    scope: EventScope,
    id: string,
    version: number,
    requestId: string,
  ) {
    if (id === requestId)
      throw new EventError(400, "Use a new request ID for duplication");
    const source = await find(scope, id);
    if (scope.kind === "ADMIN" && source.organizationId !== null)
      throw new EventError(
        403,
        "Organizer-owned events must be duplicated by their organizer",
      );
    if (source.importSource && !source.importReviewedAt)
      throw new EventError(
        409,
        "Review and publish the imported listing before duplicating it",
      );
    const previous = await repository.findCreated(scope, requestId);
    if (previous)
      return { event: await managedDetail(scope, previous, clock()) };
    checkVersion(source, version);
    const imageId = source.imageId
      ? await requireImages().clone(scope, source.imageId, source.id)
      : null;
    const input: EventInput = {
      title: source.title,
      description: source.description,
      category: source.category,
      startsAt: source.startsAt,
      endsAt: source.endsAt,
      schedule: source.schedule,
      venueName: source.venueName,
      address: source.address,
      city: source.city,
      ageInfo: source.ageInfo,
      imageId,
      imageUrl: imageId ? null : source.imageUrl,
      websiteUrl: source.websiteUrl,
      latitude: source.latitude,
      longitude: source.longitude,
      ticketMode: source.ticketMode,
      ticketUrl: source.ticketUrl,
      priceCents: source.priceCents,
      capacity: source.capacity,
      maxPerOrder: source.maxPerOrder,
      requestedPromotionPlan: "STANDARD",
      intent: "DRAFT",
    };
    return create(scope, input, source.hostName, requestId);
  }

  async function update(
    scope: EventScope,
    id: string,
    input: EventInput,
    version: number,
    hostName?: string,
    importReviewConfirmed?: boolean,
  ) {
    const now = clock();
    const event = await find(scope, id);
    checkVersion(event, version);
    if (scope.kind === "ADMIN" && event.organizationId !== null)
      throw new EventError(403, "Use moderation for organizer-owned events");
    const phase = displayStatus(event, now);
    if (phase !== "DRAFT" && phase !== "PUBLISHED")
      throw new EventError(409, "This event cannot be edited");
    if (event.status === "PUBLISHED" && input.intent === "DRAFT")
      throw new EventError(
        409,
        "A published event cannot be saved as a draft. Edit and publish or cancel it.",
      );
    const content = normalize(
      { ...input, schedule: input.schedule ?? event.schedule },
      now,
    );
    if (!(await repository.categoryExists(content.category)))
      throw new EventError(400, "Select an existing event category");
    const publish = input.intent === "PUBLISH";
    const needsImportReview =
      publish && !!event.importSource && !event.importReviewedAt;
    if (
      needsImportReview &&
      (scope.kind !== "ADMIN" || importReviewConfirmed !== true)
    )
      throw new EventError(
        409,
        "Verify the imported listing against its source in Edit event before publishing",
      );
    if (
      needsImportReview &&
      (!hostName ||
        hostName === "Organizer not confirmed" ||
        input.ageInfo === "Not confirmed")
    )
      throw new EventError(
        400,
        "Confirm organizer and age guidance before publishing an imported event",
      );
    const cover = await prepareCover(scope, input, publish, event);
    const result = await repository.update(scope, event, {
      content: { ...content, ...cover.fields },
      hostName,
      platformOnly: scope.kind === "ADMIN",
      importReviewedAt: needsImportReview ? now : undefined,
      promotion: developmentChange(scope, content, publish, now, event),
      promotionAdjustment: promotionAdjustment(
        event,
        publish ? "PUBLISHED" : "DRAFT",
        now,
        content,
      ),
      decision: decide(
        scope,
        publish ? "PUBLISHED" : "DRAFT",
        event.publishedAt ?? (publish ? now : null),
        needsImportReview
          ? "External listing reviewed and published by platform administrator"
          : null,
      ),
    });
    if ("error" in result) {
      await cover.rollback();
      reject(result.error);
    }
    await cover.committed();
    return { event: await managedDetail(scope, result.event, now) };
  }

  async function searchLocations(input: { address: string; city: string }) {
    if (!options.searchLocations)
      throw new EventError(503, "Address search is not configured.");
    try {
      return { locations: await options.searchLocations(input) };
    } catch {
      throw new EventError(
        503,
        "Address search is temporarily unavailable. Enter the address manually or try again.",
      );
    }
  }

  async function importMatch(row: ImportCandidate, now: Date) {
    return repository.findImportMatch(
      importMetadata(row, now).importKey,
      row.title,
      row.city,
      new Date(row.startsAt),
    );
  }
  async function previewImports(rows: ImportCandidate[], now: Date) {
    return Promise.all(
      rows.map(async (candidate) => ({
        candidate,
        missing: missingImportFacts(candidate),
        expired: isImportExpired(candidate, now),
        match: await importMatch(candidate, now),
      })),
    );
  }

  return {
    async discoverAdminImports(subject: string, input: DiscoverySearch) {
      await adminScope(subject);
      if (!options.discoverImports)
        throw new EventError(
          503,
          "Ticketmaster discovery is not configured. Add TICKETMASTER_API_KEY to the server.",
        );
      const now = clock();
      let result: Awaited<ReturnType<ImportSearch>>;
      try {
        result = await options.discoverImports(input, now);
      } catch {
        throw new EventError(
          503,
          "Ticketmaster discovery is temporarily unavailable. Check the server key or try again.",
        );
      }
      return {
        rows: await previewImports(result.candidates, now),
        skipped: result.skipped,
        nextPage: result.nextPage,
      };
    },
    async previewAdminImports(subject: string, rows: ImportCandidate[]) {
      await adminScope(subject);
      return {
        rows: await previewImports(rows, clock()),
        skipped: 0,
        nextPage: null,
      };
    },
    async createAdminImportDrafts(subject: string, rows: ImportCandidate[]) {
      const scope = await adminScope(subject);
      const results = [];
      for (const [index, row] of rows.entries()) {
        const now = clock();
        const previous = await importMatch(row, now);
        if (previous) {
          results.push({ index, eventId: previous.id, status: previous.kind });
          continue;
        }
        if (isImportExpired(row, now)) {
          results.push({
            index,
            status: "FAILED" as const,
            error:
              "Past events or started events with unknown end times cannot be imported.",
          });
          continue;
        }
        try {
          const result = await create(
            scope,
            importDraftContent(row),
            row.hostName ?? "Organizer not confirmed",
            undefined,
            importMetadata(row, now),
          );
          results.push({
            index,
            eventId: result.event.id,
            status: "CREATED" as const,
          });
        } catch (error) {
          if (!(error instanceof EventError)) throw error;
          // A unique-key/serializable conflict may be a concurrent retry.
          const match = await importMatch(row, now);
          if (match)
            results.push({ index, eventId: match.id, status: match.kind });
          else
            results.push({
              index,
              status: "FAILED" as const,
              error: error.message,
            });
        }
      }
      return { results };
    },
    async listCategories() {
      return { categories: await repository.listCategories() };
    },
    async createCategory(subject: string, label: string) {
      await adminScope(subject);
      const id = label
        .normalize("NFKD")
        .replace(/\p{Mark}/gu, "")
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      if (!id || id === "ALL" || id.length > 64)
        throw new EventError(
          400,
          "Choose a category name containing letters or numbers, other than All",
        );
      const category = await repository.createCategory(id, label);
      if (!category)
        throw new EventError(409, "A category with that name already exists");
      return { category };
    },
    async adminUploadImage(subject: string, bytes: Buffer) {
      const scope = await adminScope(subject);
      return requireImages().upload(scope, bytes);
    },
    async organizationUploadImage(
      subject: string,
      organizationId: string,
      bytes: Buffer,
    ) {
      const scope = await scopeFor(subject, organizationId, true);
      return requireImages().upload(scope, bytes);
    },
    async adminImagePreview(subject: string, imageId: string) {
      const scope = await adminScope(subject);
      return requireImages().readPreview(scope, imageId);
    },
    async organizationImagePreview(
      subject: string,
      organizationId: string,
      imageId: string,
    ) {
      const scope = await scopeFor(subject, organizationId, true);
      return requireImages().readPreview(scope, imageId);
    },
    async adminLocationSearch(
      subject: string,
      input: { address: string; city: string },
    ) {
      await adminScope(subject);
      return searchLocations(input);
    },
    async organizationLocationSearch(
      subject: string,
      organizationId: string,
      input: { address: string; city: string },
    ) {
      await scopeFor(subject, organizationId, true);
      return searchLocations(input);
    },
    async trackEngagement(id: string, input: EngagementInput) {
      const result = await repository.trackEngagement(id, input, clock());
      if ("error" in result) reject(result.error);
      if (!result.accepted)
        throw new EventError(404, "Event not found or not eligible");
      return { accepted: true };
    },
    async recordActivity(subject: string) {
      const user = await auth.ensureIdentity(subject);
      const day = dayKey(clock());
      await repository.recordActive(user.id, new Date(day + "T00:00:00Z"));
      return { accepted: true, day };
    },
    async adminAnalytics(subject: string, days: number) {
      await adminScope(subject);
      return {
        records: await repository.dailyAnalytics(dayKey(clock()), days),
      };
    },
    async publicList(input: PublicEventList) {
      const now = clock();
      const result = await repository.publicList(input, now);
      return {
        ...result,
        events: result.events.map((event) =>
          publicView(event, now, developmentPromotions),
        ),
      };
    },
    async publicDetail(id: string) {
      const now = clock();
      const event = await repository.publicFind(id, now);
      if (!event) throw new EventError(404, "Event not found");
      return { event: publicView(event, now, developmentPromotions) };
    },
    async savedList(subject: string) {
      const user = await auth.ensureIdentity(subject);
      const now = clock();
      const events = await repository.savedList(user.id, now);
      return {
        events: events.map((event) =>
          publicView(event, now, developmentPromotions),
        ),
      };
    },
    async save(subject: string, id: string) {
      const user = await auth.ensureIdentity(subject);
      const now = clock();
      const result = await repository.save(user.id, id, now);
      if ("error" in result) reject(result.error);
      if (!result.event) throw new EventError(404, "Event not found");
      return { event: publicView(result.event, now, developmentPromotions) };
    },
    async unsave(subject: string, id: string) {
      const user = await auth.ensureIdentity(subject);
      await repository.unsave(user.id, id);
      // Idempotent, even for missing or no-longer-public events.
      return { eventId: id.toLowerCase(), saved: false as const };
    },
    async organizationList(
      subject: string,
      organizationId: string,
      input: ManagementEventList,
    ) {
      const scope = await scopeFor(subject, organizationId, false);
      const now = clock();
      if (scope.kind === "STAFF") {
        const result = await repository.staffList(scope, input, now);
        return {
          ...result,
          events: result.events.map((event) =>
            publicView(event, now, developmentPromotions),
          ),
        };
      }
      const result = await repository.list(scope, input, now);
      return {
        ...result,
        events: await managementList(scope, result.events, now),
      };
    },
    async organizationDetail(
      subject: string,
      organizationId: string,
      id: string,
    ) {
      const scope = await scopeFor(subject, organizationId, false);
      const now = clock();
      if (scope.kind === "STAFF") {
        const event = await repository.staffFind(scope, id, now);
        if (!event) throw new EventError(404, "Event not found");
        return { event: publicView(event, now, developmentPromotions) };
      }
      return { event: await managedDetail(scope, await find(scope, id), now) };
    },
    async createOrganizationEvent(
      subject: string,
      organizationId: string,
      { requestId, ...input }: EventInput & { requestId?: string },
    ) {
      return create(
        await scopeFor(subject, organizationId, true),
        input,
        null,
        requestId,
      );
    },
    async duplicateOrganizationEvent(
      subject: string,
      organizationId: string,
      id: string,
      version: number,
      requestId: string,
    ) {
      return duplicate(
        await scopeFor(subject, organizationId, true),
        id,
        version,
        requestId,
      );
    },
    async updateOrganizationEvent(
      subject: string,
      organizationId: string,
      id: string,
      { version, ...input }: EventInput & { version: number },
    ) {
      return update(
        await scopeFor(subject, organizationId, true),
        id,
        input,
        version,
      );
    },
    async cancelOrganizationEvent(
      subject: string,
      organizationId: string,
      id: string,
      version: number,
    ) {
      const scope = await scopeFor(subject, organizationId, true);
      const now = clock();
      const event = await find(scope, id);
      checkVersion(event, version);
      if (
        !["DRAFT", "PUBLISHED", "PENDING_REVIEW"].includes(
          displayStatus(event, now),
        )
      )
        throw new EventError(409, "This event cannot be canceled");
      const cover = hideCover(event);
      const result = await repository.update(scope, event, {
        image: cover?.fields,
        decision: decide(scope, "CANCELLED", event.publishedAt),
        promotionAdjustment: promotionAdjustment(event, "CANCELLED", now),
      });
      if ("error" in result) reject(result.error);
      await cover?.committed();
      return { event: await managedDetail(scope, result.event, now) };
    },
    async adminList(subject: string, input: ManagementEventList) {
      const scope = await adminScope(subject);
      const now = clock();
      const result = await repository.list(scope, input, now);
      return {
        ...result,
        events: await managementList(scope, result.events, now),
      };
    },
    async adminDetail(subject: string, id: string) {
      const scope = await adminScope(subject);
      const now = clock();
      return { event: await managedDetail(scope, await find(scope, id), now) };
    },
    async createAdminEvent(
      subject: string,
      {
        hostName,
        requestId,
        ...input
      }: AdminEventInput & { requestId?: string },
    ) {
      return create(await adminScope(subject), input, hostName, requestId);
    },
    async duplicateAdminEvent(
      subject: string,
      id: string,
      version: number,
      requestId: string,
    ) {
      return duplicate(await adminScope(subject), id, version, requestId);
    },
    async updateAdminEvent(
      subject: string,
      id: string,
      {
        hostName,
        version,
        importReviewConfirmed,
        ...input
      }: AdminEventInput & { version: number; importReviewConfirmed?: boolean },
    ) {
      return update(
        await adminScope(subject),
        id,
        input,
        version,
        hostName,
        importReviewConfirmed,
      );
    },
    async changePromotion(subject: string, id: string, input: PromotionInput) {
      const scope = await adminScope(subject);
      const now = clock();
      const event = await find(scope, id);
      checkVersion(event, input.version);
      const grant = event.promotions[0];
      let change: PromotionChange;
      if (input.action === "GRANT" || input.action === "MODIFY") {
        if (
          !isPromotionEligible(
            event,
            now,
            event.organizationId === null ||
              event.organization?.application.status === "ACTIVE",
          ) ||
          !event.endsAt
        )
          throw new EventError(
            409,
            "Only an active published event can be promoted",
          );
        const plan = input.plan ?? event.requestedPromotionPlan;
        if (!isComplimentaryPlan(plan))
          throw new EventError(
            409,
            "Select a non-standard promotion plan first",
          );
        const open = isOpenPromotion(grant, now);
        if (input.action === "GRANT" && open)
          throw new EventError(
            409,
            "This event already has a promotion; use Modify",
          );
        if (input.action === "MODIFY" && !open)
          throw new EventError(409, "No current promotion to modify");
        change = {
          action: "GRANT",
          plan,
          startsAt: now,
          endsAt: promotionEnd(plan, now, event.endsAt, input.durationHours),
          replacePromotionId: open ? grant.id : undefined,
          reason: input.reason,
        };
      } else {
        if (!isOpenPromotion(grant, now))
          throw new EventError(409, "No current promotion to revoke");
        change = {
          action: "REVOKE",
          promotionId: grant.id,
          revokedAt: now,
          reason: input.reason,
        };
      }
      const result = await repository.changePromotion(
        scope,
        event,
        change,
        now,
      );
      if ("error" in result) reject(result.error);
      return { event: await managedDetail(scope, result.event, now) };
    },
    async moderate(subject: string, id: string, input: ModerationInput) {
      const scope = await adminScope(subject);
      const now = clock();
      const event = await find(scope, id);
      checkVersion(event, input.version);
      const phase = displayStatus(event, now);
      let next: EventStatus;
      switch (input.action) {
        case "PUBLISH":
          if (event.importSource && !event.importReviewedAt)
            throw new EventError(
              409,
              "Review the imported listing in Edit event before publishing",
            );
          if (
            !["DRAFT", "PENDING_REVIEW", "REJECTED", "UNPUBLISHED"].includes(
              phase,
            )
          )
            throw new EventError(409, "This event cannot be published");
          requirePublishable(event, now);
          next = "PUBLISHED";
          break;
        case "REJECT":
          if (
            !["DRAFT", "PENDING_REVIEW", "PUBLISHED", "PASSED"].includes(phase)
          )
            throw new EventError(409, "This event cannot be rejected");
          next = "REJECTED";
          break;
        case "UNPUBLISH":
          if (phase !== "PUBLISHED" && phase !== "PASSED")
            throw new EventError(409, "This event cannot be unpublished");
          next = "UNPUBLISHED";
          break;
        case "CANCEL":
          if (
            !["DRAFT", "PENDING_REVIEW", "PUBLISHED", "UNPUBLISHED"].includes(
              phase,
            )
          )
            throw new EventError(409, "This event cannot be canceled");
          next = "CANCELLED";
          break;
      }
      const cover =
        next === "PUBLISHED" && event.imageId
          ? await prepareCover(
              scope,
              { imageId: event.imageId, imageUrl: null },
              true,
              event,
            )
          : next !== "PUBLISHED"
            ? hideCover(event)
            : undefined;
      const result = await repository.update(scope, event, {
        image: cover?.fields,
        promotionAdjustment: promotionAdjustment(event, next, now),
        decision: decide(
          scope,
          next,
          event.publishedAt ?? (next === "PUBLISHED" ? now : null),
          input.reason,
        ),
      });
      if ("error" in result) {
        await cover?.rollback();
        reject(result.error);
      }
      await cover?.committed();
      return { event: await managedDetail(scope, result.event, now) };
    },
  };
}

export type EventService = ReturnType<typeof createEventService>;
