import { noJson } from '../../../../shared/noJson';
import { useEffect, useState } from 'react';
import type { StatedDividend } from '../../shared/portfolioWhatIf';

export interface DividendAnswer { dividends: Record<string, StatedDividend | null>; source: string; readAt: string }
/** The dividends that the source states for these symbols. One read for each set of symbols; no model. */
export function useStatedDividends(symbols: string[]) {
  const key = [...new Set(symbols)].sort().slice(0, 100).join(','), [state, setState] = useState<{ key: string; answer?: DividendAnswer; error?: string }>({ key: '' });
  useEffect(() => {
    if (!key) return;
    const owner = new AbortController();
    void fetch('/api/stock-desk/dividends?symbols=' + encodeURIComponent(key), { signal: owner.signal, credentials: 'same-origin' }).then(async (response) => {
      const body = await response.json().catch(noJson); if (!response.ok) throw Error((body as { error?: string }).error || 'The dividend source did not answer.');
      setState({ key, answer: body as DividendAnswer });
    }).catch((reason) => { if (!owner.signal.aborted) setState({ key, error: reason instanceof Error ? reason.message : 'The dividend source did not answer.' }); });
    return () => owner.abort();
  }, [key]);
  return key && state.key === key ? state : { key, answer: undefined, error: undefined };
}
