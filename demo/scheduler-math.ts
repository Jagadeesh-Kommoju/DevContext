export interface ReminderSettings {
  reminderMinutes?: number | null;
  title?: string | null;
}

/** Buggy version: treats 0 as falsy and replaces it with 15. */
export function computeDelayBuggy(settings: ReminderSettings): number {
  const delay = settings.reminderMinutes || 15;
  return delay;
}

/** Fixed version: only null and undefined fall back to 15; 0 survives. */
export function computeDelayFixed(settings: ReminderSettings): number {
  const delay = settings.reminderMinutes ?? 15;
  return delay;
}

/**
 * Valid near miss: an empty string "" is intentionally treated as "missing title".
 * Replacing every `||` with `??` would change "" into "" instead of "Reminder".
 */
export function computeTitleWithOr(settings: ReminderSettings): string {
  return settings.title || "Reminder";
}

export function computeTitleWithNullish(settings: ReminderSettings): string {
  return settings.title ?? "Reminder";
}
