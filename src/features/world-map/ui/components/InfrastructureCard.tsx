import { useEffect, useMemo, type CSSProperties } from 'react';
import { Cable, Database, ExternalLink, Radio, RotateCcw, Scissors, Zap } from 'lucide-react';
import { useAppStore } from '../../../../store/useAppStore';
import { CHOKEPOINTS, cableCrosses, cableLengthRank, runCableScenario, type CableLanding, type CableLine } from '../../runtime/cableNetwork';
import { infrastructure, useInfrastructure } from '../infrastructureLayers';
import './infrastructureCard.css';

/** The card for a submarine cable or a landing station (owner, 28 Nov 2026: cards with "lots of visuals and graphs").
 * Every figure is the publisher's listing kept in Unified Memory: route, length, ready-for-service year, owners as
 * written, stations. The rank strip places the cable's length among every listed cable with a length. A scenario cut is
 * a model and says so. Scenarios live here, on the cable or station they concern (owner, 29 Nov 2026: cable data is
 * seen only when a cable or station is clicked; the separate cable panel was removed). */
export default function InfrastructureCard({ kind, id, onFly }: { kind: 'cable' | 'landing'; id: string; onFly?(place: { name: string; lat: number; lng: number }): void }) {
  const store = useInfrastructure();
  const layer = store.cables;
  const cable = kind === 'cable' ? layer?.cables.find(item => item.id === id) || null : null;
  const landing = kind === 'landing' ? layer?.landings.find(item => item.id === id) || null : null;
  useEffect(() => { if (kind === 'cable') { infrastructure.selectCable(id); return () => { if (infrastructure.read().selectedCable === id) infrastructure.selectCable(null); }; } }, [kind, id]);
  if (!layer) return <p className="infra-card-note">Loading the cable layer…</p>;
  if (cable) return <CableView cable={cable} landings={layer.landings} all={layer.cables} inMemory={Boolean(layer.inMemory)} attribution={layer.attribution || ''} cut={store.cutByHand.includes(cable.id)} cutByScenario={false} onFly={onFly} />;
  if (landing) return <LandingView landing={landing} cables={layer.cables} inMemory={Boolean(layer.inMemory)} onFly={onFly} />;
  return <p className="infra-card-note">This record is not in the loaded cable revision.</p>;
}

const openRecord = (objectId: string, label: string) => useAppStore.getState().openWindow('database', 'UNIFIED MEMORY', { objectId, query: label }, { width: 1000, height: 700 });

function RoutePreview({ parts, accent }: { parts: number[][]; accent?: boolean }) {
  const view = useMemo(() => {
    let west = 180, east = -180, south = 90, north = -90;
    for (const part of parts) for (let i = 0; i + 1 < part.length; i += 2) { west = Math.min(west, part[i]); east = Math.max(east, part[i]); south = Math.min(south, part[i + 1]); north = Math.max(north, part[i + 1]); }
    const pad = Math.max(1, (east - west) * .06, (north - south) * .06);
    return { x: west - pad, y: -(north + pad), w: Math.max(2, east - west + pad * 2), h: Math.max(2, north - south + pad * 2) };
  }, [parts]);
  return <svg className="infra-route" viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Route shape">
    {parts.map((part, index) => <polyline key={index} points={Array.from({ length: part.length / 2 }, (_, i) => `${part[i * 2]},${-part[i * 2 + 1]}`).join(' ')} vectorEffect="non-scaling-stroke" data-accent={accent || undefined} />)}
  </svg>;
}

function RankStrip({ cables, cable }: { cables: CableLine[]; cable: CableLine }) {
  const rank = useMemo(() => cableLengthRank(cables, cable.id), [cables, cable.id]);
  if (!rank) return <p className="infra-card-note">No listed length, so it is not ranked.</p>;
  // Lengths sorted short to long, drawn on a log scale (3 km to 45,000 km spans four orders).
  const lengths = [...rank.lengths].reverse(), log = (km: number) => Math.log10(Math.max(1, km)), lo = log(rank.shortest), hi = log(rank.longest);
  const x = (km: number) => ((log(km) - lo) / Math.max(1e-6, hi - lo)) * 100;
  const step = Math.max(1, Math.floor(lengths.length / 120));
  const path = lengths.filter((_, index) => index % step === 0).map((km, index, list) => `${(index / Math.max(1, list.length - 1)) * 100},${30 - (x(km) / 100) * 26}`).join(' ');
  const at = (rank.of - rank.rank) / Math.max(1, rank.of - 1) * 100;
  return <div className="infra-rank">
    <div className="infra-rank-head"><span>Length among listed cables</span><strong>{ordinal(rank.percentile)} percentile · #{rank.rank} of {rank.of}</strong></div>
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><polyline points={path} vectorEffect="non-scaling-stroke" /><circle cx={at} cy={30 - (x(cable.lengthKm!) / 100) * 26} r="1.6" /></svg>
    <div className="infra-rank-scale"><span>{fmtKm(rank.shortest)}</span><span>{fmtKm(rank.longest)}</span></div>
  </div>;
}

/** What a cut would leave, as a model: listed cables cut (and how many still join stations on one side), stations left
 * with none, landings per country before and after. Shown only while a scenario is on. Land links, capacity, routing
 * and traffic are not in the data. */
function ScenarioResult({ cables, landings }: { cables: CableLine[]; landings: CableLanding[] }) {
  const store = useInfrastructure();
  const scenario = useMemo(() => store.chokepoints.length || store.cutByHand.length ? runCableScenario(cables, landings, store.chokepoints, store.cutByHand) : null,
    [cables, landings, store.chokepoints, store.cutByHand]);
  if (!scenario) return null;
  return <div className="infra-scenario" role="status">
    <span>If these are cut (model)</span>
    <p className="infra-card-note">{scenario.cut.size} cable{scenario.cut.size === 1 ? '' : 's'} cut{scenario.partlyKept ? ` (${scenario.partlyKept} still join stations on one side)` : ''}; {scenario.isolated.length} station{scenario.isolated.length === 1 ? '' : 's'} left with no listed cable{scenario.countriesLeft.length ? `; ${scenario.countriesLeft.length} countr${scenario.countriesLeft.length === 1 ? 'y' : 'ies'} with none: ${scenario.countriesLeft.slice(0, 4).join(', ')}${scenario.countriesLeft.length > 4 ? ` and ${scenario.countriesLeft.length - 4} more` : ''}` : ''}.</p>
    {scenario.perCountry.length > 0 && <ul className="infra-scenario-bars">{scenario.perCountry.slice(0, 6).map(row => <li key={row.country}><span>{row.country}</span><i style={{ '--kept': `${(row.after / row.before) * 100}%` } as CSSProperties} /><small>{row.after}/{row.before}</small></li>)}</ul>}
    <button type="button" className="ge-btn ge-btn-small" onClick={() => infrastructure.restoreAll()}><RotateCcw size={13} />Restore all</button>
    <p className="infra-source">Counts cable landings per country before and after. A chokepoint splits a cable where it crosses: a station keeps it while it still reaches another station on its side; a cable cut by hand is out whole. Land links, capacity, routing and traffic are not in the data.</p>
  </div>;
}

/** The chokepoints this cable's route passes through, each a reversible "cut here" model. */
function RouteChokepoints({ cable }: { cable: CableLine }) {
  const store = useInfrastructure();
  const crossing = useMemo(() => CHOKEPOINTS.filter(point => cableCrosses(cable, point.ring)), [cable]);
  if (!crossing.length) return null;
  return <div className="infra-list infra-chokepoints"><span>Chokepoints on this route</span><ul>{crossing.map(point => { const on = store.chokepoints.includes(point.id); return <li key={point.id}>
    <button type="button" aria-pressed={on} title={`${point.note} Model only: cuts every listed cable that crosses this area.`} onClick={() => infrastructure.toggleChokepoint(point.id)}><Zap size={12} />{point.name}<small>{on ? 'Cut (model)' : 'Cut here'}</small></button>
  </li>; })}</ul></div>;
}

function CableView({ cable, landings, all, inMemory, attribution, cut, onFly }: { cable: CableLine; landings: CableLanding[]; all: CableLine[]; inMemory: boolean; attribution: string; cut: boolean; cutByScenario: boolean; onFly?(place: { name: string; lat: number; lng: number }): void }) {
  const stations = cable.landingIds.map(id => landings.find(landing => landing.id === id)).filter(Boolean) as CableLanding[];
  const countries = [...new Set(stations.map(station => station.country).filter(Boolean))] as string[];
  return <div className="infra-card">
    <RoutePreview parts={cable.parts} accent />
    <div className="infra-chips">{countries.slice(0, 6).map(country => <span key={country}>{country}</span>)}{countries.length > 6 && <span>+{countries.length - 6}</span>}</div>
    <h4><Cable size={16} />{cable.name}</h4>
    <p className="infra-status"><b data-state={cut ? 'cut' : cable.planned ? 'planned' : 'live'}>{cut ? 'Cut in scenario' : cable.planned ? 'Planned' : 'In service'}</b> · Submarine cable{cable.rfs ? ` · Ready for service ${cable.rfs}` : ''}</p>
    <div className="infra-figures">
      <div><strong>{cable.lengthKm ? fmtKm(cable.lengthKm) : '—'}</strong><span>Length{cable.lengthKm ? '' : ' not listed'}</span></div>
      <div><strong>{cable.rfsYear ?? '—'}</strong><span>Ready for service</span></div>
      <div><strong>{stations.length}</strong><span>Landing stations</span></div>
    </div>
    <RankStrip cables={all} cable={cable} />
    <RouteChokepoints cable={cable} />
    <ScenarioResult cables={all} landings={landings} />
    {cable.owners && <div className="infra-owners"><span>Owners as listed</span><p>{cable.owners}</p></div>}
    {stations.length > 0 && <div className="infra-list"><span>Lands at</span><ul>{stations.slice(0, 24).map(station => <li key={station.id}><button type="button" onClick={() => onFly?.({ name: station.name, lat: station.lat, lng: station.lng })}><Radio size={12} />{station.name}</button></li>)}</ul>{stations.length > 24 && <small>and {stations.length - 24} more</small>}</div>}
    <div className="infra-actions">
      <button type="button" className="ge-btn ge-btn-small" disabled={!inMemory} title={inMemory ? 'Open this cable in Unified Memory' : 'The cable records are still being written to Unified Memory'} onClick={() => openRecord(cable.objectId, cable.name)}><Database size={13} />Open in Unified Memory</button>
      {cut ? <button type="button" className="ge-btn ge-btn-small" onClick={() => infrastructure.restoreCable(cable.id)}><RotateCcw size={13} />Restore</button>
        : <button type="button" className="ge-btn ge-btn-small" title="Model only: shows which stations would be left without a listed cable" onClick={() => infrastructure.cutCable(cable.id)}><Scissors size={13} />Cut in scenario</button>}
      {cable.url && <a className="ge-btn ge-btn-small" href={cable.url} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} />Operator site</a>}
    </div>
    <p className="infra-source">{attribution}. {inMemory ? 'Kept in Unified Memory.' : 'Being written to Unified Memory.'}</p>
  </div>;
}

function LandingView({ landing, cables, inMemory, onFly }: { landing: CableLanding; cables: CableLine[]; inMemory: boolean; onFly?(place: { name: string; lat: number; lng: number }): void }) {
  const here = landing.cableIds.map(id => cables.find(cable => cable.id === id)).filter(Boolean) as CableLine[];
  const store = useInfrastructure();
  return <div className="infra-card">
    <h4><Radio size={16} />{landing.name}</h4>
    <p className="infra-status">Cable landing station{landing.country ? ' · ' + landing.country : ''} · {landing.lat.toFixed(3)}, {landing.lng.toFixed(3)}</p>
    <div className="infra-figures">
      <div><strong>{here.length}</strong><span>Listed cables</span></div>
      <div><strong>{here.filter(cable => cable.planned).length}</strong><span>Planned</span></div>
      <div><strong>{here.reduce((sum, cable) => sum + (cable.lengthKm || 0), 0) ? fmtKm(here.reduce((sum, cable) => sum + (cable.lengthKm || 0), 0)) : '—'}</strong><span>Cable length landing here</span></div>
    </div>
    <ScenarioResult cables={cables} landings={store.cables?.landings || []} />
    <div className="infra-list"><span>Cables landing here</span><ul>{here.map(cable => <li key={cable.id}><button type="button" data-selected={store.selectedCable === cable.id || undefined} onClick={() => infrastructure.selectCable(store.selectedCable === cable.id ? null : cable.id)}><Cable size={12} />{cable.name}{cable.rfsYear ? <small>{cable.rfsYear}</small> : null}</button></li>)}</ul></div>
    <div className="infra-actions">
      <button type="button" className="ge-btn ge-btn-small" disabled={!inMemory} onClick={() => openRecord(landing.objectId, landing.name)}><Database size={13} />Open in Unified Memory</button>
      <button type="button" className="ge-btn ge-btn-small" onClick={() => onFly?.({ name: landing.name, lat: landing.lat, lng: landing.lng })}>Fly here</button>
    </div>
  </div>;
}

const fmtKm = (km: number) => `${Math.round(km).toLocaleString()} km`;
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
