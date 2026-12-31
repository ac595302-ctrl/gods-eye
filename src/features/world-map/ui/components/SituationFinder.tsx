import { useEffect, useId, useRef, useState } from 'react';
import { Bookmark, Globe2, MapPin, Plus, Radar, Search, X } from 'lucide-react';
import { placeKey, situationPlaceSchema, type SituationPlace } from '../../contracts/situationPlace';

type Props = {
  disabled: boolean;
  onSelect(place: SituationPlace): void;
  onArea?(): void;
  onSettings?(): void;
  exclude?: SituationPlace[];
};

/** Only the explicit selection goes into the situation. Typing searches a local catalogue,
 * not an external geocoder. Batched reads are cancelled as soon as the query changes. */
export function SituationFinder({ disabled, onSelect, onArea, onSettings, exclude }: Props) {
  const [query, setQuery] = useState('');
  const [read, setRead] = useState<{ key: string; items: SituationPlace[]; error?: boolean }>();
  const [cursor, setCursor] = useState(0);
  const root = useId();
  const input = useRef<HTMLInputElement>(null);
  const key = query.trim();
  const ready = read?.key === key, items = ready ? read.items.filter(item => !exclude?.some(chosen => placeKey(chosen) === placeKey(item))) : [];
  useEffect(() => {
    if (key.length < 2) return;
    const abort = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/world-map/situation-places?q=' + encodeURIComponent(key), { signal: abort.signal });
        if (!response.ok) throw Error();
        const result = situationPlaceSchema.array().max(8).parse((await response.json()).places);
        if (!abort.signal.aborted) setRead({ key, items: result });
      } catch {
        if (!abort.signal.aborted) setRead({ key, items: [], error: true });
      }
    }, 160);
    return () => { window.clearTimeout(timer); abort.abort(); };
  }, [key]);
  const update = (text: string) => { setQuery(text); setCursor(0); };
  useEffect(() => { if (exclude) input.current?.focus(); }, [!!exclude]);
  return <div className="world-situation-find">
    <label htmlFor={root}>{exclude ? 'Find another country, region or city' : 'Where do you want to follow the news?'}</label>
    <div className="world-situation-query">
      <Search size={15} aria-hidden="true"/>
      <input id={root} ref={input} role="combobox" autoComplete="off" aria-autocomplete="list" aria-label={exclude ? 'Find another place' : 'Find a country, region or city'}
        aria-expanded={!!items.length} aria-controls={root + '-places'} value={query} maxLength={80} disabled={disabled}
        placeholder="Country, region or city" onChange={e => update(e.target.value)}
        aria-activedescendant={items[cursor] ? root + '-' + cursor : undefined}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape' && query) { e.stopPropagation(); update(''); return; }
          if (e.key === 'Enter') e.preventDefault();
          if (!items.length) return;
          if (e.key === 'Enter' && items[cursor]) { e.preventDefault(); onSelect(items[cursor]); }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const next = (cursor + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
            setCursor(next);
            e.currentTarget.ownerDocument.getElementById(root + '-' + next)?.scrollIntoView({ block: 'nearest' });
          }
        }}/>
      {!!query && <button type="button" aria-label="Clear search" disabled={disabled}
        onClick={() => { update(''); input.current?.focus(); }}><X size={14} aria-hidden="true"/></button>}
    </div>
    <div role="listbox" aria-label="Matching places" hidden={!items.length} id={root + '-places'}>
      {items.map((place, index) => {
        const Icon = place.kind === 'country' ? Globe2 : MapPin;
        return <button type="button" key={place.kind + place.countryCode + place.label + place.lng + index} role="option"
          id={root + '-' + index} tabIndex={-1} aria-selected={cursor === index} disabled={disabled}
          onPointerMove={() => { if (cursor !== index) setCursor(index); }} onClick={() => onSelect(place)}>
          <Icon size={14} aria-hidden="true"/><span>{place.label}</span>
          <small>{place.kind === 'country' ? 'Country' : ({city: 'City', region: 'Region', district: 'District', feature: 'Landmark'}[place.kind]) + ' · ' + place.country}</small>
        </button>;
      })}
    </div>
    {key.length >= 2 && !items.length && <small role="status">{!ready ? 'Finding places…' : read.error ?
      'The place list is unavailable. You can still watch the area on the map.' : read.items.length ? 'Already included in this situation.' : 'No match. Try a nearby city or use the area on the map.'}</small>}
    {onArea && onSettings && <div className="world-situation-choices">
      <button type="button" onClick={onArea} disabled={disabled}><Radar size={15} aria-hidden="true"/>Watch this area</button>
      <button type="button" onClick={onSettings} disabled={disabled}><Bookmark size={14} aria-hidden="true"/>Save map settings</button>
    </div>}
  </div>;
}

export function SituationLocations({ places, disabled, onChange }: {
  places: SituationPlace[]; disabled: boolean; onChange(places: SituationPlace[]): void;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); opener.current?.focus(); };
  return <section className="world-situation-locations" aria-label="Places to watch" onKeyDown={e => {
    if (e.key === 'Escape' && open) { e.stopPropagation(); close(); }
  }}>
    <div className="world-situation-tags">
      {places.map(place => <span key={placeKey(place)}>
        <MapPin size={14} aria-hidden="true"/><span>{place.label}{place.kind !== 'country' && <small> · {place.countryCode}</small>}</span>
        {places.length > 1 && <button type="button" disabled={disabled}
          onClick={() => { onChange(places.filter(item => item !== place)); close(); }}
          aria-label={'Remove ' + place.label}><X size={14} aria-hidden="true"/></button>}
      </span>)}
      {places.length < 4 && <button ref={opener} type="button" disabled={disabled} aria-expanded={open}
        onClick={() => setOpen(value => !value)}>{!open && <Plus size={14} aria-hidden="true"/>}
        {open ? 'Cancel' : places.length ? 'Add place' : 'Choose a place instead'}</button>}
    </div>
    {open && <SituationFinder disabled={disabled} exclude={places}
      onSelect={place => { onChange([...places, place]); close(); }}/>}
    {(open || places.length > 1) && <p>Follow up to four places together. Coverage between them stays out unless a story mentions one.</p>}
  </section>;
}
