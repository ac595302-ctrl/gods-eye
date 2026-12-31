import assert from 'node:assert/strict';
import { dayBefore, parseBlsCalendar, parseVintageCsv, readEconomicCalendar, releaseFigure, RELEASE_SERIES } from '../src/features/stock-desk/server/alternative-data/economicCalendar';

// Economic calendar (§4 #14). SYNTHETIC calendar and vintages shaped like the BLS iCalendar feed and ALFRED CSVs; the
// expected figures are worked out by hand here. No network.
const now = Date.parse('2026-11-24T17:00:00Z');
const event = (summary: string, start: string) => `BEGIN:VEVENT\r\nUID:x\r\nDTSTART;TZID=US-Eastern:${start}\r\nDURATION:PT0M\r\nSUMMARY:${summary}\r\nCATEGORIES:IMPORTANT, BLS\r\nEND:VEVENT\r\n`;
const ics = 'BEGIN:VCALENDAR\r\n' + event('Employment Situation', '20261113T083000') + event('Metropolitan Area Employment and Unemployment (Monthly)', '20261107T100000')
  + event('Consumer Price Index', '20261210T083000') + event('Job Openings and Labor\r\n  Turnover Survey', '20261201T100000') + event('Producer Price Index', '20260101T083000') + 'END:VCALENDAR\r\n';
assert.deepEqual(parseBlsCalendar(ics, now), [
  { name: 'Employment Situation', at: '2026-11-13T13:30:00.000Z', day: '2026-11-13' },
  { name: 'Job Openings and Labor Turnover Survey', at: '2026-12-01T15:00:00.000Z', day: '2026-12-01' },
  { name: 'Consumer Price Index', at: '2026-12-10T13:30:00.000Z', day: '2026-12-10' },
], 'headline releases only, folded lines joined, Eastern time to UTC, inside the window');

const rows = (pairs: Array<[string, number]>) => pairs.map(([date, value]) => ({ date, value }));
const [payrolls, unemployment] = RELEASE_SERIES['Employment Situation'];
// Payrolls (thousands): October +64K; September +60K as revised, +29K as first published.
assert.deepEqual(releaseFigure(payrolls, rows([['2026-08-01', 159068], ['2026-09-01', 159128], ['2026-10-01', 159192]]), rows([['2026-07-01', 158990], ['2026-08-01', 159015], ['2026-09-01', 159044]])),
  { series: 'PAYEMS', label: 'Nonfarm payrolls', unit: 'thousand jobs', display: 'change', period: '2026-10-01', actual: 64, prior: 60, priorFirst: 29 });
// A level with no revision has no "first published" value.
assert.deepEqual(releaseFigure(unemployment, rows([['2026-08-01', 4.3], ['2026-09-01', 4.4], ['2026-10-01', 4.4]]), rows([['2026-08-01', 4.3], ['2026-09-01', 4.4]])),
  { series: 'UNRATE', label: 'Unemployment rate', unit: 'percent', display: 'level', period: '2026-10-01', actual: 4.4, prior: 4.4 });
// CPI month over month: (321.6 / 321 − 1) = +0.19%; prior (321 / 320 − 1) = +0.31%.
const cpi = releaseFigure(RELEASE_SERIES['Consumer Price Index'][0], rows([['2026-08-01', 320], ['2026-09-01', 321], ['2026-10-01', 321.6]]), rows([['2026-08-01', 320], ['2026-09-01', 321]]));
assert.deepEqual([cpi?.actual, cpi?.prior, cpi?.priorFirst], [0.19, 0.31, undefined]);
assert.equal(releaseFigure(payrolls, rows([['2026-08-01', 1], ['2026-09-01', 2], ['2026-10-01', 3]]), rows([['2026-10-01', 3]])), null, 'not in the archive yet');
assert.deepEqual(parseVintageCsv('observation_date,PAYEMS_20261003\n2026-08-01,159015\n2026-09-01,.\n'), [{ date: '2026-08-01', value: 159015 }]);
assert.equal(dayBefore('2026-03-01'), '2026-02-28');

// Through the reader: one calendar request, two vintages per series (release day and the day before), no forecast.
const asked: string[] = [];
const calendar = await readEconomicCalendar(async (url) => {
  asked.push(url.replace(/cosd=\d{4}-\d{2}-\d{2}&/, ''));
  if (url.includes('bls.ics')) return ics;
  const series = /id=(\w+)/.exec(url)![1], before = url.endsWith('2026-11-12');
  const data: Record<string, string> = {
    PAYEMS: before ? '2026-08-01,159015\n2026-09-01,159044' : '2026-08-01,159068\n2026-09-01,159128\n2026-10-01,159192',
    UNRATE: before ? '2026-08-01,4.3\n2026-09-01,4.4' : '2026-08-01,4.3\n2026-09-01,4.4\n2026-10-01,4.4',
  };
  return `observation_date,${series}_x\n${data[series]}\n`;
}, undefined, now);
assert.deepEqual(asked, ['https://www.bls.gov/schedule/news_release/bls.ics',
  'https://alfred.stlouisfed.org/graph/alfredgraph.csv?id=PAYEMS&vintage_date=2026-11-13', 'https://alfred.stlouisfed.org/graph/alfredgraph.csv?id=PAYEMS&vintage_date=2026-11-12',
  'https://alfred.stlouisfed.org/graph/alfredgraph.csv?id=UNRATE&vintage_date=2026-11-13', 'https://alfred.stlouisfed.org/graph/alfredgraph.csv?id=UNRATE&vintage_date=2026-11-12']);
assert.deepEqual(calendar.releases.map((release) => [release.name, release.status, release.figures.map((figure) => figure.actual)]),
  [['Employment Situation', 'released', [64, 4.4]], ['Job Openings and Labor Turnover Survey', 'upcoming', []], ['Consumer Price Index', 'upcoming', []]]);
assert.match(calendar.note, /Consensus forecasts are paid data and are not shown/);
console.log('Economic calendar: BLS schedule in Eastern time, actual and prior from ALFRED vintages, the prior month as first published, no consensus.');
