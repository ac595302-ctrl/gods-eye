import './alertFilters.css';
import { useEffect, useState } from 'react';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { searchOfficialAlertDirectory } from '../../runtime/officialAlertDirectory';
import { ALERT_DIRECTORY_PATH, type AlertDirectoryEntry } from '../../contracts/civilianAlerts';
import { fetchLayerJson } from '../layerAdapters';

/** Direct authority links only. Searching here does not contact the agencies. */
export default function OfficialAlertDirectory() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [directory, setDirectory] = useState<{entries:AlertDirectoryEntry[]; retrievedAt:number} | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (!open || directory) return;
    const owner = new AbortController();
    setFailed(false);
    fetchLayerJson(ALERT_DIRECTORY_PATH, owner.signal).then(data => {
      if (!owner.signal.aborted && Array.isArray(data?.entries) && Number.isFinite(data.retrievedAt)) setDirectory(data);
      else if (!owner.signal.aborted) setFailed(true);
    }).catch(() => { if (!owner.signal.aborted) setFailed(true); });
    return () => owner.abort();
  }, [open, directory]);
  const results = searchOfficialAlertDirectory(query, directory?.entries);
  const pages = Math.ceil(results.length / 5);
  return <section className="official-alert-sites">
    <button type="button" className="layer-insight-toggle w-full justify-between" onClick={() => setOpen(!open)} aria-expanded={open}>
      Official alert sites <ChevronDown size={12} data-open={open || undefined}/>
    </button>
    {open && <div className="mt-2 grid min-w-0 gap-2">
      <p className="text-(--ge-ink-3)">Check local authorities for urgent guidance. These links open external sites and do not add map layers.</p>
      <input type="search" className="w-full min-w-0 rounded-lg border border-(--ge-hair) bg-transparent px-2 py-1.5 text-xs"
        aria-label="Search countries or authorities" value={query} maxLength={100} onChange={event => {setQuery(event.target.value); setPage(0);}} placeholder="Country or authority"/>
      <p role="status">{directory ? `${results.length} links · WMO directory checked ${new Date(directory.retrievedAt).toLocaleDateString()}` :
        failed ? 'WMO directory unavailable. Showing built-in links.' : 'Loading the WMO directory…'}</p>
      <ul className="grid min-w-0 gap-1">{results.slice(page * 5, page * 5 + 5).map(row => <li key={row.url}>
        <a className="block rounded-lg p-1.5 hover:bg-white/5 focus-visible:outline" href={row.url} target="_blank" rel="noopener noreferrer">
          <span className="flex items-center justify-between gap-1 font-semibold text-(--ge-ink)">{row.country}<ExternalLink size={12}/></span>
          <span className="block text-(--ge-ink-3)">{row.authority} · {row.scope}</span>
        </a>
      </li>)}</ul>
      {!results.length && (directory || failed) && <p>No local match. Check the WMO directory for other authorities.</p>}
      {pages > 1 && <nav className="layer-insight-pages" aria-label="Directory pages">
        <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
        <span>{page + 1} / {pages}</span>
        <button type="button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </nav>}
      <a className="layer-insight-source" href="https://severeweather.wmo.int/sources.html" target="_blank" rel="noopener noreferrer">WMO alert directory ↗</a>
    </div>}
  </section>;
}
