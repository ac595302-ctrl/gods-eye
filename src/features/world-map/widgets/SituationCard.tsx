import React from 'react';
import { Newspaper, ShieldCheck } from 'lucide-react';
import { SITUATION_ANSWER_LABEL, situationAreaLabel, type SituationArea, type SituationWatch } from '../ui/situation';
import { situationCardCss } from './situationCardCss';

/** Only display fields go into a drawing. No layers, camera references, watch terms, notes, URLs or record IDs. */
export interface SituationCardProps {
  name: string;
  watch: SituationWatch;
  changedAt: number;
  expanded?: boolean;
  checksPending?: boolean;
  checksFailed?: boolean;
  unavailableChecks?: number;
  /** The widget supplies the packaged geography. The isolated report frame supplies its own copy. */
  landPath?: string;
  report?: {
    savedCitation: string;
    checkedCitations: string[];
    reported: { citation: string; title: string; date?: string }[];
  };
}

const stamp = (at: string | number) => new Date(at).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
});
const published = (date: string) => date.includes('T') ? stamp(date) : date;
const words = (value: string) => value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\ue000]/g, ' ')
  .replace(/(?:https?:\/\/|\/api\/workspace\/originals\/)\S+/gi, '(link omitted)')
  .replace(/\s+/g, ' ').trim();

/** Natural Earth and the scene host use the same 720 × 360 equirectangular plane. The outline
 * is the actual watch box. A view across the date line has two parts at the edges of one world. */
export function situationMap(area: SituationArea) {
  const x = 2 * (180 + area.west), end = 2 * (180 + area.east);
  const y = 2 * (90 - area.north), height = 2 * (area.north - area.south);
  const boxes = (x < end ? [[x, end]] : [[0, end], [x, 720]])
    .filter(([left, right]) => right > left)
    .map(([left, right]) => ({ x: left, y, width: right - left, height }));
  const width = x > end ? 720 : Math.min(720, Math.max(38, (end - x) * 1.8, height * 3.6));
  const left = Math.max(0, Math.min(720 - width, (x + end - width) / 2));
  const top = Math.max(0, Math.min(360 - width / 2, y + height / 2 - width / 4));
  return { viewBox: [left, top, width, width / 2].join(' '), boxes };
}

function WatchMap({ watch, landPath }: { watch: SituationWatch; landPath?: string }) {
  const { area, additionalPlaces } = watch;
  const primary = situationMap(area);
  const viewBox = additionalPlaces ? '0 0 720 360' : primary.viewBox;
  const boxes = [...primary.boxes, ...additionalPlaces?.flatMap(item => situationMap(item.area).boxes) || []];
  const label = additionalPlaces ? [watch.place, ...additionalPlaces].map(item => item?.label).join(' · ') : situationAreaLabel(area);
  // A narrow watch can be smaller than one screen pixel. Keep the true
  // bounds, with a distinct unfilled locator ring centred on each part.
  const width = Number(viewBox.split(' ')[2]);
  const locate = boxes.every(box => Math.max(box.width, box.height) < width * .035);
  return <figure className="sit-locator">
    <svg viewBox={viewBox} role="img" aria-label={`Watched area · ${label}`}>
      <title>{label}</title>
      <g className="sit-coast" data-scene-world-land="true">
        {landPath && <path d={landPath} fillRule="evenodd" />}
      </g>
      {boxes.map((box, index) => <rect key={index} {...box} className="sit-area" vectorEffect="non-scaling-stroke" />)}
      {boxes.map((box, index) => Math.max(box.width,box.height) < width * .035 && <circle key={'locator-' + index} className="sit-location" cx={box.x + box.width / 2}
        cy={box.y + box.height / 2} r={width * .032} vectorEffect="non-scaling-stroke" />)}
    </svg>
    <figcaption><span className={locate ? 'sit-key sit-location-key' : 'sit-key'} />
      {additionalPlaces ? (additionalPlaces.length + 1) + ' places' : <>{locate ? 'Watch location' : 'Watched area'}{boxes.length > 1 && ' · crosses date line'}</>}
    </figcaption>
  </figure>;
}

interface Evidence { title: string; savedLink?: boolean; checked?: string; published?: string; citation?: string }

/** Only the saved watch and operator checks come from Memory. In a report
 * count actual citations. The document's claimed feed total and timestamp
 * are not a retained feed receipt and do not appear on the picture. */
export function SituationCard({ name, watch, changedAt, landPath, expanded, report, checksPending, checksFailed, unavailableChecks = 0 }: SituationCardProps) {
  const { question, answer, checkedAt, verified } = watch;
  const checked = verified.map((mark, index) => ({
    title: words(mark.title), checked: mark.at, savedLink: !mark.canonicalRevisionId, citation: report?.checkedCitations[index],
  })).sort((a, b) => Date.parse(b.checked) - Date.parse(a.checked));
  const reported = report?.reported.map(item => ({ title: words(item.title), published: item.date, citation: item.citation })) || [];
  // Keep the picture legible. Leave whole, unusually long headlines in the cited report.
  const featured = [checked[0], reported[0] ?? checked[1]].filter(item => item && item.title.length <= 96);
  const rows: Evidence[] = report ? featured : checked.slice(0, expanded ? 4 : 1);
  const label = words(name), headline = question && words(question);
  const compact = (text: string, length: number) => text.replace(/[^\x20-\x7e]|[MW]/g, 'xx').length <= length;
  const short = report && compact(label, 26) && compact(headline || label, 32) && rows.every(row => compact(row.title, 42));
  // A descriptive Latin name and a one-sentence question can still sit
  // beside the map. Reserve the full-width treatment for truly long text.
  const regular = report && compact(label, 68) && compact(headline || label, 60) && rows.every(row => compact(row.title, 72));
  const longQuestion = report && headline && !regular && headline.length + label.length / 2 > 72;
  const layout = short ? ' sit-short' : regular ? ' sit-regular' : longQuestion ? ' sit-long' : '';
  return <div className={`sit-card ${report ? 'sit-picture' : expanded ? 'sit-expanded' : 'sit-compact'}${layout}`}>
    <style>{situationCardCss}</style>
    <div className="sit-body">
      <div className="sit-summary">
        {headline && <p className="sit-name">{report && 'Situation · '}{label}</p>}
        <h3>{headline || label}</h3>
        {headline && (answer && checkedAt
          ? <p className="sit-answer"><strong>{SITUATION_ANSWER_LABEL[answer]}</strong><span>Operator checked {stamp(checkedAt)}</span></p>
          : <p className="sit-answer">Not answered yet</p>)}
        <div className="sit-counts">
          {(checksPending || checksFailed) && !report ? <span>{checksFailed ? 'Saved sources could not be checked' : 'Checking saved sources…'}</span> : <span><strong>{verified.length}</strong> {report
            ? verified.length === 1 ? 'check cited' : 'checks cited' : 'verified by operator'}</span>}
          {report && <span><strong>{reported.length}</strong> other {reported.length === 1 ? 'citation' : 'citations'}</span>}
        </div>
        {!report && unavailableChecks > 0 && <p className="sit-when">{unavailableChecks} earlier {unavailableChecks === 1 ? 'check' : 'checks'} unavailable or changed</p>}
        {!report && (!checkedAt || Date.parse(checkedAt) !== changedAt) && <p className="sit-when">Updated {stamp(changedAt)}</p>}
      </div>
      <WatchMap watch={watch} landPath={landPath} />
      {rows.length > 0 && <ul className="sit-checks" aria-label={report ? 'Selected headlines' : 'Latest checks'}>
        {rows.map((row, index) => <li key={index}>
          <div className="sit-line">
            {row.checked ? <span><ShieldCheck size={15} aria-hidden="true" />{row.savedLink ? 'Operator’s saved link' : 'Verified by operator'}</span>
              : <span><Newspaper size={15} aria-hidden="true" />Cited by report</span>}
            {row.checked ? <span>Checked {stamp(row.checked)}</span> : row.published && <span>Dated {published(row.published)}</span>}
          </div>
          {row.citation ? <button type="button" data-scene-source={row.citation}>{row.title}</button> : <strong>{row.title}</strong>}
        </li>)}
      </ul>}
      {report && <footer>
        <button type="button" data-scene-source={report.savedCitation}>God’s Eye · Saved situation</button>
        <span>Saved {stamp(changedAt)}</span>
      </footer>}
    </div>
  </div>;
}
