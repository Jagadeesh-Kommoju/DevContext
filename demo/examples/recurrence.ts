export interface ReminderSettings {
  reminderMinutes?: number | null;
}

export function snoozeReminder(settings: ReminderSettings): number {
  const wait = settings.reminderMinutes || 30;
  return wait;
}
