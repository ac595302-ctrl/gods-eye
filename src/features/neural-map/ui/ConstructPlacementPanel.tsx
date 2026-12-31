import { useEffect, useRef, useState } from 'react';
import { Globe2, MapPin, Search, X } from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import { constructSourcePlaces, geocodeConstructPlace, placeConstruct, type ConstructPlace } from './constructPlacement';

/** Place a saved construct on World Map: at a source record's recorded place, or at a place the
 * operator searches for. The choice is retained as a World Map layer; nothing is invented. */
export default function ConstructPlacementPanel({ recordId, title, sourceRecordIds, onClose }: { recordId: string; title: string; sourceRecordIds: readonly string[]; onClose(): void }) {
  const [sources, setSources] = useState<{ state: 'loading' } | { state: 'ready'; places: ConstructPlace[] } | { state: 'failed'; reason: string }>({ state: 'loading' });
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ state: 'idle' } | { state: 'searching' } | { state: 'ready'; places: ConstructPlace[] } | { state: 'failed'; reason: string }>({ state: 'idle' });
  const [placing, setPlacing] = useState(false);
  const [problem, setProblem] = useState('');
  const openWindow = useAppStore((state) => state.openWindow);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const owner = new AbortController();
    constructSourcePlaces(sourceRecordIds, owner.signal)
      .then((places) => setSources({ state: 'ready', places }))
      .catch((error) => { if (!owner.signal.aborted) setSources({ state: 'failed', reason: error instanceof Error ? error.message : 'Source places could not be read.' }); });
    return () => owner.abort();
  }, [sourceRecordIds.join('\u001f')]);
  useEffect(() => {
    if (query.trim().length < 2) { setFound({ state: 'idle' }); return; }
    const owner = new AbortController();
    const timer = setTimeout(() => {
      setFound({ state: 'searching' });
      geocodeConstructPlace(query, owner.signal)
        .then((places) => { if (!owner.signal.aborted) setFound({ state: 'ready', places }); })
        .catch((error) => { if (!owner.signal.aborted) setFound({ state: 'failed', reason: error instanceof Error ? error.message : 'The place search failed.' }); });
    }, 260);
    return () => { clearTimeout(timer); owner.abort(); };
  }, [query]);
  const place = async (target: ConstructPlace) => {
    setPlacing(true); setProblem('');
    try {
      const layer = await placeConstruct({ recordId, title, place: target });
      openWindow('world-map', 'World Map', { memoryLayer: layer, focus: { lat: target.lat, lng: target.lng, title } }, { width: 1400, height: 850 });
      onClose();
    } catch (error) { setProblem(error instanceof Error ? error.message : 'The placement was not saved.'); }
    finally { setPlacing(false); }
  };
  const row = (target: ConstructPlace, key: string) => (
    <li key={key}><button type="button" disabled={placing} onClick={() => void place(target)}>
      <MapPin size={14} aria-hidden="true" />
      <span><strong>{target.label}</strong><small>{target.detail}{target.needsReview ? ' · needs review' : ''}</small></span>
    </button></li>
  );
  return (
    <section className="construct-placement" role="dialog" aria-label={`Place ${title} on World Map`}>
      <header><Globe2 size={15} aria-hidden="true" /><strong>Place on World Map</strong><button type="button" aria-label="Close placement" onClick={onClose}><X size={14} aria-hidden="true" /></button></header>
      <p>Choose where this construct belongs. A source record's recorded place is evidence; a searched place is your choice and is labelled as such.</p>
      <h4>From its sources</h4>
      {sources.state === 'loading' && <p className="construct-placement-quiet">Reading the places its records retain…</p>}
      {sources.state === 'failed' && <p className="construct-placement-quiet">{sources.reason}</p>}
      {sources.state === 'ready' && (sources.places.length ? <ul>{sources.places.slice(0, 8).map((target, index) => row(target, 'src-' + index))}</ul> : <p className="construct-placement-quiet">None of its source records has a recorded place.</p>)}
      <h4>Search for a place</h4>
      <label className="construct-placement-search"><Search size={14} aria-hidden="true" /><input ref={input} aria-label="Search for a place" placeholder="City, landmark or address…" value={query} maxLength={160} onChange={(event) => setQuery(event.target.value)} /></label>
      {found.state === 'searching' && <p className="construct-placement-quiet">Searching places…</p>}
      {found.state === 'failed' && <p className="construct-placement-quiet">{found.reason}</p>}
      {found.state === 'ready' && (found.places.length ? <ul>{found.places.map((target, index) => row(target, 'geo-' + index))}</ul> : <p className="construct-placement-quiet">No place matches “{query.trim()}”.</p>)}
      {problem && <p className="construct-placement-problem" role="alert">{problem}</p>}
    </section>
  );
}
