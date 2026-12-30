export type AutomationSettings = {
  enabled: boolean;
  sourceIds: string[];
  autoPublishSourceIds: string[];
  intervalHours: number;
  days: number;
  actorSubject?: string;
};

export type AutomationIssue = {
  title: string;
  sourceUrl: string;
  reason: string;
  eventId?: string;
};

export type AutomationSummary = {
  discovered: number;
  skipped: number;
  created: number;
  enriched: number;
  published: number;
  duplicates: number;
  suppressed: number;
  review: number;
  failed: number;
  issues: AutomationIssue[];
};
