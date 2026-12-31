import { noJson } from '../../../shared/noJson';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link2, Plus } from 'lucide-react';
import type { KeptInvestigationItem } from '../../../shared/investigationRecord';
import type { ThesisExposure } from '../../../shared/investigationThesis';
import { exposureFromSuggestion, exposureSuggestions, issuerReadTargets, linkedReadTargets, type IssuerRead, type LinkedRecordRead } from '../shared/exposureSuggestions';

type Reading = { state: 'idle' | 'reading' | 'done'; reads: LinkedRecordRead[]; issuers: IssuerRead[]; failed: number };

/** Exposure suggestions in the thesis composer. Nothing is read until the operator asks; then the collected records known
 * by the view's date are read from Memory (at most six), with the reported business links of collected instruments'
 * issuers (at most three symbols; Memory only, no provider call), two reads at a time. Each suggestion names the collected
 * item or the link it rests on. An added suggestion starts as "Unclear" with its basis as the reason, for the operator
 * to edit. No model runs. */
export default function ThesisExposureSuggestions({ items, exposures, onAdd }: { items: readonly KeptInvestigationItem[]; exposures: readonly ThesisExposure[]; onAdd(exposure: ThesisExposure): void }) {
  const [reading, setReading] = useState<Reading>({ state: 'idle', reads: [], issuers: [], failed: 0 });
  const owner = useRef<AbortController | null>(null);
  useEffect(() => () => owner.current?.abort(), []);
  const suggestions = useMemo(() => reading.state === 'idle' ? [] : exposureSuggestions(items, reading.reads, exposures, reading.issuers), [items, reading, exposures]);
  const read = async () => {
    owner.current?.abort();
    const controller = new AbortController(); owner.current = controller;
    const reads: LinkedRecordRead[] = [], issuers: IssuerRead[] = [];
    let failed = 0;
    setReading({ state: 'reading', reads: [], issuers: [], failed: 0 });
    const queue: Array<{ record: { objectId: string; title: string } } | { symbol: string }> = [
      ...linkedReadTargets(items).map(record => ({ record })), ...issuerReadTargets(items).map(symbol => ({ symbol })),
    ];
    const get = async (url: string) => {
      const response = await fetch(url, { signal: controller.signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
      const value = await response.json().catch(noJson);
      if (!response.ok) throw Error('unreadable');
      return value;
    };
    const worker = async () => {
      for (let target = queue.shift(); target; target = queue.shift()) {
        try {
          if ('record' in target) {
            const value = await get('/api/world-memory/records/' + encodeURIComponent(target.record.objectId));
            if (!Array.isArray(value.relations) || !Array.isArray(value.neighbours)) throw Error('unreadable');
            reads.push({ item: target.record, relations: value.relations, neighbours: value.neighbours });
          } else {
            const value = await get('/api/market/issuer/relationships?symbol=' + encodeURIComponent(target.symbol));
            if (!Array.isArray(value.links)) throw Error('unreadable');
            issuers.push({ symbol: target.symbol, issuer: value.issuer || null, links: value.links });
          }
        } catch { if (controller.signal.aborted) return; failed++; }
      }
    };
    await Promise.all([worker(), worker()]);
    // Issuer reads finish in any order; suggestions follow the collected order.
    const order = issuerReadTargets(items);
    issuers.sort((left, right) => order.indexOf(left.symbol) - order.indexOf(right.symbol));
    if (!controller.signal.aborted) setReading({ state: 'done', reads, issuers, failed });
  };
  return <div className="thesis-suggest" aria-live="polite">
    {reading.state === 'idle'
      ? <button type="button" className="thesis-add" onClick={() => void read()}><Link2 size={13} aria-hidden="true"/>Suggest from collected records</button>
      : reading.state === 'reading' ? <p className="thesis-muted" role="status">Reading collected records…</p>
      : <>
        {suggestions.length > 0 && <ul aria-label="Suggested exposures">{suggestions.map(suggestion => <li key={suggestion.key}>
          <button type="button" onClick={() => onAdd(exposureFromSuggestion(suggestion))} aria-label={`Add ${suggestion.subject} as an exposure`}><Plus size={13} aria-hidden="true"/><strong>{suggestion.subject}</strong></button>
          <small>{suggestion.basis}</small>
        </li>)}</ul>}
        <p className="thesis-muted">{suggestions.length ? 'Each suggestion names what it rests on. An added one starts as Unclear: choose the effect and say why.' : 'No collected item, recorded link or reported business link names an organization, market instrument or place that is not listed yet.'}{reading.failed ? ` ${reading.failed} collected ${reading.failed === 1 ? 'item' : 'items'} could not be read.` : ''} Links are read from Memory as it is now.</p>
        <button type="button" className="thesis-add" onClick={() => void read()}>Read again</button>
      </>}
  </div>;
}
