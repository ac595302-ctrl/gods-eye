import DateField from '../../../components/ui/DateField';
import { validAsOfDay, zoneDay } from '../../../shared/researchAsOf';

/** "As of" beside Published (owner, 7 Dec 2026): show the Feed as it stood at the end of a past day, from the reporting the
 * app has saved. Empty means today's live Feed. The same day stops Ask Feed's own searches. Not kept between sessions. */
export function FeedAsOfControl({ value, onChange }: { value?: string; onChange(day: string | undefined): void }) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', today = zoneDay(Date.now(), zone);
  return (
    <label className="feed-day-window feed-as-of" title="Show saved reporting published by the end of this day. Leave it empty for today’s Feed.">
      <span className="feed-day-window-name">As of</span>
      <DateField aria-label="Feed as of" value={value || ''} max={today} placeholder="Today"
        onValueChange={next => onChange(next ? validAsOfDay(next, Date.now(), zone) : undefined)} />
    </label>
  );
}
