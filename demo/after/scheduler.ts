export interface ReminderSettings {
  reminderMinutes?: number | null;
  title?: string | null;
  maxRetries?: number | null;
}

export function scheduleReminder(settings: ReminderSettings): number {
  const delay = settings.reminderMinutes ?? 15;
  return delay;
}
