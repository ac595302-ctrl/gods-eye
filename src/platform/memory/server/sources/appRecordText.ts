/** The readable text of a record that a feature saved (1 December 2026). A record's description is what every other feature
 * reads: search, research, the record view. It was empty for notes, predictions, recommendations, evidence packs and reports,
 * so Intel Search found "a title and an empty description". The text comes from the saved fields only; nothing is added. */
export const APP_RECORD_TEXT_VERSION = 1;
const LIMIT = 12_000;
type Json = Record<string, unknown>;
const record = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string => typeof value === 'string' ? value.replace(/\s+\n/g, '\n').trim() : '';
const sentence = (value: string) => value && !/[.!?]$/.test(value) ? value + '.' : value;
const day = (value: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(text(value))?.[0] || '';
const share = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value * 100)}%` : '';

const READERS: Record<string, (data: Json, content: Json) => string> = {
  note: (data, content) => [text(data.body) || text(content.body), ...list(data.attachments || content.attachments).map((item) => text(record(item).note))].filter(Boolean).join('\n'),
  prediction(data) {
    const question = record(data.question), outcomes = new Map(list(question.outcomes).map((item) => [text(record(item).id), text(record(item).label)] as const)), chances = record(data.probabilities || record(data.revision).probabilities);
    const named = Object.entries(chances).map(([id, value]) => `${outcomes.get(id) || id} ${share(value)}`.trim()).filter(Boolean).join(', ');
    return [sentence(text(question.text) ? `Question: ${text(question.text)}` : ''), sentence(data.outcome ? `Predicted: ${outcomes.get(text(data.outcome)) || text(data.outcome)}${named ? ` (${named})` : ''}` : ''),
      sentence([day(question.horizon) && `Settles by ${day(question.horizon)}`, day(data.cutoff) && `evidence to ${day(data.cutoff)}`, text(data.band) && `${text(data.band)} band`, text(data.model)].filter(Boolean).join(', ')),
      text(data.argument).replace(/\s*\[[^\]]{1,220}\]/g, ''), data.status === 'rejected' ? sentence(`Rejected: ${list(data.problems).map(text).join(' ')}`) : 'A model claim, not reviewed and not a finding.'].filter(Boolean).join(' ');
  },
  story_facts(data) {
    const said = (value: unknown) => list(value).map((item) => sentence(text(record(item).text))).filter(Boolean).join(' ');
    const other = list(data.differences).map((item) => sentence(`Reported differently, ${text(record(item).about)}: ${list(record(item).versions).map((version) => text(record(version).text)).join(' / ')}`)).join(' ');
    return [sentence(text(data.headline)), said(data.facts), other, `Written by a model from ${list(data.articles).length} reports; each fact stands in the reports of at least two publishers.`].filter(Boolean).join(' ');
  },
  recommendation: (data) => [sentence(text(data.action).replace(/_/g, ' ')), sentence(text(data.rationale) || text(data.explanation)), text(data.expectedEffect) && sentence(`Expected effect: ${text(data.expectedEffect)}`), text(data.risk) && sentence(`Risk: ${text(data.risk)}`),
    list(data.tripwires).length ? sentence(`Watch for: ${list(data.tripwires).map(text).join('; ')}`) : '', text(data.status) && sentence(`Status: ${text(data.status)}`)].filter(Boolean).join(' ').replace(/\s*\[[^\]]{1,220}\]/g, ''),
  evidence_bundle(data, content) {
    const pack = list(data.members).length ? data : content, subjects = list(pack.subjects).map((item) => text(record(item).displayLabel)).filter(Boolean);
    if (!list(pack.members).length) return '';
    return [sentence(`Evidence known at ${day(pack.cutoff)} about ${subjects.join(', ')}`), text(pack.question) && sentence(`Question: ${text(pack.question)}`), sentence(`${list(pack.members).length} sources, ${list(pack.exclusions).length} left out`)].filter(Boolean).join(' ');
  },
  report: (data) => [text(data.question) && sentence(`Question: ${text(data.question)}`), text(data.answer) || text(data.markdown) || text(data.body) || text(data.summary)].filter(Boolean).join('\n\n'),
};
READERS.goal = READERS.note;
// Alerts (7 Dec 2026): what fired, how important and why, and the reports it stands on. An alert is the app's ranking of
// public reporting, never a finding.
READERS.alert = (data) => [sentence(`${text(data.tierLabel) || 'Alert'}: ${text(data.title)}`), text(data.ruleName) && sentence(`Alert rule: ${text(data.ruleName)}`),
  list(data.signals).map((item) => text(record(item).text)).filter(Boolean).join(' '),
  list(data.sources).length ? sentence(`Reports: ${list(data.sources).map((item) => [text(record(item).publisher), text(record(item).title)].filter(Boolean).join(', ')).filter(Boolean).join('; ')}`) : '',
  text(data.state) && text(data.state) !== 'open' ? sentence(`Operator decision: ${text(data.state)}`) : '', 'A ranking of public reporting by fixed rules, not a finding.'].filter(Boolean).join(' ');
// Search history: the words, where and how often; the opened records' names make the search findable by them too.
READERS.search_history = (data) => [text(data.query) && sentence(`Searched ${text(data.featureLabel) || 'the app'} for “${text(data.query)}”`),
  typeof data.count === 'number' && data.count > 1 && sentence(`${data.count} times`),
  list(data.related).map((item) => text(record(item).label)).filter(Boolean).length && sentence(`Opened: ${list(data.related).map((item) => text(record(item).label)).filter(Boolean).join(', ')}`)].filter(Boolean).join(' ');

// A channel's or chat's day (20 Dec 2026): who wrote what, in order. What people said there, never a checked fact.
READERS.conversation = (data) => [sentence(`Messages in ${[text(data.place), text(data.group)].filter(Boolean).join(', ')} on ${text(data.app)}, ${text(data.date)}`),
  list(data.messages).map((item) => { const message = record(item), said = text(message.text); return said && `${text(message.by) || 'Someone'}: ${said}`; }).filter(Boolean).join('\n')].filter(Boolean).join('\n');

// Live datasets (F-407, 7 Dec 2026): what the table holds, its key, size, time range and latest change. The rows stay in
// the dataset store; research reads them through the dataset, with the revision it cites.
READERS.live_dataset = (data) => {
  const columns = list(data.columns).map((item) => {
    const column = record(item), name = text(column.name), unit = text(column.unit);
    // A unit the name already shows, as in "Volume (t)", is not said twice.
    const about = [text(column.meaning), unit && !name.includes(`(${unit})`) ? unit : ''].filter(Boolean).join(', ');
    return name && (about ? `${name} (${about})` : name);
  }).filter(Boolean);
  const range = record(data.timeRange), change = record(data.lastChange), source = record(data.source);
  const kind = text(source.kind);
  const where = kind === 'url' ? `read from ${text(source.host)}` : kind === 'file' ? `read from the file ${text(source.fileName)}`
    : kind === 'filings' ? `read from the SEC company facts of ${text(source.filer) || 'a filer'}`
      : kind === 'sheet' ? `kept up to date from the table ${text(source.table)}${text(source.sheet) ? ` in the sheet ${text(source.sheet)}` : ''}` : 'updated by upload';
  return [sentence(`Live dataset: ${text(data.name)}`), text(data.description) && sentence(text(data.description)),
    typeof data.rows === 'number' && sentence(`${data.rows.toLocaleString('en-US')} rows at revision ${String(data.revision)}, ${where}`),
    list(data.key).length ? sentence(`Each row is identified by ${list(data.key).map(text).join(' + ')}`) : '',
    text(range.column) ? sentence(`${text(range.column)} from ${String(range.from)} to ${String(range.to)}`) : '',
    columns.length ? sentence(`Columns: ${columns.join('; ')}`) : '',
    typeof change.added === 'number' ? sentence(`Latest change: ${change.added} added, ${change.changed} changed, ${change.removed} removed`) : ''].filter(Boolean).join(' ');
};
// Sheets (F-407 C1c): the workbook's sheets, their sizes and first rows, and the file it came from. The cells stay in the
// referenced original; research reads the record to know the workbook exists and what it is about.
READERS.workbook = (data) => {
  const sheets = list(data.sheets).map((item) => {
    const sheet = record(item), name = text(sheet.name), headers = list(sheet.headers).map(text).filter(Boolean);
    const size = typeof sheet.rows === 'number' && typeof sheet.columns === 'number' ? `${sheet.rows} rows by ${sheet.columns} columns` : '';
    const formulas = typeof sheet.formulas === 'number' && sheet.formulas > 0 ? `${sheet.formulas} formulas` : '';
    const notes = typeof sheet.notes === 'number' && sheet.notes > 0 ? `${sheet.notes} ${sheet.notes === 1 ? 'note' : 'notes'} on cells` : '';
    return name && [name, [size, formulas, notes].filter(Boolean).join(', '), headers.length ? `first row: ${headers.join(', ')}` : ''].filter(Boolean).join(' — ');
  }).filter(Boolean);
  const source = record(data.source);
  return [sentence(`Workbook: ${text(data.title)}`), sheets.length ? sentence(`Sheets: ${sheets.join('; ')}`) : '',
    text(source.name) ? sentence(`Opened from the file ${text(source.name)}`) : ''].filter(Boolean).join(' ');
};
const FIELDS = ['summary', 'description', 'question', 'body', 'text', 'markdown', 'note', 'notes', 'answer', 'finding', 'conclusion', 'reason', 'explanation', 'contentSnippet', 'snippet'];
/** Known text fields, outermost first; never ids, code or numbers. */
function saidIn(value: unknown, depth = 0): string[] {
  if (depth > 2) return [];
  const object = record(value);
  const own = FIELDS.flatMap((key) => typeof object[key] === 'string' && (object[key] as string).trim().length >= 3 ? [(object[key] as string).trim()] : []);
  return own.length ? own : ['data', 'payload', 'result', 'content', 'report'].flatMap((key) => saidIn(object[key], depth + 1));
}

/** The text of a saved record, at most 12,000 characters; empty when its fields say nothing readable. */
export function appRecordText(type: string, payload: unknown): string {
  const outer = record(payload), content = record(outer.content || outer.data || outer), data = record(content.data || content.payload || content);
  const own = READERS[type]?.(data, content) || '';
  return (own || [...new Set(saidIn(content))].join('\n')).slice(0, LIMIT);
}
