import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, Cloud, CloudRain, MapPin, Search, Sun } from 'lucide-react';
import type { WeatherSeries } from '../../../shared/worldView';
import { useKeptState } from '../../../platform/keptState';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';

type City = { label: string; lat: number; lng: number };
const locationKey = 'gods-eye:for-you-location:v1';
function savedCity(): City | null {
  try {
    const value = JSON.parse(localStorage.getItem(locationKey) || 'null');
    return value && typeof value.label === 'string' && value.label.length <= 150 && Number.isFinite(value.lat) && Number.isFinite(value.lng) && Math.abs(value.lat) <= 90 && Math.abs(value.lng) <= 180 ? value : null;
  } catch { return null; }
}
const weatherIcon = (code: number | null) => code !== null && code >= 51 ? CloudRain : code !== null && code >= 2 ? Cloud : Sun;

/** The person's city in the line over For You: today's temperatures, and behind a press the next days, the unit and the
 * way to its reporting. The city is kept on this device. */
export default function ForYouWeather({ onReporting }: { onReporting(city: string): void }) {
  const [city, setCity] = useState<City | null>(savedCity), [open, setOpen] = useState(false), [query, setQuery] = useState(''), [results, setResults] = useState<City[]>([]);
  const [weather, setWeather] = useKeptState<WeatherSeries | null>(`feed-weather:${city ? `${city.lat},${city.lng}` : ''}`, null), [error, setError] = useState(''), [searching, setSearching] = useState(false), [fahrenheit, setFahrenheit] = useState(false);
  const root = useRef<HTMLDivElement>(null), searchOwner = useRef<AbortController | null>(null);
  useCloseOnOutside(root, open, () => setOpen(false));
  useEffect(() => () => searchOwner.current?.abort(), []);
  useEffect(() => {
    setError('');
    if (!city) return;
    const owner = new AbortController();
    void fetch(`/api/world-view/weather?lat=${city.lat}&lng=${city.lng}`, { signal: owner.signal })
      .then(async response => { if (!response.ok) throw Error('Weather is unavailable for this city.'); return response.json(); })
      .then(value => { if (!owner.signal.aborted) setWeather(value); })
      .catch(reason => { if (!owner.signal.aborted) setError(reason.message); });
    return () => owner.abort();
  }, [city]);
  const days = useMemo(() => {
    const groups = new Map<string, NonNullable<WeatherSeries['frames']>>(), today = new Date().toISOString().slice(0, 10);
    for (const frame of weather?.frames || []) {
      const day = frame.validAt.slice(0, 10);
      if (day >= today && frame.temperatureC !== null) groups.set(day, [...(groups.get(day) || []), frame]);
    }
    return [...groups].slice(0, 5).map(([date, frames]) => ({ date, high: Math.max(...frames.map(frame => frame.temperatureC!)), low: Math.min(...frames.map(frame => frame.temperatureC!)), code: frames[Math.floor(frames.length / 2)]?.code ?? null }));
  }, [weather]);
  const temperature = (value: number) => `${Math.round(fahrenheit ? value * 9 / 5 + 32 : value)}°`;
  const choose = (value: City | null) => {
    searchOwner.current?.abort(); setCity(value); setResults([]); setQuery(''); setSearching(false);
    try { if (value) localStorage.setItem(locationKey, JSON.stringify(value)); else localStorage.removeItem(locationKey); } catch { /* the city still serves this session */ }
  };
  const find = async (event: FormEvent) => {
    event.preventDefault();
    if (query.trim().length < 2) return;
    searchOwner.current?.abort();
    const owner = new AbortController();
    searchOwner.current = owner; setSearching(true); setError('');
    try {
      const response = await fetch(`/api/geo/search?q=${encodeURIComponent(query.trim())}&limit=5`, { signal: owner.signal });
      if (!response.ok) throw Error('City search is unavailable.');
      const value = await response.json();
      if (!owner.signal.aborted) setResults((value.results || []).filter((row: City) => Number.isFinite(row.lat) && Number.isFinite(row.lng)).slice(0, 5));
    } catch (reason) { if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'City search failed.'); } finally { if (!owner.signal.aborted) setSearching(false); }
  };
  const place = city?.label.split(',')[0].trim() || '', Now = weatherIcon(days[0]?.code ?? null);
  return <div className="foryou-weather" ref={root}>
    <button type="button" className="foryou-strip-item" aria-haspopup="dialog" aria-expanded={open} aria-label={city ? `Weather in ${city.label}` : 'Add your city for its weather'} onClick={() => setOpen(value => !value)}>
      {city ? <Now size={15} aria-hidden="true" /> : <MapPin size={14} aria-hidden="true" />}<span>{place || 'Your city'}</span>{days[0] && <b>{temperature(days[0].high)} <i>{temperature(days[0].low)}</i></b>}
    </button>
    {open && <div className="feed-popover foryou-weather-panel" role="dialog" aria-label={city ? `Weather in ${city.label}` : 'Your city'}>
      {!city ? <>
        <form onSubmit={find}><Search size={15} aria-hidden="true" /><input autoFocus aria-label="For You city" value={query} onChange={event => setQuery(event.target.value)} placeholder="Your city" maxLength={150} /><button type="submit" disabled={searching}>{searching ? 'Finding' : 'Find'}</button></form>
        {results.map(value => <button type="button" role="menuitem" key={`${value.lat}:${value.lng}`} onClick={() => choose(value)}><MapPin size={15} aria-hidden="true" /><span>{value.label}</span></button>)}
      </> : <>
        <header><strong>{city.label}</strong><button type="button" className="feed-quiet-button" aria-label="Toggle weather temperature unit" onClick={() => setFahrenheit(value => !value)}>{fahrenheit ? '°F' : '°C'}</button></header>
        {days.length > 0 ? <ol>{days.map(day => { const Icon = weatherIcon(day.code); return <li key={day.date}><time>{new Date(`${day.date}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' })}</time><Icon size={18} aria-hidden="true" /><b>{temperature(day.high)}</b><i>{temperature(day.low)}</i></li>; })}</ol>
          : !error && <p role="status">{weather ? 'No forecast is available for this city.' : 'Reading the forecast'}</p>}
        <hr />
        <button type="button" role="menuitem" onClick={() => { setOpen(false); onReporting(place); }}><Search size={15} aria-hidden="true" /><span>Reporting about {place}</span></button>
        <button type="button" role="menuitem" aria-label="Remove For You city" onClick={() => choose(null)}><MapPin size={15} aria-hidden="true" /><span>Choose another city</span></button>
        <p>Forecast by <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo<ArrowUpRight size={12} aria-hidden="true" /></a></p>
      </>}
      {error && <p role="status">{error}</p>}
    </div>}
  </div>;
}
