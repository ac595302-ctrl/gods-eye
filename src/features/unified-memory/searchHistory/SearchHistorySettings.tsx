import { useState } from 'react';
import { History } from 'lucide-react';
import { SEARCH_HISTORY_FEATURES, SEARCH_HISTORY_LIMIT, clearSearchHistory, searchHistoryAgo, setSearchHistoryEnabled, useSearchHistory } from './searchHistory';
import './searchHistory.css';

/** Settings › Memory › Search history: one switch for all, one per feature, and Clear for each and for all. */
export function SearchHistorySettings() {
  const history = useSearchHistory();
  // Clear asks once more in place: it removes the searches here and their Memory records.
  const [confirming, setConfirming] = useState('');
  const total = SEARCH_HISTORY_FEATURES.reduce((sum, feature) => sum + (history.features[feature.id]?.entries.length || 0), 0);
  const clear = (featureId?: string) => {
    const key = featureId || 'all';
    if (confirming !== key) { setConfirming(key); return; }
    clearSearchHistory(featureId); setConfirming('');
  };
  return (
    <section className="search-history-settings" aria-labelledby="search-history-settings-title">
      <header>
        <History size={15} aria-hidden="true" />
        <div>
          <h3 id="search-history-settings-title">Search history</h3>
          <p>Each search you make goes to Unified Memory, by feature, with how often you searched it and the record you opened from it. Search fields show your recent searches. Only models on this device can read them. Each feature keeps its last {SEARCH_HISTORY_LIMIT} searches.</p>
        </div>
        <button type="button" role="switch" aria-checked={history.enabled} aria-label="Keep search history" className="memory-switch" onClick={() => setSearchHistoryEnabled(!history.enabled)}><span aria-hidden="true" /></button>
      </header>
      <table>
        <thead><tr><th scope="col">Feature</th><th scope="col">Searches</th><th scope="col">Keep</th><th scope="col"><span className="sr-only">Clear</span></th></tr></thead>
        <tbody>
          {SEARCH_HISTORY_FEATURES.map((feature) => {
            const own = history.features[feature.id], entries = own?.entries || [], on = own?.enabled !== false;
            const frequent = [...entries].sort((left, right) => right.count - left.count || right.lastAt - left.lastAt).slice(0, 3);
            return (
              <tr key={feature.id} data-off={!history.enabled || !on || undefined}>
                <th scope="row"><strong>{feature.label}</strong>
                  {frequent.length > 0 && <small>Most searched: {frequent.map((entry) => `${entry.query} (${entry.count})`).join(', ')}. Last search {searchHistoryAgo(entries[0].lastAt)}.</small>}
                </th>
                <td>{entries.length.toLocaleString()}</td>
                <td><button type="button" role="switch" aria-checked={on} aria-label={`Keep ${feature.label} search history`} disabled={!history.enabled} className="memory-switch" onClick={() => setSearchHistoryEnabled(!on, feature.id)}><span aria-hidden="true" /></button></td>
                <td>{entries.length > 0 && <span className="search-history-clear">
                  <button type="button" onClick={() => clear(feature.id)}>{confirming === feature.id ? `Clear ${entries.length === 1 ? 'the search' : `${entries.length} searches`}` : 'Clear'}</button>
                  {confirming === feature.id && <button type="button" onClick={() => setConfirming('')}>Keep</button>}
                </span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <footer>
        <p>{!history.enabled ? 'Search history is off. Searches are not saved; kept searches stay until you clear them.' : total ? `${total.toLocaleString()} searches kept.` : 'No searches kept yet.'}</p>
        {total > 0 && <span className="search-history-clear">
          <button type="button" onClick={() => clear()}>{confirming === 'all' ? `Clear all ${total.toLocaleString()} searches` : 'Clear all search history'}</button>
          {confirming === 'all' && <button type="button" onClick={() => setConfirming('')}>Keep</button>}
        </span>}
      </footer>
    </section>
  );
}
