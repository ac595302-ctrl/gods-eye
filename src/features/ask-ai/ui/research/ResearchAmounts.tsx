import React from 'react';
import type { ResearchVisual } from '../../../../shared/researchVisual';

type Item = ResearchVisual['items'][number];
/** "2026/27 · ongoing" is the name 2026/27 with the note "ongoing". */
export function amountName(label: string) {
  const parts = label.match(/^(.+?)(?:\s+·\s+(.+)|\s+\(([^()]+)\))$/);
  return parts ? { name: parts[1], note: parts[2] || parts[3] } : { name: label, note: '' };
}
const PERIOD = /^(?:(?:Q[1-4]|H[12]|FY|[A-Z][a-z]{2,8}\.?)[\s-]?)?(?:19|20)\d{2}(?:\s?[/–-]\s?\d{2,4})?$/;
const UNFINISHED = /\b(?:ongoing|so far|to date|year to date|ytd|partial|incomplete|in progress|forecast|estimated?|projected|planned|provisional)\b/i;
/** Amounts of following periods read from left to right, as columns; every other set of amounts reads as bars. */
export const isCourse = (items: readonly Item[]) => items.length >= 3 && items.length <= 16
  && items.every(item => typeof item.value === 'number' && item.value >= 0 && PERIOD.test(amountName(item.label).name));
/** A short unit stands at each amount; a unit of several words stands once, above them. */
export const unitAtAmount = (unit?: string) => unit && unit.length <= 4 && !/\s/.test(unit) ? (/^[%°]/.test(unit) ? unit : ' ' + unit) : '';

/** The amounts of a comparison or a what-if (owner, 25 Dec 2026: a long unit pressed each name into a column of single
 * letters, and the reading was a card for each amount). One chart: names, marks and amounts share their lines. */
export default function ResearchAmounts({ items, unit, factor = 1, activeId, onPick }: {
  items: readonly Item[]; unit?: string; factor?: number; activeId?: string; onPick(id: string): void;
}) {
  const values = items.map(item => (item.value as number) * factor);
  const top = Math.max(0, ...values), low = Math.min(0, ...values), span = top - low || 1, zero = -low / span * 100;
  const suffix = unitAtAmount(unit), amount = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 }) + suffix;
  const course = isCourse(items);
  return <div className={course ? 'research-course' : 'research-amounts'} data-picked={activeId ? true : undefined} style={{ '--count': items.length } as React.CSSProperties}>
    {items.map((item, index) => {
      const value = values[index], { name, note } = amountName(item.label), share = Math.abs(value) / span * 100;
      return <button type="button" key={item.id} aria-pressed={activeId === item.id} data-open={UNFINISHED.test(note || item.label) || undefined} onClick={() => onPick(item.id)}>
        {course ? <>
          <span className="research-course-plot"><b>{amount(value)}</b><i style={{ '--share': value / (top || 1) } as React.CSSProperties}/></span>
          <strong>{name}{note && <small>{note}</small>}</strong>
          {item.detail && <p>{item.detail}</p>}
        </> : <>
          <strong>{name}{note && <small>{note}</small>}</strong>
          <span className="research-amount-track"><i data-negative={value < 0 || undefined} style={{ left: `${value < 0 ? zero - share : zero}%`, width: `${share}%` }}/></span>
          <b>{amount(value)}</b>
          {item.detail && <p>{item.detail}</p>}
        </>}
      </button>;
    })}
  </div>;
}
