export const sections = ['dashboard', 'content-studio', 'calendar', 'ai-team', 'analytics', 'brand-brain', 'settings'] as const;
export type Section = typeof sections[number];

export function formatDate(date: string) {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(date));
}
