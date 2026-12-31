/** The heading that a saved chat stands under: by calendar day in the person's own time, not by the hours since it. */
export function chatPeriod(updatedAt: string, now = new Date()): string {
  const date = new Date(updatedAt); if (!Number.isFinite(date.getTime())) return 'Without a date';
  const from = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime(), at = date.getTime();
  if (at >= from(0)) return 'Today';
  if (at >= from(1)) return 'Yesterday';
  if (at >= from(7)) return 'Last 7 days';
  return date.toLocaleDateString('en-US', date.getFullYear() === now.getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' });
}
