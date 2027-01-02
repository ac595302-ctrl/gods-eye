import { ADSB_ATTRIBUTION, sampleArea, type AircraftSample } from '../../contracts/aircraftObservation';
import ReadProblem from '../../../../shared/ui/ReadProblem';
import {useEffect,useState} from 'react';
import type {AircraftLookup,AirportInfo} from '../../server/aircraft/aircraftLookup';
import './aircraftDetails.css';

export interface AircraftReadout {
  sample?: AircraftSample; positionAt?: number | null; replayAt?: number;
  icao24: string; callsign?: string; military: boolean; country?: string; type?: string; description?: string;
  registration?: string; operator?: string; built?: string; altitudeM?: number | null; speedKt?: number | null; heading?: number | null; lat: number; lng: number;
}
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : '';
const compass = (deg: number) => ['N','NE','E','SE','S','SW','W','NW'][Math.round(((deg % 360) + 360) % 360 / 45) % 8];
const place = (airport?: AirportInfo) => airport ? {code: airport.iata || airport.icao || '', name: airport.city || airport.name || ''} : null;

/** The flight card (owner, 23 Nov 2026: "doesn't say where it's heading to, who it's registered by… add an image").
 * Live position comes from the selected feed row. Registration, type, owner and the filed route come from one server
 * lookup of public aircraft records, once per open (cached on the server); a photo shows only with its credit.
 * Missing facts stay "Not published": nothing is inferred from the callsign. */
export default function AircraftDetails({aircraft}: {aircraft: AircraftReadout}) {
  const [found, setFound] = useState<AircraftLookup | null>(null), [pending, setPending] = useState(true), [photoFailed, setPhotoFailed] = useState(false);
  const [failed, setFailed] = useState(false), [tries, setTries] = useState(0);
  const hex = String(aircraft.icao24 || '').toLowerCase(), callsign = text(aircraft.callsign).replace(/^UNKNOWN$/, '').toUpperCase();
  useEffect(() => {
    const owner = new AbortController(); setFound(null); setPending(true); setPhotoFailed(false); setFailed(false);
    if (!/^[0-9a-f]{6}$/.test(hex)) { setPending(false); return () => owner.abort(); }
    const query = callsign && /^[A-Z0-9]{3,8}$/.test(callsign) && !aircraft.military ? '?callsign=' + encodeURIComponent(callsign) : '';
    fetch('/api/aircraft/' + hex + query, {signal: owner.signal, credentials: 'same-origin'})
      .then(response => { if (!response.ok) throw Error('Aircraft records unavailable'); return response.json(); })
      .then(value => { if (!owner.signal.aborted) { setFound(value); setFailed(Boolean(value?.unanswered)); } })
      .catch(() => { if (!owner.signal.aborted) setFailed(true); }).finally(() => { if (!owner.signal.aborted) setPending(false); });
    return () => owner.abort();
  }, [hex, callsign, aircraft.military, tries]);
  const record = found?.aircraft, route = found?.route, photo = found?.photo;
  const model = [text(record?.manufacturer), text(record?.type)].filter(Boolean).join(' ') || text(aircraft.description);
  const registration = text(record?.registration) || text(aircraft.registration);
  const owner = text(record?.owner);
  const typecode = text(record?.icaoType) || (aircraft.type && aircraft.type !== 'MIL' ? aircraft.type : '');
  const missing = pending ? 'Looking up…' : failed ? 'Not read' : 'Not published';
  const from = place(route?.origin), to = place(route?.destination);
  const altitudeFt = typeof aircraft.altitudeM === 'number' ? Math.round(aircraft.altitudeM / 0.3048) : null;
  const facts: Array<[string, string]> = [
    ['Registration', registration || missing], ['Aircraft', [model, typecode && `(${typecode})`].filter(Boolean).join(' ') || missing],
    ...(aircraft.operator ? [['Reported operator', aircraft.operator] as [string, string]] : []),
    ['Registered owner', owner || missing], ['Registered in', text(record?.ownerCountry) || missing],
    ...(route?.airline ? [['Airline', route.airline] as [string, string]] : []),
    ...(aircraft.country ? [['Transponder country', aircraft.country] as [string, string]] : []),
    ...(aircraft.built ? [['Built', aircraft.built] as [string, string]] : []),
    ['ICAO address', hex.toUpperCase()],
  ];
  const stamp = (at?: number | null) => typeof at === 'number' && at > 0 && at < 8.64e15
    ? new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' }) : 'Unknown';
  const sample = aircraft.sample;
  const quality = sample?.region && !aircraft.military ? sample.accuracy : undefined;
  return <section className="map-aircraft" aria-label="Aircraft details">
    {photo && !photoFailed && <figure>
      <img src={'/api/connectors/research/image?url=' + encodeURIComponent(photo.src)} alt={`Photo of aircraft ${registration || hex.toUpperCase()}`} referrerPolicy="no-referrer" onError={() => setPhotoFailed(true)}/>
      <figcaption>{photo.link ? <a href={photo.link} target="_blank" rel="noopener noreferrer">Photo{photo.photographer ? ' © ' + photo.photographer : ''} · {photo.source}</a> : `Photo · ${photo.source}`}. It may show this airframe on another day.</figcaption>
    </figure>}
    <header>
      <span className="map-aircraft-kind">{aircraft.military ? 'Military aircraft' : 'Flight'}</span>
      <h4>{callsign || registration || hex.toUpperCase()}</h4>
      {model && <p>{model}</p>}
    </header>
    <div className="map-aircraft-route" aria-label="Route">
      {from && to ? <><span className="map-aircraft-stop"><strong>{from.code}</strong><small>{from.name}</small></span><span aria-hidden="true">→</span><span className="map-aircraft-stop"><strong>{to.code}</strong><small>{to.name}</small></span>
        <small className="map-aircraft-note">Filed route for {callsign}. Airlines reuse flight numbers, so it can be out of date.</small></>
        : <small className="map-aircraft-note">{pending && !aircraft.military ? 'Looking up the filed route…' : aircraft.military ? 'No route lookup for this feed.' : failed ? 'The filed route could not be read.' : 'No filed route is published for this callsign.'}</small>}
    </div>
    <dl className="map-aircraft-live">
      <div><dt>Altitude</dt><dd>{altitudeFt === null ? 'Not reported' : `${altitudeFt.toLocaleString()} ft`}</dd></div>
      <div><dt>Speed</dt><dd>{typeof aircraft.speedKt === 'number' ? `${Math.round(aircraft.speedKt)} kt` : 'Not reported'}</dd></div>
      <div><dt>Heading</dt><dd>{typeof aircraft.heading === 'number' ? `${Math.round(aircraft.heading)}° ${compass(aircraft.heading)}` : 'Not reported'}</dd></div>
    </dl>
    <dl className="map-aircraft-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd data-missing={value === missing || undefined}>{value}</dd></div>)}</dl>
    {failed && !pending && <ReadProblem onRetry={() => setTries(count => count + 1)}>The public aircraft records did not answer.</ReadProblem>}
    <dl className="map-aircraft-facts" aria-label="Position source">
      <div><dt>Reported by</dt><dd>{sample?.provider === 'ADSB.lol' ? <a href="https://www.adsb.lol/docs/open-data/api" target="_blank" rel="noreferrer">{ADSB_ATTRIBUTION}</a> : sample?.provider || 'Unknown'}{sample?.earlier ? ' · earlier' : ''}</dd></div>
      {aircraft.replayAt && <div><dt>Replay</dt><dd>{stamp(aircraft.replayAt)}</dd></div>}
      <div><dt>Position at</dt><dd>{stamp(aircraft.positionAt)}</dd></div>
      <div><dt>Feed read</dt><dd>{stamp(sample?.fetchedAt)}</dd></div>
    </dl>
    {quality && <div className="map-aircraft-quality">
      <strong>Regional position accuracy</strong>
      <div aria-hidden="true">{[quality.higher, quality.lower, quality.unknown].map((count,i) =>
        <span key={i} style={{flex:count}} />)}</div>
      <small>{quality.higher} higher (NACp 8–11) · {quality.lower} lower (1–7) · {quality.unknown} unknown</small>
      <p>Based on civil reports in this sample. Low accuracy alone cannot establish interference.</p>
    </div>}
    <p className="map-aircraft-source">{aircraft.lat.toFixed(3)}°, {aircraft.lng.toFixed(3)}°. {sample?.region ? `Regional sample within ${sampleArea(sample.region)}. ` : ''}Coverage is partial.{found?.sources.length ? ` Registry and route checked separately with ${found.sources.join(' and ')}. They may differ from the observation.` : ''}</p>
  </section>;
}
