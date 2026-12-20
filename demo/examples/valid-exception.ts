/**
 * Legitimate exception module: here 0 explicitly means "inherit the default retry budget"
 * rather than "run immediately at minute zero".
 */
export interface LegacyBackoffSettings {
  reminderMinutes?: number | null;
}

export function resolveLegacyDefault(settings: LegacyBackoffSettings): number {
  // Intentional falsy fallback: 0 selects default 15 in legacy mode.
  const delay = settings.reminderMinutes || 15;
  return delay;
}
