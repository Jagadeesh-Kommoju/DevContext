export interface ReminderSettings {
  title?: string | null;
}

export function formatTitle(settings: ReminderSettings): string {
  const title = settings.title || "Reminder";
  return title;
}
