import type { AutomationRepository } from "./automation.repository.js";
import type {
  AutomationSettings,
  AutomationSummary,
} from "./automation.types.js";

export function createAutomationScheduler(options: {
  settings: AutomationSettings;
  repository: AutomationRepository;
  runSource: (sourceId: string) => Promise<AutomationSummary>;
  clock?: () => Date;
}) {
  const now = options.clock ?? (() => new Date());
  let stopped = false;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Promise<void> | undefined;
  async function tick() {
    if (stopped || running || !options.settings.enabled) return;
    running = true;
    try {
      for (const sourceId of options.settings.sourceIds) {
        if (stopped) break;
        const runId = await options.repository.claim(
          sourceId,
          now(),
          options.settings.intervalHours,
        );
        if (!runId) continue;
        let summary: AutomationSummary | null = null;
        try {
          summary = await options.runSource(sourceId);
        } catch {
          console.warn("Scheduled event discovery failed", { sourceId });
        }
        await options.repository.finish(sourceId, runId, now(), summary);
      }
    } catch {
      // A database outage or missing migration must never take down the API.
      console.warn("Event ingestion automation temporarily unavailable");
    } finally {
      running = false;
    }
  }
  function schedule() {
    if (stopped || active || !options.settings.enabled) return;
    active = tick().finally(() => {
      active = undefined;
      if (!stopped) {
        timer = setTimeout(schedule, 60000);
        timer.unref();
      }
    });
  }
  return {
    start: schedule,
    tick,
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
    pending: () => active,
  };
}
