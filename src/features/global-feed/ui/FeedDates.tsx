import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { dayWindowLabel, type DayWindow } from '../../../shared/newsDays';
import { asOfWords } from '../../../shared/researchAsOf';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';
import { FeedDayWindow } from './FeedDayWindow';
import { FeedAsOfControl } from './FeedAsOf';

/** One button for the dates of a list: how far back it goes, and a past day to look at it from. It says what applies now. */
export default function FeedDates({ days, onDays, disabledReason, asOf, onAsOf }: { days: DayWindow; onDays(days: DayWindow): void; disabledReason?: string; asOf?: string; onAsOf?(day: string | undefined): void }) {
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null);
  useCloseOnOutside(root, open, () => setOpen(false));
  const label = asOf ? `As of ${asOfWords(asOf)}` : disabledReason ? 'Any date' : dayWindowLabel(days);
  return <div className="feed-dates" ref={root}>
    <button type="button" className="feed-quiet-button" aria-haspopup="dialog" aria-expanded={open} title="Choose the dates of this list" onClick={() => setOpen(value => !value)}><span>{label}</span><ChevronDown size={14} aria-hidden="true" /></button>
    {open && <div className="feed-popover feed-dates-panel" role="dialog" aria-label="Dates of this list">
      <FeedDayWindow days={days} onChange={onDays} disabledReason={disabledReason} />
      {onAsOf && <FeedAsOfControl value={asOf} onChange={onAsOf} />}
    </div>}
  </div>;
}
