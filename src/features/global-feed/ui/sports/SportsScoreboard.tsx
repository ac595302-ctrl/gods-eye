import { useMemo } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Match, Standing } from '../../runtime/sports/sportsApi';
import DateField from '../../../../components/ui/DateField';
import {sportsInstant} from '../../contracts/sportsObservations';

export type SportKind = 'soccer' | 'hockey' | 'racing' | 'other';
export const sportKind = (endpoint: string): SportKind => /^soccer\//.test(endpoint) ? 'soccer' : /^hockey\//.test(endpoint) ? 'hockey' : /^racing\//.test(endpoint) ? 'racing' : 'other';
/** A league's own id or provider path; football lists the home side first. */
export const leagueKind = (league = ''): SportKind => /^(PL|LL|UCL|MLS)$|^SOCCER/i.test(league) ? 'soccer' : /^NHL$|^HOCKEY/i.test(league) ? 'hockey' : /^F1$|^RACING/i.test(league) ? 'racing' : sportKind(league);
const isLive = (match: Match) => /LIVE|^IN$/i.test(match.status);
const isFinal = (match: Match) => /^(FINAL|POST)$/i.test(match.status);
const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const dayName = (iso: string) => {
  const date = new Date(`${iso}T12:00:00`), days = Math.round((date.getTime() - new Date(`${localDay(new Date())}T12:00:00`).getTime()) / 86_400_000);
  const text = date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  return days === 0 ? `Today, ${text}` : days === 1 ? `Tomorrow, ${text}` : days === -1 ? `Yesterday, ${text}` : text;
};
/** One local time with the operator's own zone, so a kickoff is never read in two zones at once. */
export const localTime = (iso?: string) => { const date = new Date(iso || ''); return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
export const localDateTime = (iso?: string) => { const date = new Date(iso || ''); return Number.isNaN(date.getTime()) ? '' : `${date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}, ${localTime(iso)}`; };
/** One word for one state, whatever the provider calls it. */
export function matchState(match: Match) {
  const detail = match.statusDetail || '';
  if (isLive(match)) return detail && !/^(in progress|live)$/i.test(detail) ? `Live, ${detail}` : 'Live';
  if (isFinal(match)) {
    const extra = detail.match(/\/\s*(OT\d?|\d*OT|SO|AET|PEN[S]?)\b/i)?.[1] || (/^(AET|PENS?)$/i.test(detail) ? detail : '');
    return extra ? `Final (${extra.toUpperCase()})` : /postponed|cancel/i.test(detail) ? detail : 'Final';
  }
  if (/postponed|cancel|delay|suspend/i.test(detail)) return detail;
  return match.timeSet === false ? 'Time not set' : localTime(match.startTime) || 'Scheduled';
}
/** W-D-L and W-L-OTL read alike; the letters say which. */
export function recordText(record: string | undefined, kind: SportKind) {
  const parts = /^(\d+)-(\d+)-(\d+)$/.exec(record || '');
  return parts && kind === 'soccer' ? `${parts[1]}W ${parts[2]}D ${parts[3]}L` : record || '';
}
const Badge = ({ src, name }: { src?: string; name: string }) => src ? <img className="sb-badge" src={src} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }} /> : <span className="sb-badge" data-empty aria-hidden="true" title={name} />;

function MatchCard({ match, kind, league, onOpen }: { match: Match; kind: SportKind; league?: string; onOpen(): void }) {
  const state = matchState(match), live = isLive(match), before = !live && !isFinal(match);
  const facts = [league, match.phase, match.venue && !/^unknown/i.test(match.venue) ? match.venue : ''].filter(Boolean).join(' · ');
  if (match.race) return <button type="button" className="sb-card" data-race onClick={onOpen}>
    <span className="sb-top"><b>{match.race.name}</b><span data-live={live || undefined}>{match.race.session}: {before ? localDateTime(match.startTime) || state : state}</span></span>
    <span className="sb-race-place">{[match.race.circuit, match.race.place].filter(Boolean).join(', ')}</span>
    {match.race.order.length > 0 ? <ol className="sb-order">{match.race.order.slice(0, 5).map((item) => <li key={item.position}><b>{item.position}</b><span>{item.name}</span>{item.team && <small>{item.team}</small>}</li>)}</ol>
      : <ol className="sb-order">{match.race.sessions.map((item) => <li key={item.name}><span>{item.name}</span><small>{localDateTime(item.time)}</small></li>)}</ol>}
  </button>;
  const side = (team: Match['home'], other: Match['home']) => {
    const won = isFinal(match) && Number(team.score) > Number(other.score);
    return <span className="sb-side" data-won={won || undefined}><Badge src={team.badge} name={team.name} /><span><strong>{team.name}</strong>{team.record && <small title={kind === 'soccer' ? 'Wins, draws, losses' : kind === 'hockey' ? 'Wins, losses, overtime losses' : 'Record'}>{recordText(team.record, kind)}</small>}</span>{!before && <b className="sb-score">{team.score}</b>}</span>;
  };
  // Away at home in North American leagues, home first in football: the order each league's own listings use.
  const [first, second] = kind === 'soccer' ? [match.home, match.away] : [match.away, match.home];
  return <button type="button" className="sb-card" onClick={onOpen} aria-label={`${first.name} ${kind === 'soccer' ? 'against' : 'at'} ${second.name}, ${state}`}>
    <span className="sb-top"><span data-live={live || undefined}>{state}</span>{facts && <small>{facts}</small>}</span>
    {side(first, second)}{side(second, first)}
  </button>;
}

/** The game at the head of its own window: who plays whom, the score once there is one, and one local time. */
export function MatchHero({ match, kind, venue }: { match: Match; kind: SportKind; venue?: string }) {
  const state = matchState(match), live = isLive(match), before = !live && !isFinal(match);
  const place = [match.phase, venue || (match.venue && !/^unknown/i.test(match.venue) ? match.venue : '')].filter(Boolean).join(' · ');
  if (match.race) return <div className="sb-hero" data-race><h2>{match.race.name}</h2><p data-live={live || undefined}>{match.race.session}: {before ? localDateTime(match.startTime) || state : state}</p><small>{[match.race.circuit, match.race.place].filter(Boolean).join(', ')}</small></div>;
  const [first, second] = kind === 'soccer' ? [match.home, match.away] : [match.away, match.home];
  const side = (team: Match['home']) => <div className="sb-hero-side"><Badge src={team.badge} name={team.name} /><span><h2>{team.name}</h2>{team.record && <small>{recordText(team.record, kind)}</small>}</span></div>;
  return <div className="sb-hero">{side(first)}
    <div className="sb-hero-middle">{before ? <b>{match.timeSet === false ? 'Time not set' : localTime(match.startTime) || state}</b> : <b className="sb-hero-score">{first.score}<i aria-hidden="true">–</i>{second.score}</b>}
      <small data-live={live || undefined}>{before ? match.startTime ? dayName(localDay(new Date(match.startTime))) : state : state}</small></div>
    {side(second)}{place && <p className="sb-hero-place">{place}</p>}</div>;
}

/** A race weekend's own facts: the finishing order and when each session ran. */
export function RaceDetail({ race }: { race: NonNullable<Match['race']> }) {
  const teams = race.order.some((item) => item.team);
  return <div className="sb-tables">
    {race.order.length > 0 && <section className="sb-table"><h3>{race.session} order</h3><div><table><thead><tr><th scope="col">#</th><th scope="col">Driver</th>{teams && <th scope="col">Team</th>}</tr></thead><tbody>{race.order.map((item) => <tr key={item.position}><td>{item.position}</td><th scope="row"><span>{item.name}</span></th>{teams && <td>{item.team || ''}</td>}</tr>)}</tbody></table></div></section>}
    {race.sessions.length > 0 && <section className="sb-table"><h3>Sessions, your local time</h3><div><table><thead><tr><th scope="col">Session</th><th scope="col">Starts</th></tr></thead><tbody>{race.sessions.map((item) => <tr key={item.name}><th scope="row"><span>{item.name}</span></th><td>{localDateTime(item.time)}</td></tr>)}</tbody></table></div></section>}
    {!race.order.length && !race.sessions.length && <p className="sb-empty">The provider lists no order or sessions for this race yet.</p>}
  </div>;
}

export function SportsScoreboard({ matches, kind, leagueLabel, loading, unavailable, day, onDay, onRetryDay, onOpen }: { unavailable?:boolean;onRetryDay?(): void; matches: Match[]; kind: SportKind; leagueLabel: string; loading: boolean; day: string | null; onDay?(day: string | null): void; onOpen(match: Match): void }) {
  const groups = useMemo(() => {
    const map = new Map<string, Match[]>();
    for (const match of matches) {
      const stamp=sportsInstant(match.startTime);
      const key=isLive(match)?'Live now':stamp!==undefined?localDay(new Date(stamp)):isFinal(match)?'Final':'Date not set';
      const items=map.get(key);if(items)items.push(match);else map.set(key,[match]);
    }
    const today = localDay(new Date()), dated = [...map.keys()].filter((key) => /^\d{4}-/.test(key)).sort();
    // What is on now, then today and what is next, then what is already over, latest first.
    const order = ['Live now', ...dated.filter((key) => key >= today), 'Date not set', ...dated.filter((key) => key < today).reverse(), 'Final'];
    return order.filter((key) => map.has(key)).map((key) => [key, map.get(key)!.sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)))] as const);
  }, [matches]);
  const move = (days: number) => { const date = new Date(`${day || localDay(new Date())}T12:00:00`); date.setDate(date.getDate() + days); onDay?.(localDay(date)); };
  return <div className="sb">
    {onDay && <div className="sb-days" role="group" aria-label="Day">
      <button type="button" aria-label="Previous day" onClick={() => move(-1)}><ChevronLeft size={15} /></button>
      <label><CalendarDays size={14} aria-hidden="true" /><DateField aria-label="Choose a day" value={day || ''} onValueChange={(value) => onDay(value || null)} /><span>{day ? dayName(day) : 'Current games'}</span></label>
      <button type="button" aria-label="Next day" onClick={() => move(1)}><ChevronRight size={15} /></button>
      {day && <button type="button" className="sb-now" onClick={() => onDay(null)}>Current games</button>}
    </div>}
    {day&&<small className="text-(--ge-ink-3)">Provider date {day}; kickoff times are local.</small>}
    {groups.map(([key, items]) => <section key={key}><h3>{/^\d{4}-/.test(key) ? dayName(key) : key}</h3><div className="sb-grid">{items.map((match) => <MatchCard key={`${match.league}:${match.id}`} match={match} kind={match.race?'racing':leagueLabel?kind:leagueKind(match.league)} league={leagueLabel ? undefined : match.league} onOpen={() => onOpen(match)} />)}</div></section>)}
    {day && onRetryDay ? <p className="sb-error" role="status">
      {matches.length ? 'Refresh failed. Showing previously loaded scores for ' : 'Couldn’t load games for '}{dayName(day)}. <button type="button" className="ge-btn ge-btn-small" onClick={onRetryDay}>Retry this day</button>
    </p> : !matches.length && <p className="sb-empty" role="status">{loading?'Loading games…':unavailable?'Scoreboard unavailable.':day? `No ${leagueLabel || ''} games on ${dayName(day)}.`.replace('  ', ' ') : 'No games listed right now. Choose a day to look further.'}</p>}
  </div>;
}

const CLINCH: Record<string, string> = { x: 'Clinched a playoff place', y: 'Clinched the division', z: 'Clinched the best record', e: 'Eliminated', '*': 'Clinched the best record', cx: 'Clinched a playoff place', pb: 'Clinched a play-in place', pi: 'Clinched a play-in place', '1*': 'Clinched first place' };
export function SportsStandings({ groups, leagueLabel, racing, home, loading,unavailable }: { unavailable?:boolean;groups: Array<[string, Standing[]]>; leagueLabel: string; racing: boolean; home: boolean; loading: boolean }) {
  const marks = new Map<string, string>();
  for (const [, rows] of groups) for (const row of rows) if (row.clinch) marks.set(row.clinch, CLINCH[row.clinch.toLowerCase()] || 'League note');
  if (!groups.some(([, rows]) => rows.length)) return <p className="sb-empty" role="status">{loading ? 'Loading the table…' : home ? 'Choose a league on the left to see its table.' : unavailable?'Standings unavailable.':`The provider lists no table for ${leagueLabel} right now.`}</p>;
  return <div className="sb-tables">
    {(racing ? [...groups].sort(([a], [b]) => Number(/driver/i.test(b)) - Number(/driver/i.test(a))) : groups).map(([name, rows]) => {
      const marked = rows.some((row) => row.team.logo);
      const columns = (rows.find((row) => row.columns?.length)?.columns || []).filter((column, index, all) => all.findIndex((item) => item.label === column.label) === index);
      const drivers = racing && /driver/i.test(name);
      return <section key={name} className="sb-table"><h3>{name === 'League Table' ? leagueLabel : name}</h3>
        <div><table><thead><tr><th scope="col" title="Position in the league’s own order">#</th><th scope="col">{drivers ? 'Driver' : racing ? 'Constructor' : 'Team'}</th>{columns.length ? columns.map((column) => <th key={column.key} scope="col" title={column.title}>{column.label}</th>) : <th scope="col">Record</th>}</tr></thead>
          <tbody>{rows.map((row, index) => <tr key={row.id}><td>{row.rank || index + 1}</td><th scope="row">{marked && <Badge src={row.team.logo} name={row.team.name} />}<span>{row.team.name}{row.clinch && <sup title={marks.get(row.clinch)}>{row.clinch}</sup>}</span></th>{columns.length ? columns.map((column) => <td key={column.key}>{row.columns?.find((item) => item.label === column.label)?.value || ''}</td>) : <td>{row.record}</td>}</tr>)}</tbody></table></div>
      </section>;
    })}
    {marks.size > 0 && <p className="sb-legend">{[...marks].map(([mark, meaning]) => `${mark}: ${meaning}`).join(' · ')}</p>}
  </div>;
}
