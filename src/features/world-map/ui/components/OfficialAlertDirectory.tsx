import { useState } from 'react';
import { ChevronDown, ExternalLink } from 'lucide-react';
import { searchOfficialAlertDirectory } from '../../runtime/officialAlertDirectory';

/** Direct authority links only. Searching here does not contact the agencies. */
export default function OfficialAlertDirectory() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const results = searchOfficialAlertDirectory(query);
  return <section className="my-2 min-w-0 text-xs leading-4">
    <button type="button" className="layer-insight-toggle w-full justify-between" onClick={() => setOpen(!open)} aria-expanded={open}>
      Official alert sites <ChevronDown size={12} data-open={open || undefined}/>
    </button>
    {open && <div className="mt-2 grid min-w-0 gap-2">
      <p className="text-(--ge-ink-3)">For urgent guidance, check your local authority. These links open outside the map.</p>
      <input type="search" className="w-full min-w-0 rounded-lg border border-(--ge-hair) bg-transparent px-2 py-1.5 text-xs"
        aria-label="Search countries or authorities" value={query} onChange={event => setQuery(event.target.value)} placeholder="Country or authority"/>
      <ul className="grid gap-1">{results.map(row => <li key={row.url}>
        <a className="block rounded-lg p-1.5 hover:bg-white/5 focus-visible:outline" href={row.url} target="_blank" rel="noopener noreferrer">
          <span className="flex items-center justify-between gap-1 font-semibold text-(--ge-ink)">{row.country}<ExternalLink size={12}/></span>
          <span className="block text-(--ge-ink-3)">{row.authority} · {row.scope}</span>
        </a>
      </li>)}</ul>
      {!results.length && <p>No local match. Check the WMO directory for other authorities.</p>}
      <a className="layer-insight-source" href="https://severeweather.wmo.int/sources.html" target="_blank" rel="noopener noreferrer">WMO alert directory ↗</a>
    </div>}
  </section>;
}
