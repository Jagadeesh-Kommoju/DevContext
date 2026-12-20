export interface ReminderSettings {
  reminderMinutes?: number | null;
}

/**
 * Demonstrates syntax-only limitations: aliases and shadowed variables are NOT resolved semantically.
 */
export function aliasedExample(input: ReminderSettings): number {
  const cfg = input;
  const alias = cfg.reminderMinutes;
  return alias || 15;
}

export function shadowedExample(): number {
  const settings = { reminderMinutes: 0 };
  return settings.reminderMinutes || 15;
}
