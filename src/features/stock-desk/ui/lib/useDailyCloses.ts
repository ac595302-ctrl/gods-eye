import { useEffect, useMemo, useState } from 'react';
import { dailyCloses, keptDailyCloses, type DailyClose } from './dailyCloses';

/** Daily closes of the symbols on view, a few at a time, so the first lines are there before the last ones are read.
 * A symbol that the source cannot serve stays empty. The shared six-hour cache answers a second opening at once. */
export function useDailyCloses(symbols: string[]) {
  const key = [...new Set(symbols)].join('|'), list = useMemo(() => key ? key.split('|') : [], [key]);
  const [closes, setCloses] = useState<Record<string, DailyClose[]>>(() => keptDailyCloses(list)), [read, setRead] = useState(() => list.every((symbol) => closes[symbol]) ? key : '');
  useEffect(() => {
    const owner = new AbortController();
    void (async () => {
      for (let index = 0; index < list.length; index += 4) {
        const part = await dailyCloses(list.slice(index, index + 4), owner.signal);
        if (owner.signal.aborted) return;
        setCloses((current) => ({ ...current, ...part }));
      }
      setRead(key);
    })().catch(() => { if (!owner.signal.aborted) setRead(key); });
    return () => owner.abort();
  }, [key, list]);
  return { closes, loading: read !== key };
}
