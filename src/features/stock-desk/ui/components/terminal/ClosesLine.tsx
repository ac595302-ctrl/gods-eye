import { memo } from 'react';
import type { DailyClose } from '../../lib/dailyCloses';

/** The last sixty daily closes as one line. Fewer than two closes draw nothing: a line is never made up. */
export const ClosesLine = memo(function ClosesLine({ closes, count = 60, className = 'desk-line' }: { closes?: readonly DailyClose[]; count?: number; className?: string }) {
  const rows = (closes || []).slice(-count), values = rows.map((row) => row.close);
  if (values.length < 2) return <span className={className} aria-hidden="true" />;
  const low = Math.min(...values), high = Math.max(...values), spread = high - low || 1;
  const points = values.map((value, index) => `${((index / (values.length - 1)) * 100).toFixed(2)},${(34 - ((value - low) / spread) * 30).toFixed(2)}`).join(' L');
  return <svg className={className} viewBox="0 0 100 38" preserveAspectRatio="none" aria-hidden="true"><path className="desk-line-fill" d={`M${points} L100,38 L0,38 Z`} /><path className="desk-line-ink" d={`M${points}`} /></svg>;
});
