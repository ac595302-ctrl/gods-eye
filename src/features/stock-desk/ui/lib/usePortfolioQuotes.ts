import { useEffect, useRef, useState } from 'react';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { ownerWindowAtRest, startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import type { Quote } from './api';
import { acquireQuoteMapRequest } from './quoteRequestOwnership';
import { nextPortfolioBatch, PORTFOLIO_BATCH, QUOTE_INTERVAL } from './portfolioCycle';
import { hasRealtimeQuote } from './quoteStatus';

/** Private scope is held only in this view. The transport still shares a live
 * public price request with other readers. Do not poll a hidden account or
 * replace its marks while the next chunk is being read. */
export function usePortfolioQuotes(visible: string[], pending: string[], filter: string) {
  const shown = useScreenShown(), ownerWindow = useOwnerWindow();
  const [frame, setFrame] = useState(() => ({ now:Date.now(), quotes:{} as Record<string,Quote>, loading:true }));
  const priority = useRef('');
  useEffect(() => { priority.current = filter.toUpperCase().trim(); }, [filter]);
  const attempts = useRef(new Map<string,number>());
  const last = useRef(0);
  const activeKey = visible.join('|'), pendingKey = pending.join('|');
  useEffect(() => {
    if (!shown) return;
    const checked = attempts.current;
    const scope = new Set([...visible,...pending].filter(hasRealtimeQuote));
    const interval = scope.size > PORTFOLIO_BATCH ? 15_000 : QUOTE_INTERVAL;
    const changed = [...scope].some(symbol => !checked.has(symbol));
    for (const symbol of checked.keys()) if (!scope.has(symbol)) checked.delete(symbol);
    let controller: AbortController | undefined, alive = true;
    function update(loading:boolean, group:string[]=[], data:Record<string,Quote>={}) {
      if (!alive) return;
      const now = Date.now();
      setFrame(previous => {
        const quotes = Object.fromEntries(Object.entries(previous.quotes).filter(([symbol]) => scope.has(symbol)));
        for (const symbol of group) {
          if (data[symbol]) quotes[symbol] = data[symbol];
          else if (quotes[symbol]) quotes[symbol] = {...quotes[symbol], stale:true};
        }
        return { now, quotes, loading };
      });
    }
    async function load() {
      if (controller || ownerWindowAtRest(ownerWindow)) return;
      const now = Date.now();
      // Typing never launches a request. Prioritize matches with no
      // observation at the next scheduled read, retaining rotation fairness.
      const preferred = priority.current ? visible.filter(symbol => symbol.includes(priority.current)) : [];
      const group = nextPortfolioBatch([...preferred,...visible],pending,checked,now);
      if (!group.length) { update(false); return; }
      const read = new AbortController();
      controller = read;
      update(true);
      let data:Record<string,Quote> = {};
      try {
        data = await acquireQuoteMapRequest([...group].sort().join('|'),group,read.signal,'private-portfolio');
      } catch { /* Never value a missing symbol from a previous success. */ }
      finally {
        controller = undefined;
        if (!read.signal.aborted && alive) {
          last.current = now;
          for (const symbol of group) checked.set(symbol, now);
          update(false, group, data);
        }
      }
    }
    // Fills change the pending population. Do not let those updates recursively
    // start new passes over unattempted symbols.
    if (scope.size && (Date.now() - last.current >= interval || (changed && scope.size <= PORTFOLIO_BATCH))) void load();
    else update(false);
    const scheduler = scope.size ? startVisibilityOwnedInterval(load,interval,{ownerWindow}) : undefined;
    return () => { alive = false; controller?.abort(); scheduler?.stop(); };
  }, [activeKey, pendingKey, ownerWindow, shown]);
  return { ...frame, attempted: attempts.current };
}
