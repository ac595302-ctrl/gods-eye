import { useState } from 'react';
import type { AlertControls, AlertScope } from '../../runtime/civilianAlertDisplay';
import './alertFilters.css';

export default function AlertFilters({ controls }: { controls: AlertControls }) {
  const { scope, countries, feeds, total, matches, pages, change } = controls;
  const [query, setQuery] = useState(scope.query);
  const choose = (patch: Partial<AlertScope>) => change({ ...scope, query, page: 0, ...patch });
  const filter = (key: 'country' | 'feed', label: string, options: typeof countries) => {
    const selected = scope[key];
    const choice = options.find(option => option.key === selected);
    return <label>{label}
      <span className="alert-choice">
        <span aria-hidden="true">{choice?.name || (selected ? selected + ' · unavailable' : 'All')}</span>
        <select aria-label={label} value={selected} onChange={event => choose({ [key]: event.target.value })}>
          <option value="">All</option>
          {selected && !choice && <option value={selected}>{selected} · unavailable</option>}
          {options.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}
        </select>
      </span>
    </label>;
  };
  return <section className="alert-filters" aria-label="Filter map and bulletins">
    <div className="alert-scope"><strong>Map and bulletins</strong>
      {(query || scope.country || scope.feed) && <button type="button" onClick={() => {
        setQuery(''); choose({ query: '', country: '', feed: '' });
      }}>Clear filters</button>}
    </div>
    <div className="alert-choices">{filter('country', 'Country', countries)}{filter('feed', 'Source', feeds)}</div>
    <input type="search" aria-label="Search reported areas" placeholder="Area, agency or warning" maxLength={120} value={query}
      onChange={event => { setQuery(event.target.value); choose({query: event.target.value}); }}/>
    <p role="status">{matches ? `${matches.toLocaleString()} of ${total.toLocaleString()} loaded notices` :
      total ? 'No matching notices in this read.' : 'No current notices available from this read.'}</p>
    {pages > 1 && <nav className="layer-insight-pages" aria-label="Alert bulletin pages">
      <button type="button" disabled={!scope.page} onClick={() => choose({page: scope.page - 1})}>Previous</button>
      <span>{scope.page + 1} / {pages}</span>
      <button type="button" disabled={scope.page + 1 >= pages} onClick={() => choose({page: scope.page + 1})}>Next</button>
    </nav>}
    <p>Partial coverage. This page gets priority on the map. Up to 64 notices, 120 paths and 12,000 vertices are drawn. Country lines show geography only.</p>
  </section>;
}
