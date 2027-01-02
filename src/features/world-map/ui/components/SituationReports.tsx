import { useState } from 'react';
import { ArrowUpRight, MapPin, Newspaper, ChevronLeft, ChevronRight } from 'lucide-react';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import type { MapLayerSymbol } from '../mapLayerSymbol';
import { reportHasMappedPlace, SITUATION_REPORT_WINDOW_HOURS, type SituationReportKind, type SituationReportSelection, type SituationReportGroup } from '../situationReports';
import MapLayerGlyph from './MapLayerGlyph';
import './situationReports.css';

type Props = {
  selection: SituationReportSelection;
  onStory(point: NewsGeoPoint): void;
  onLocate?(point: NewsGeoPoint): void;
  loading?: boolean;
  partial?: boolean;
  initialKind?: SituationReportKind;
  onKindChange?(kind: SituationReportKind): void;
  compact?: boolean;
  embedded?: boolean;
};
const tabs: Record<SituationReportKind, { name: string; glyph: MapLayerSymbol }> = {
  aviation: { name: 'Air', glyph: 'aircraft' },
  military: { name: 'Military', glyph: 'military' },
  airDefense: { name: 'Defense', glyph: 'event' },
  shipping: { name: 'Marine', glyph: 'ship' },
  notices: { name: 'Notices', glyph: 'news' },
};
const formatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const displayDate = (date: string) => date.length === 10 ? `${date} · date only` : formatter.format(new Date(date));
const hourLabel = (hour: number) => hour === 23 ? 'Last hour' : `${24-hour}–${23-hour} hours ago`;

/** Publication hours select the retained reports contributing to each bar. */
function TopicTrend({ group, selectedHour, onHour }: { group: SituationReportGroup; selectedHour: number | null; onHour(hour: number | null): void }) {
  const { hourly } = group;
  const high = Math.max(...hourly);
  const recent = hourly.slice(-6).reduce((a,b) => a+b, 0);
  const previous = hourly.slice(-12,-6).reduce((a,b) => a+b, 0);
  const missing = group.count - hourly.reduce((a,b) => a+b, 0);
  if (!high && !missing) return null;
  return <div className="map-report-trend">
    {high > 0 && <>
      <div className="map-report-hours" role="group" aria-label={`${group.label} reports by publication hour`}>
        {hourly.map((value, index) => <button key={index} type="button" data-recent={index >= 18 || undefined}
          aria-pressed={selectedHour === index} aria-label={`${hourLabel(index)} · ${value} ${value === 1 ? 'report' : 'reports'}`}
          title={`${hourLabel(index)} · ${value} ${value === 1 ? 'report' : 'reports'}`}
          onClick={() => onHour(selectedHour === index ? null : index)}>
          <i aria-hidden="true" style={{ height: value ? Math.max(9, 100 * value / high) + '%' : '2px', opacity: value ? 1 : .28 }}/>
        </button>)}
      </div>
      <div className="map-report-hour-summary"><span>Prior 6h <b>{previous}</b></span><span>Last 6h <b>{recent}</b></span></div>
    </>}
    {missing > 0 && <small>{missing} without a publication time</small>}
  </div>;
}

export default function SituationReports({ selection, onStory, onLocate, loading, partial, initialKind, onKindChange, compact, embedded }: Props) {
  const { groups, limited } = selection;
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<SituationReportKind | undefined>(initialKind);
  const [selectedHour, setSelectedHour] = useState<number | null>(null);
  const group = groups.find(item => item.kind === selected) || groups.find(item => item.count > 0) || groups[0];
  const reports = selectedHour === null ? group.reports : group.hourlyReports[selectedHour];
  const count = selectedHour === null ? group.count : group.hourly[selectedHour];
  const index = Math.max(0, Math.min(reports.length - 1, page));
  const chooseHour = (hour: number | null) => { setSelected(group.kind); setSelectedHour(hour); setPage(0); };
  return <section className={embedded ? 'map-situation-reports' : 'map-situation-reports ge-side-surface'} aria-label="Situation reports" data-compact={compact || undefined}>
    {!compact && <header className="map-reports-header">
      <h3><Newspaper size={15} aria-hidden="true"/>News reports</h3>
      <span>{partial || limited ? 'Partial coverage · ' : ''}Past {SITUATION_REPORT_WINDOW_HOURS}h</span>
    </header>}
    <div className="map-reports-tabs" role="group" aria-label="Report categories">
      {groups.map(item => {
        const tab = tabs[item.kind];
        return <button type="button" key={item.kind} aria-pressed={item.kind === group.kind}
          aria-label={`${item.label}, ${item.count} ${item.count === 1 ? 'report' : 'reports'}`}
          onClick={() => { setPage(0); setSelected(item.kind); onKindChange?.(item.kind); setSelectedHour(null); }} title={item.label}>
          <span className="map-report-metric" data-wide={item.count >= 100 || undefined}><span aria-hidden="true"><MapLayerGlyph kind={tab.glyph} color="currentColor" label={item.label}/></span><b>{item.count.toLocaleString()}</b></span>
          <span>{tab.name}</span>
        </button>;
      })}
    </div>
    <div className="map-reports-meta">
      <strong>{group.label}</strong>
      {group.sourceCount > 0 && <span>{group.sourceCount.toLocaleString()} {group.sourceCount === 1 ? 'source' : 'sources'}</span>}
      {reports.length > 1 && <div className="map-report-pager">
        <button type="button" aria-label="Previous report" disabled={index === 0} onClick={() => setPage(index - 1)}><ChevronLeft size={15}/></button>
        <span>{index+1} / {reports.length}{count > reports.length ? ' latest' : ''}</span>
        <button type="button" aria-label="Next report" disabled={index+1 >= reports.length} onClick={() => setPage(index + 1)}><ChevronRight size={15}/></button>
      </div>}
    </div>
    <TopicTrend group={group} selectedHour={selectedHour} onHour={chooseHour}/>
    {selectedHour !== null && <div className="map-report-hour-filter">
      <span>{hourLabel(selectedHour)} · {count} {count === 1 ? 'report' : 'reports'}</span>
      <button type="button" onClick={() => chooseHour(null)}>Show all 24h</button>
    </div>}
    <div key={`${group.kind}-${selectedHour}`} className="map-reports-list" aria-live="polite" aria-label={`${group.label} reports`}>
      {reports.slice(index, index + 1).map(({ point, source, publishedAt, match }) => <article className="map-report-entry" key={point.canonicalArticleId || point.url || point.id}>
        <button type="button" className="map-report-title" onClick={() => onStory(point)} aria-label={'Open report · ' + point.title}>
          <strong>{point.title}</strong><ArrowUpRight size={13} aria-hidden="true"/>
        </button>
        <div className="map-report-byline"><span>{source}</span><time dateTime={publishedAt}>{displayDate(publishedAt)}</time></div>
        <div className="map-report-context">
          <div className="map-report-match"><span>In {match.field}</span><strong>“{match.phrase}”</strong></div>
          {reportHasMappedPlace(point) ? onLocate ? <button type="button" className="map-report-place" title="Locate this report’s mapped place" aria-label={'Locate report · ' + point.locationName} onClick={() => onLocate(point)}>
          <MapPin size={13} aria-hidden="true"/><span>{point.locationName}{point.geoPrecision === 'region' || point.needsAIReview ? ' · approx.' : ''}{point.geoMethod === 'manual-pin' || point.pinned ? ' · selected place' : ''}</span>
        </button> : <span className="map-report-place"><MapPin size={13} aria-hidden="true"/>{point.locationName}</span>
          : <small>No mapped place</small>}
        </div>
      </article>)}
      {!reports.length && <p>{loading ? 'Checking reports…' : selectedHour !== null ? 'No matching reports in this publication hour.' : 'No matching news in the past 24 hours.'}</p>}
    </div>
  </section>;
}
