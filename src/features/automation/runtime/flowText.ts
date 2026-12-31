import { clip, type FlowItem, type FlowStep } from './flowModel';

/**
 * The words that steps write without a model (21 Dec 2026): a sourced outline, a text file, a table, a timeline. Every line
 * comes from the results; nothing is concluded. Pure, so a test can read it whole.
 */
export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
const time = (at?: string) => { const value = at ? Date.parse(at) : NaN; return Number.isFinite(value) ? value : null; };
export const itemTime = (item: Pick<FlowItem, 'at'>) => time(item.at);
const dayOf = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
/** A date without a time of day stays a date: "2026-12-18" is not midnight somewhere. */
const clockOf = (item: FlowItem) => { const at = itemTime(item); return at === null || /^\d{4}-\d{2}-\d{2}$/.test(item.at || '') ? '' : new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); };
export const publishersOf = (items: readonly FlowItem[]) => [...new Set(items.map(item => item.source).filter((source): source is string => Boolean(source)))];
/** "18 to 21 December 2026", or one day. Empty when no result has a date. */
export function datesOf(items: readonly FlowItem[]): string {
  const times = items.map(itemTime).filter((at): at is number => at !== null).sort((a, b) => a - b);
  if (!times.length) return '';
  const first = dayOf(times[0]), last = dayOf(times.at(-1)!);
  return first === last ? first : `${first} to ${last}`;
}
/** Newest first (or oldest first); results without a date come last, in the order they came. */
export function inOrder(items: readonly FlowItem[], order: 'newest' | 'oldest' = 'newest'): FlowItem[] {
  const dated = items.filter(item => itemTime(item) !== null).sort((a, b) => (itemTime(a)! - itemTime(b)!) * (order === 'oldest' ? 1 : -1));
  return [...dated, ...items.filter(item => itemTime(item) === null)];
}
/** Markdown characters in a title would change the text around it. */
const plain = (text: string) => clip(text, 400).replace(/([\\`*_[\]<>|])/g, '\\$1');
const link = (item: FlowItem) => item.url && /^https?:\/\//i.test(item.url) ? `[${plain(item.title)}](${item.url.replace(/[()\s]/g, encodeURIComponent)})` : `**${plain(item.title)}**`;
/** The first whole sentences of a text, never a cut one with marks. */
export function firstSentences(text: string | undefined, limit = 280): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= limit) return clean;
  let end = 0;
  for (const match of clean.matchAll(/[.!?]["’”)]?\s/g)) { if (match.index + match[0].length > limit) break; end = match.index + match[0].length; }
  return end ? clean.slice(0, end).trim() : clip(clean, limit);
}
/** Keeps the lines of a long text and ends at a whole paragraph or sentence, without marks. */
export function cutText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const part = text.slice(0, limit), paragraph = part.lastIndexOf('\n\n'), sentence = Math.max(part.lastIndexOf('. '), part.lastIndexOf('.\n'));
  const end = paragraph > limit * 0.6 ? paragraph : sentence > limit * 0.4 ? sentence + 1 : part.lastIndexOf(' ') > limit * 0.4 ? part.lastIndexOf(' ') : limit;
  return part.slice(0, end).trimEnd();
}
const COUNTED: Partial<Record<FlowItem['kind'], [string, string]>> = { article: ['story', 'stories'], quote: ['stock', 'stocks'], trade: ['stock', 'stocks'], event: ['event', 'events'], record: ['item', 'items'], entity: ['name', 'names'], place: ['place', 'places'], alert: ['alert', 'alerts'] };
/** What a list holds, in plain words: "the report and 5 stories". */
export function countedWords(items: readonly FlowItem[]): string {
  const counts = new Map<string, number>(), said: string[] = [];
  for (const { kind } of items) counts.set(kind, (counts.get(kind) || 0) + 1);
  for (const [kind, name] of [['report', 'report'], ['text', 'answer']] as const) { const count = counts.get(kind) || 0; if (count) said.push(count === 1 ? `the ${name}` : plural(count, name)); }
  const words = new Map<string, [number, string]>();
  for (const [kind, count] of counts) { const [one, many] = COUNTED[kind as FlowItem['kind']] || ['', '']; if (one) words.set(one, [(words.get(one)?.[0] || 0) + count, many]); }
  for (const [one, [count, many]] of words) said.push(plural(count, one, many));
  return said.length < 2 ? said[0] || 'nothing' : `${said.slice(0, -1).join(', ')} and ${said.at(-1)}`;
}
/** The first line that a person reads: of a text its first sentence, of a list the title of its first result. */
export function firstLine(items: readonly FlowItem[]): string | undefined {
  const first = items[0];
  if (!first) return undefined;
  if (first.kind !== 'report' && first.kind !== 'text' && first.kind !== 'alert') return clip(first.title, 240) || undefined;
  // Not a heading, a line of a table or a picture; without the signs of Markdown and the numbers of the sources.
  const line = (first.text || '').split('\n').map(part => part.trim()).find(part => part && !/^(#|\||```|---|!\[)/.test(part));
  const said = (line || first.title).replace(/^([-*>]|\d+\.)\s+/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s?\[C?\d{1,3}\]/g, '').replace(/\\([\\`*_[\]<>|])/g, '$1').replace(/[*_`]{1,3}(?=\S)|(?<=\S)[*_`]{1,3}/g, '');
  return firstSentences(said, 240) || undefined;
}
const figuresLine = (item: FlowItem) => (item.figures || []).map(figure => `${figure.label}: ${figure.value}`).join('; ');

/** One dated list, the days as headings. `mark` adds a citation after an item. */
export function datedList(items: readonly FlowItem[], order: 'newest' | 'oldest' = 'newest', mark: (item: FlowItem) => string = () => ''): string {
  const lines: string[] = [];
  let day = '';
  for (const item of inOrder(items, order)) {
    const at = itemTime(item), heading = at === null ? 'No date in the source' : dayOf(at);
    if (heading !== day) { lines.push('', `## ${heading}`, ''); day = heading; }
    const about = [item.source && plain(item.source), clockOf(item), figuresLine(item)].filter(Boolean).join(', ');
    const said = firstSentences(item.text);
    lines.push(`- ${link(item)}${about ? `, ${about}` : ''}.${mark(item)}${said && said !== item.title ? ` ${plain(said)}` : ''}`);
  }
  return lines.join('\n').trim();
}

/**
 * One number for each source, 1, 2, 3 in the order in which the text first names it. A model or a service marks a source as
 * [C7]; the text for a person says [1], and the text for Report Studio says [C1], which it shows as the same 1. A mark
 * without a source goes away. When the text names none, every source keeps its place.
 */
export function numbered<T extends { id: string; url?: string; remoteId: string }>(text: string, citations: readonly T[]): { text: string; marked: string; order: number[] } {
  const place = new Map(citations.map((citation, index) => [citation.id, index])), numbers = new Map<string, number>(), order: number[] = [];
  const numberOf = (index: number) => {
    const key = citations[index].url ? pageKey(citations[index].url!) : citations[index].remoteId;
    if (!numbers.has(key)) { order.push(index); numbers.set(key, order.length); }
    return numbers.get(key)!;
  };
  const write = (mark: string) => text.replace(/([ \t]*)\[(C\d+(?:\s*[,;]\s*C\d+)*)\]/g, (_all, space: string, ids: string) => {
    const found = [...new Set(ids.split(/\s*[,;]\s*/).flatMap(id => place.has(id) ? [numberOf(place.get(id)!)] : []))];
    return found.length ? space + found.map(number => `[${mark}${number}]`).join('') : '';
  });
  const said = write('');
  if (!order.length) citations.forEach((_citation, index) => numberOf(index));
  return { text: said, marked: write('C'), order };
}
/** A text without its source numbers, for a reader that does not get the sources. */
export const withoutNumbers = (text: string) => text.replace(/[ \t]*\[C?\d{1,3}\](?!\()/g, '');
const isAnswer = (item: FlowItem) => item.kind === 'text' || item.kind === 'report';
/** A report without a model: what was found, where, and when. It says what it is. */
export function outline(input: { title: string; items: readonly FlowItem[]; notes?: readonly string[]; mark?: (item: FlowItem) => string; /** An answer's text with the numbers of this report. */ said?: (item: FlowItem) => string }): string {
  const answers = input.items.filter(isAnswer), found = input.items.filter(item => !isAnswer(item)), publishers = publishersOf(found), dates = datesOf(found);
  const top = [
    `# ${clip(input.title, 200)}`, '',
    '_This is a list of the sources, made without a model. It shows what each source says. It is not a conclusion._', '',
    '## At a glance', '',
    `- ${plural(found.length, 'result')}${publishers.length ? ` from ${plural(publishers.length, 'publisher')}` : ''}${dates ? `, dated ${dates}` : ''}.`,
    ...(publishers.length ? [`- Publishers: ${publishers.map(plain).join(', ')}.`] : []),
    ...(input.notes || []).map(note => `- ${note}`),
  ];
  return [top.join('\n'), ...answers.map(item => `## ${clip(item.title, 200)}\n\n${input.said?.(item) ?? withoutNumbers(item.text || '')}`), datedList(found, 'newest', input.mark)].filter(Boolean).join('\n\n');
}
/** The results as one text file: the written texts first, then every source. */
export function textFile(title: string, items: readonly FlowItem[]): string {
  const answers = items.filter(isAnswer), found = items.filter(item => !isAnswer(item));
  // The numbers in an answer are explained under it.
  const body = answers.filter(item => item.text).map(item => [item.text, ...(item.sources?.length ? [`**Sources**\n\n${item.sources.map((source, index) => `${index + 1}. ${link(source)}${source.source ? `, ${plain(source.source)}` : ''}`).join('\n')}`] : [])].join('\n\n')).join('\n\n');
  return [body.startsWith('# ') ? '' : `# ${clip(title, 200)}`, body, found.length ? `${body ? '# Results\n\n' : ''}${datedList(found)}` : ''].filter(Boolean).join('\n\n') + '\n';
}
const cell = (value: string | number | undefined) => {
  // A cell that starts like a formula is kept as text, so no spreadsheet runs what a publisher wrote.
  const text = String(value ?? '').replace(/\r?\n/g, ' '), safe = /^[=+\-@\t]/.test(text) && !/^-?\d+(\.\d+)?%?$/.test(text) ? `'${text}` : text;
  return /[",]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** The results as a table. A column is present only when some result has a value for it. */
export function table(items: readonly FlowItem[]): string {
  const labels = [...new Set(items.flatMap(item => (item.figures || []).map(figure => figure.label)))].slice(0, 20);
  const columns: [string, (item: FlowItem) => string | number | undefined][] = [
    ['Title', item => item.title], ['Source', item => item.source], ['Date', item => item.at], ['Symbol', item => item.symbol],
    ...labels.map((label): [string, (item: FlowItem) => string | undefined] => [label, item => item.figures?.find(figure => figure.label === label)?.value]),
    ['Place', item => item.place?.label], ['Latitude', item => item.place?.lat], ['Longitude', item => item.place?.lon], ['Link', item => item.url], ['Text', item => item.text],
  ];
  const used = columns.filter(([name, read]) => name === 'Title' || items.some(item => read(item) !== undefined && read(item) !== ''));
  return [used.map(([name]) => cell(name)).join(','), ...items.map(item => used.map(([, read]) => cell(read(item))).join(','))].join('\r\n') + '\r\n';
}

const TRACKING = /^(utm_|fbclid$|gclid$|mc_|cmpid$|ref$|ref_src$|ocid$|taid$)/i;
/** One address for one page: without tracking words, a final slash or "www". */
export function pageKey(url: string): string {
  try {
    const page = new URL(url);
    for (const name of [...page.searchParams.keys()]) if (TRACKING.test(name)) page.searchParams.delete(name);
    page.searchParams.sort();
    return `${page.hostname.replace(/^www\./, '')}${page.pathname.replace(/\/+$/, '')}${page.search}`.toLowerCase();
  } catch { return url.trim().toLowerCase(); }
}
/** What "did not find before" compares: the page of a story, or the item's own ID. */
const newYork = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const tradingDay = (at: string | undefined) => { const time = at ? Date.parse(at) : Number.NaN; return Number.isFinite(time) ? newYork.format(time) : ''; };
/** The step gives only what it did not give before, when an automation runs it. All prices of a list are no news of
 * their own: only "moved at least" makes one. */
export const onlyNew = (step: FlowStep) => step.settings.fresh === true && (step.kind !== 'check-stocks' || Number(step.settings.moved) > 0);
/** The key of a result that an automation has given before. A stock that moved has its trading day and its direction in the
 * key: it comes once a day, and again when it turns. */
export const seenKey = (item: FlowItem) => item.kind === 'quote' ? `${item.id}:${tradingDay(item.at)}:${/^-/.test(item.figures?.find(figure => figure.label === 'Change')?.value || '') ? 'down' : 'up'}` : item.kind === 'article' && item.url ? `page:${pageKey(item.url)}`.slice(0, 240) : item.id.slice(0, 240);

/** Words without accents, as the Feed's search index keeps them, so a try and a run find the same stories. */
const wordsOf = (text: string) => text.normalize('NFKD').replace(/\p{M}+/gu, '').toLocaleLowerCase('en-US').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** "Panama canal, ports" is two phrases, each with its words. */
/** Small words do not have to be in a story: "tariffs on steel" finds "steel tariffs". */
const LITTLE = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'the', 'to', 'with']);
export const phraseWords = (phrases: string) => phrases.split(',').map(phrase => { const words = wordsOf(phrase), main = words.filter(word => !LITTLE.has(word)); return main.length ? main : words; }).filter(words => words.length);
/** "port" also means "ports", and "ports" also "port". */
export const sameWords = (word: string) => word.length > 3 ? [word, word.endsWith('s') && word.length > 4 ? word.slice(0, -1) : `${word}s`] : [word];
/** A phrase is found when each of its words is there. */
export function holdsPhrase(text: string, phrases: string): boolean {
  const all = new Set(wordsOf(text));
  return phraseWords(phrases).some(words => words.every(word => sameWords(word).some(form => all.has(form))));
}
export const itemText = (item: FlowItem) => [item.title, item.text, item.source, item.symbol, item.place?.label].filter(Boolean).join(' ');
