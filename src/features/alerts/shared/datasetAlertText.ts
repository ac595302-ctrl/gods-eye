import { DATASET_HEALTH_LABEL, type Alert, type AlertChannelKind, type AlertDatasetRef, type DatasetAlertCondition, type DatasetAlertRow } from './alertTypes';

/** The words of data rules and their alerts (F-407 A4), shared by the server (messages, Memory records) and the Alerts
 * window, so a rule reads the same everywhere. Whole words; figures as the dataset holds them, never rounded to look
 * cleaner than they are beyond two decimals. No validation library: the always-mounted watcher may import this. */

export function formatFigure(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  const digits = Number.isInteger(value) ? 0 : Math.abs(value) >= 100 ? 1 : 2;
  return value.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits });
}
const withUnit = (value: number, unit?: string) => `${formatFigure(value)}${unit ? ` ${unit}` : ''}`;

/** "When Calls falls more than 30 % below its 28-day average", for a rule's list entry and its editor. A revised rule
 * also names its edition and order columns: "When “Value” for a Concept and Unit and Period changes from one “Accession
 * number” to the next, in order of “Filed”". */
export function datasetConditionSentence(condition: DatasetAlertCondition, column: { name: string; unit?: string } | null, group = 'a row group',
  names: { edition?: string; order?: string } = {}): string {
  if (condition.kind === 'health') return condition.events.length ? `When ${condition.events.map(event => DATASET_HEALTH_LABEL[event].toLowerCase()).join(', or ')}` : 'When nothing (choose at least one event)';
  const name = column ? `“${column.name}”` : 'the figure';
  if (condition.kind === 'threshold') return `When ${name} for ${group} is ${condition.op} ${withUnit(condition.value, column?.unit)}`;
  if (condition.kind === 'revised') {
    const edition = names.edition ? `“${names.edition}”` : 'edition';
    const order = names.order && names.order !== names.edition ? `, in order of “${names.order}”` : '';
    return `When ${name} for ${group} changes${condition.percent > 0 ? ` by more than ${formatFigure(condition.percent)} %` : ''} from one ${edition} to the next${order}`;
  }
  return `When ${name} for ${group} ${condition.direction} more than ${formatFigure(condition.percent)} % ${condition.direction === 'falls' ? 'below' : 'above'} its ${condition.days}-day average`;
}

/** A revised row in parts, for a window that sets them out (each part is kept whole on a line): what the figure is, its
 * value and the one it replaces, the change, and the two reports with their dates (left out where the edition is a date). */
export function revisedRowParts(row: DatasetAlertRow, unit?: string) {
  if (!row.previous || row.value === null) return null;
  const report = (edition: string, time: string | null) => ({ edition, time: time && time !== edition ? time : null });
  return { figure: (row.group || row.key).split(' · '), value: withUnit(row.value, unit), was: withUnit(row.previous.value, unit),
    change: row.change !== undefined ? signedPercent(row.change) : null, now: report(row.edition ?? '', row.time), before: report(row.previous.edition, row.previous.time) };
}

const signedPercent = (change: number) => Math.abs(change) < 0.01 ? `${change < 0 ? 'down' : 'up'} under 0.01 %` : `${change < 0 ? '−' : '+'}${formatFigure(Math.abs(change))} %`;

/** One row that met a rule, as a sentence: "NLRTM on 2026-12-02: 45, 32 % below the 28-day average of 66.2 (5 earlier rows)".
 * A revised row: "Revenues · USD · 2026-07-01/2026-09-30: 272, was 270 (+0.74 %) · 0000000001-26-000031 on 2026-11-14,
 * after 0000000001-26-000030 on 2026-10-30" (the date is left out where the edition is the date). */
export function datasetRowSentence(row: DatasetAlertRow, ref: Pick<AlertDatasetRef, 'column'>, days?: number): string {
  const revised = revisedRowParts(row, ref.column?.unit);
  if (revised) {
    const dated = (part: { edition: string; time: string | null }) => `${part.edition}${part.time ? ` on ${part.time}` : ''}`;
    return `${revised.figure.join(' · ')}: ${revised.value}, was ${revised.was}${revised.change ? ` (${revised.change})` : ''} · ${dated(revised.now)}, after ${dated(revised.before)}`;
  }
  const where = `${row.group || row.key}${row.time ? ` on ${row.time}` : ''}`;
  if (row.value === null) return `${where}: no figure`;
  const figure = withUnit(row.value, ref.column?.unit);
  if (row.baseline === undefined || row.change === undefined) return `${where}: ${figure}`;
  const way = row.change < 0 ? 'below' : 'above';
  return `${where}: ${figure}, ${formatFigure(Math.abs(row.change))} % ${way} the ${days ? `${days}-day ` : ''}average of ${withUnit(row.baseline, ref.column?.unit)} (${row.baselineRows} earlier row${row.baselineRows === 1 ? '' : 's'})`;
}

/** The lines a message, a digest or an agent receives for a data rule's alert: what it stands on, then its rows. */
export function datasetAlertLines(alert: Pick<Alert, 'dataset'>, limit = 12): string[] {
  const ref = alert.dataset;
  if (!ref) return [];
  const lines = [`Dataset: ${ref.name}, version ${ref.revision}${ref.column ? ` · column “${ref.column.name}”` : ''}${ref.edition && ref.group ? ` · ${ref.edition.name} ${ref.group}` : ''}`];
  if (ref.event) lines.push(`${DATASET_HEALTH_LABEL[ref.event]}${ref.detail ? `: ${ref.detail}` : ''}`);
  for (const row of ref.rows.slice(0, limit)) lines.push(`- ${datasetRowSentence(row, ref, ref.days)}`);
  if (ref.rows.length > limit) lines.push(`- and ${ref.rows.length - limit} more rows in God's Eye`);
  return lines;
}

export const datasetRowsWord = (count: number) => `${count} row${count === 1 ? '' : 's'}`;

/** Why an alert on a dataset may not go to a target of this kind, from the dataset's grants; null when it may. A private
 * dataset is kept from models (no agent, no Grok); a dataset kept on this computer also sends nothing out (no webhook,
 * no email). The server applies it to rules and every delivery; the window hides the buttons it would refuse. */
export function datasetChannelRefusal(sensitivity: AlertDatasetRef['sensitivity'] | undefined, kind: AlertChannelKind): string | null {
  if (!sensitivity || sensitivity === 'normal') return null;
  if (sensitivity === 'local_only' && (kind === 'webhook' || kind === 'email')) return 'This dataset is kept on this computer: its alerts stay in the app.';
  if (kind === 'agent' || kind === 'grok') return 'This dataset is kept from models: its alerts are not handed to an agent.';
  return null;
}
