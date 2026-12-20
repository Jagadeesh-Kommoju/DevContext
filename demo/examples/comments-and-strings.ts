/**
 * Non-code examples: comments and strings containing the original expression must NOT match.
 * Example comment: const delay = settings.reminderMinutes || 15
 */
export const docExample = "const delay = settings.reminderMinutes || 15";
export const templateExample = `const wait = settings.reminderMinutes || 30`;

export function describeRule(): string {
  // settings.reminderMinutes || 15 is intentionally inside a comment only.
  return docExample;
}
