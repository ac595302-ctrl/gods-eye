import type { SheetDatasetLink } from '../../datasets/shared/datasetContract';
import type { DatasetBlock } from '../../datasets/shared/datasetBlock';
import { placesDependent, type DatasetUse } from '../../datasets/shared/datasetUses';
import type { TableColumnMeaning } from './sheetMeanings';

/**
 * Use in, for a Sheet table (F-407 C1d-2c, plan section 12, item 3). Each line names a feature, says whether the table is
 * ready for it or what it needs first, and what choosing it does. A line that is not ready opens what fixes it: the
 * column meanings, or the dataset's places in Analytics. The other features read a table through its live dataset, so a
 * table that is not one yet becomes one first. Every destination shows its own preview or form before anything is
 * added: World Map's layer panel, Analytics' Neural Map preview, the alert rule's "would have fired" count, an Ask that
 * runs nothing until the person asks. Pure: the menu, the dialog and the tests share it.
 */

export type UseDestination = 'world-map' | 'neural-map' | 'report' | 'alert' | 'ask';
/** What a line that is not ready opens instead: the table's column meanings, or the dataset's places (Analytics). */
export type UseFix = 'meanings' | 'places';
export type UseLine = {
  to: UseDestination;
  label: string;
  /** What it does, or what it needs first. */
  hint: string;
  ready: boolean;
  /** A line that is not ready and has no fix cannot be chosen; its hint says why. */
  fix?: UseFix;
};

/** What the sheet asks its host (Report Studio) to open. */
export type SheetDatasetRequest =
  | { to: 'analytics'; datasetId: string; tab?: 'rows' | 'changes' | 'columns' | 'graph' | 'uses' | 'settings' }
  | { to: 'world-map'; datasetId: string; name: string }
  | { to: 'alerts'; datasetId: string; /** An alert rule that uses the dataset. */ ruleId?: string }
  | { to: 'ask'; datasetId: string; name: string }
  | { to: 'report'; reportId: string };

export const USE_LABELS: Readonly<Record<UseDestination, string>> = { 'world-map': 'World Map', 'neural-map': 'Neural Map', report: 'Report', alert: 'Alert', ask: 'Ask' };
/** Make's button when it goes on to the feature chosen. */
export const MAKE_AND: Readonly<Record<UseDestination, string>> = { 'world-map': 'Make and open World Map', 'neural-map': 'Make and choose nodes', report: 'Make and add to a report', alert: 'Make and add an alert', ask: 'Make and ask' };

const PLACE_CODE_WORDS: Readonly<Record<string, string>> = { 'un-locode': 'port or location', iata: 'airport', icao: 'airport', country: 'country' };
/** "Port", "Port and Terminal", "Port, Terminal and 2 more". */
function names(items: readonly TableColumnMeaning[]): string {
  const shown = items.slice(0, items.length > 3 ? 2 : 3).map(item => item.name);
  const rest = items.length - shown.length;
  if (rest) return `${shown.join(', ')} and ${rest} more`;
  return shown.length <= 1 ? shown[0] ?? '' : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/** The lines of Use in for a table: its meanings as the sheet keeps or suggests them, and its live dataset when it has one. */
export function tableUseLines(meanings: readonly TableColumnMeaning[], link?: Pick<SheetDatasetLink, 'dataset'>): UseLine[] {
  const withRole = (role: string) => meanings.filter(item => item.meaning.role === role);
  const latitude = withRole('latitude'), longitude = withRole('longitude');
  const places = withRole('place'), codes = places.filter(item => item.meaning.place?.match !== 'name');
  const things = withRole('entity'), numbers = withRole('measure'), time = withRole('time')[0];
  const dataset = link?.dataset;
  const lines: UseLine[] = [];

  // World Map: a point for each row, from its own latitude and longitude or from a places list for its codes.
  if (latitude.length && longitude.length) lines.push({ to: 'world-map', label: 'World Map…', ready: true, hint: 'Each row at its latitude and longitude, on a layer that follows each version.' });
  else if (latitude.length || longitude.length) lines.push({ to: 'world-map', label: 'World Map…', ready: false, fix: 'meanings', hint: `Needs both a latitude and a longitude column; ${latitude.length ? `${latitude[0].name} is the latitude` : `${longitude[0].name} is the longitude`}.` });
  else if (codes.length) {
    const code = codes[0], words = PLACE_CODE_WORDS[code.meaning.place?.match ?? ''] ?? 'place';
    if (dataset?.mapReady) lines.push({ to: 'world-map', label: 'World Map…', ready: true, hint: `Each row at its ${code.name} point from its places list, on a layer that follows each version.` });
    else if (dataset?.places) lines.push({ to: 'world-map', label: 'World Map…', ready: false, fix: 'places', hint: 'Its places list gives no points now: check it in Analytics.' });
    else lines.push({ to: 'world-map', label: 'World Map…', ready: false, fix: 'places', hint: `${code.name} holds ${words} codes: choose a places list that gives each code a point, in Analytics.` });
  } else if (places.length) lines.push({ to: 'world-map', label: 'World Map…', ready: false, fix: 'meanings', hint: 'Place names are not matched to points: mark a column of codes, or a latitude and a longitude.' });
  else lines.push({ to: 'world-map', label: 'World Map…', ready: false, fix: 'meanings', hint: 'Needs a column that says where each row is: a port, airport or country code, or a latitude and a longitude.' });

  // Neural Map: things and places become nodes; the links and a preview are chosen in Analytics.
  const nodes = [...things, ...places];
  lines.push(nodes.length
    ? { to: 'neural-map', label: 'Neural Map…', ready: true, hint: `${names(nodes)} can become nodes. Choose the links and see a preview before anything is added, in Analytics.` }
    : { to: 'neural-map', label: 'Neural Map…', ready: false, fix: 'meanings', hint: 'Needs a column of things or places, such as a company, a vessel or a port.' });

  // Report: the rows as a live table, chart, figure or comparison, chosen and seen in the sheet before it is added.
  lines.push({ to: 'report', label: 'Report…', ready: true, hint: numbers.length
    ? 'A live table, chart, figure or comparison in a new or saved report. You see it before it is added.'
    : 'A live table in a new or saved report. Mark a column as a number for a chart or a figure.' });

  // Alert: a sentence to fill, with a count of how often it would have fired; without a number, only the data's health.
  lines.push(numbers.length
    ? { to: 'alert', label: 'Alert…', ready: true, hint: time
      ? `Fill in a sentence, such as when ${numbers[0].name} falls 30 % below its 28-day average, and see how often it would have fired.`
      : `Fill in a sentence, such as when ${numbers[0].name} goes above a value, and see how often it would have fired.` }
    : { to: 'alert', label: 'Alert…', ready: true, hint: 'Tells you when a version waits for review or new data stops arriving. Mark a column as a number for alerts on its values.' });

  // Ask: the dataset as evidence in Intel Search; models read it only when its grants allow them.
  if (dataset && dataset.grants.sensitivity !== 'normal') lines.push({ to: 'ask', label: 'Ask…', ready: false, hint: 'Models do not read this dataset: it was made for you only.' });
  else if (dataset?.modelsReadRows === false) lines.push({ to: 'ask', label: 'Ask…', ready: true, hint: 'Opens Intel Search with this dataset as evidence. Models read its summary, not its rows, until you let research models read what Analytics saves, in Memory.' });
  else lines.push({ to: 'ask', label: 'Ask…', ready: true, hint: 'Opens Intel Search with this dataset as evidence. Nothing runs until you ask.' });
  return lines;
}

/** What choosing a ready line asks the host to open, once the table has its live dataset. Report opens its own dialog
 * in the sheet, so it asks the host for nothing here. */
export function datasetUseRequest(to: Exclude<UseDestination, 'report'>, link: Pick<SheetDatasetLink, 'dataset'>): SheetDatasetRequest {
  const { id, name } = link.dataset;
  switch (to) {
    case 'world-map': return { to: 'world-map', datasetId: id, name };
    case 'neural-map': return { to: 'analytics', datasetId: id, tab: 'graph' };
    case 'alert': return { to: 'alerts', datasetId: id };
    case 'ask': return { to: 'ask', datasetId: id, name };
  }
}

/** Where one use of the table's dataset is seen (and changed or removed). */
export function openDatasetUseRequest(use: DatasetUse, link: Pick<SheetDatasetLink, 'dataset'>): SheetDatasetRequest {
  const dependent = placesDependent(use);
  if (dependent) return { to: 'analytics', datasetId: dependent, tab: 'columns' };
  switch (use.feature) {
    case 'report-studio': return { to: 'report', reportId: use.consumer };
    case 'world-map': return { to: 'world-map', datasetId: link.dataset.id, name: link.dataset.name };
    case 'alerts': return { to: 'alerts', datasetId: link.dataset.id, ruleId: use.consumer };
    case 'neural-map': return { to: 'analytics', datasetId: link.dataset.id, tab: 'graph' };
    default: return { to: 'analytics', datasetId: link.dataset.id, tab: 'uses' };
  }
}

/** What follows Make when the table is made a live dataset for a feature, said before Make is pressed. */
export function afterMakeText(line: UseLine): string {
  if (line.fix === 'places') return 'Then Analytics opens on its places, to give its codes points.';
  // "World Map needs a column that says where each row is", or "World Map: place names are not matched to points".
  if (!line.ready) return line.hint.startsWith('Needs ') ? `${USE_LABELS[line.to]} n${line.hint.slice(1)}` : `${USE_LABELS[line.to]}: ${line.hint.charAt(0).toLowerCase()}${line.hint.slice(1)}`;
  switch (line.to) {
    case 'world-map': return 'Then World Map opens with its rows on a layer.';
    case 'neural-map': return 'Then Analytics opens on Neural Map, to choose its nodes and links.';
    case 'report': return 'Then you choose the report and how it shows the rows.';
    case 'alert': return 'Then Alerts opens a new rule on it.';
    case 'ask': return 'Then Intel Search opens with it as evidence. Nothing runs until you ask.';
  }
}

// ---------- Report: the block a table adds to a report (C1d-2d) ----------

export type ReportView = 'table' | 'chart' | 'number' | 'compare';
export type ReportViewChoice = { view: ReportView; label: string; ready: boolean; hint: string };
export const REPORT_VIEW_LABELS: Readonly<Record<ReportView, string>> = { table: 'Table', chart: 'Chart', number: 'Figure', compare: 'Comparison' };
/** What the person chose in Add to report. Every view keeps its own choices, so switching views loses none. */
export type ReportBlockDraft = {
  view: ReportView;
  /** Empty: the block's own title (the dataset's name, or "Calls by Date"). */
  title: string;
  /** Keeps the block on this version; absent, the block follows each new version. */
  pin?: number;
  table: { sort: string; order: 'asc' | 'desc'; rows: number };
  chart: { kind: 'line' | 'bar'; x: string; y: string; series: string; aggregate: 'sum' | 'mean' | 'last' };
  number: { value: string; aggregate: 'sum' | 'mean' | 'min' | 'max'; over: 'all' | 'latest-day' | 'latest-week'; time: string };
  compare: { value: string; time: string; by: string; against: 'average' | 'year-ago' };
};

/** The table's columns by what they can do in a block. */
export function reportColumns(meanings: readonly TableColumnMeaning[]) {
  const named = (roles: readonly string[]) => meanings.filter(item => roles.includes(item.meaning.role)).map(item => item.name);
  return { all: meanings.map(item => item.name), numbers: named(['measure']), times: named(['time']), groups: named(['dimension', 'place', 'entity']) };
}
/** A percentage is averaged, not added up; other numbers are summed until the person says otherwise. */
const percentage = (meanings: readonly TableColumnMeaning[], name: string) => meanings.find(item => item.name === name)?.meaning.unit === '%';

/** The first choices for each view: the first number, time and group, a percentage averaged. */
function firstChoices(meanings: readonly TableColumnMeaning[]): Omit<ReportBlockDraft, 'view'> {
  const { numbers, times, groups } = reportColumns(meanings);
  const number = numbers[0] ?? '', time = times[0] ?? '', group = groups[0] ?? '';
  const averaged = Boolean(number) && percentage(meanings, number);
  return {
    title: '',
    table: { sort: time, order: 'desc', rows: 20 },
    chart: { kind: time ? 'line' : 'bar', x: time || group, y: number, series: time ? group : '', aggregate: averaged ? 'mean' : 'sum' },
    number: { value: number, aggregate: averaged ? 'mean' : 'sum', over: time ? 'latest-day' : 'all', time },
    compare: { value: number, time, by: group, against: 'average' },
  };
}

const FIGURE_WORDS: Readonly<Record<ReportBlockDraft['number']['aggregate'], string>> = { sum: 'Total', mean: 'Average', min: 'Lowest', max: 'Highest' };

/** What a view shows with the choices made for it, in the words of its line: "Highest Calls of all rows." */
function choiceText(view: ReportView, choices: Omit<ReportBlockDraft, 'view'>, times: readonly string[], numbers: readonly string[]): string {
  switch (view) {
    case 'table': {
      const { sort, order } = choices.table;
      if (!sort) return 'The rows, in the table’s order.';
      const first = times.includes(sort) ? (order === 'desc' ? 'latest' : 'earliest') : numbers.includes(sort) ? (order === 'desc' ? 'largest' : 'smallest') : '';
      return first ? `The rows, ${first} ${sort} first.` : `The rows by ${sort}, ${order === 'desc' ? 'Z to A' : 'A to Z'}.`;
    }
    case 'chart': {
      const { kind, x, y, series, aggregate } = choices.chart;
      const value = aggregate === 'mean' ? `Average ${y}` : aggregate === 'last' ? `Latest ${y}` : y;
      const each = series && series !== x ? `, ${kind === 'bar' ? 'a bar' : 'a line'} for each ${series}` : '';
      return times.includes(x) ? `${value} over ${x}${each}.` : `${value} for each ${x}${each}.`;
    }
    case 'number': {
      const { value, aggregate, over } = choices.number;
      return `${FIGURE_WORDS[aggregate]} ${value}${over === 'latest-day' ? ' on the latest day' : over === 'latest-week' ? ' in the latest week' : ''}.`;
    }
    case 'compare': {
      const { value, by, against } = choices.compare;
      return `${by ? `Each ${by}’s` : 'The'} latest ${value} against ${against === 'average' ? 'its 28-day average' : 'its level 52 weeks earlier'}.`;
    }
  }
}

/** Which views the table can give, each with what it shows (with the choices made so far, or the first ones) or what it
 * needs. A line that said the first choices after the person changed them would contradict the preview. */
export function reportViewChoices(meanings: readonly TableColumnMeaning[], choices: Omit<ReportBlockDraft, 'view'> = firstChoices(meanings)): ReportViewChoice[] {
  const { numbers, times, groups } = reportColumns(meanings);
  const number = numbers[0], time = times[0], group = groups[0];
  const shows = (view: ReportView): ReportViewChoice => ({ view, label: REPORT_VIEW_LABELS[view], ready: true, hint: choiceText(view, choices, times, numbers) });
  const needs = (view: ReportView, hint: string): ReportViewChoice => ({ view, label: REPORT_VIEW_LABELS[view], ready: false, hint });
  return [
    shows('table'),
    !number ? needs('chart', 'Needs a number column.') : !time && !group ? needs('chart', 'Needs a time, category, place or thing column to plot across.') : shows('chart'),
    number ? shows('number') : needs('number', 'Needs a number column.'),
    !number ? needs('compare', 'Needs a number column.') : !time ? needs('compare', 'Needs a time column.') : shows('compare'),
  ];
}

/** The first draft: the first view the table is ready for after Table is the chart, so a table with numbers starts there. */
export function reportBlockDraft(meanings: readonly TableColumnMeaning[], view?: ReportView): ReportBlockDraft {
  const ready = reportViewChoices(meanings).filter(choice => choice.ready).map(choice => choice.view);
  return { view: view && ready.includes(view) ? view : ready.includes('chart') ? 'chart' : 'table', ...firstChoices(meanings) };
}

/** The live dataset block for a draft: only what its view reads, the dataset by its ID. */
export function reportDraftBlock(draft: ReportBlockDraft, datasetId: string): DatasetBlock {
  const title = draft.title.trim().slice(0, 160);
  const base = { version: 1 as const, dataset: datasetId, ...(title ? { title } : {}), ...(draft.pin ? { pin: draft.pin } : {}) };
  switch (draft.view) {
    case 'table': return { ...base, view: 'table', ...(draft.table.sort ? { sort: { column: draft.table.sort, order: draft.table.order } } : {}), rows: draft.table.rows };
    case 'chart': {
      const { kind, x, y, series, aggregate } = draft.chart;
      return { ...base, view: 'chart', chart: { kind, x, y, ...(series && series !== x ? { series } : {}), aggregate } };
    }
    case 'number': {
      const { value, aggregate, over, time } = draft.number;
      return { ...base, view: 'number', number: { value, aggregate, over, ...(over !== 'all' ? { time } : {}) } };
    }
    case 'compare': {
      const { value, time, by, against } = draft.compare;
      return { ...base, view: 'compare', compare: { value, time, ...(by ? { by: [by] } : {}), days: 28, against }, rows: 20 };
    }
  }
}
