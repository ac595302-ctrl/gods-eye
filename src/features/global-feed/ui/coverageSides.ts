import type {Article} from '../../../store/useNewsStore';
import {figuresIn} from '../../../shared/figureClaims';
import {normalizeName} from '../../../shared/questionCoverage';
import {hasName, namedIn, titleCased} from '../../../shared/storyNames';
export {namedIn, titleCased};
import type {PublisherCounts} from './coverageStories';

/** What each side of a story names and leaves out (22 Dec 2026, the owner: "who covers this story, from which side, what
 * does each side say or leave out"). Counted, without a model, each publisher once. That something is NOT named is said only
 * of articles whose whole text was read (`text`); a headline or a summary can only show that a name is there. A looser
 * spelling counts as having it (the last word of a name, or its first letters). */
export type Side = 'left' | 'center' | 'right';
export const SIDES: Side[] = ['left', 'center', 'right'];
export type SideSource = {publisher: string; bucket: string; records: Array<Pick<Article, 'title'> & {contentSnippet?: string}>; /** The article's own text, when it was read. */ text?: string};
export type SideWords = {only: string[]; silent: string[]; /** Publishers of this side whose article was read in full. */ read: number};

const textOf = (source: SideSource) => source.records.map(record => `${record.title}. ${(record.contentSnippet || '').slice(0, 600)}`).join('\n');
export function sideWords(sources: SideSource[], most = 4): Record<Side, SideWords> {
  const result: Record<Side, SideWords> = {left: {only: [], silent: [], read: 0}, center: {only: [], silent: [], read: 0}, right: {only: [], silent: [], read: 0}};
  const texts = sources.map(source => { const raw = textOf(source) + (source.text ? '\n' + source.text : ''); return {bucket: source.bucket, read: Boolean(source.text), raw, plain: ` ${normalizeName(raw)} `, figures: new Set(figuresIn(raw).map(figure => figure.toLowerCase()))}; });
  for (const side of SIDES) result[side].read = texts.filter(text => text.bucket === side && text.read).length;
  if (texts.filter(text => text.read).length < 4) return result;
  const publishers = new Set(sources.map(source => normalizeName(source.publisher)));
  const names = new Map<string, string>();
  for (const source of sources) for (const record of source.records) for (const text of [titleCased(record.title) ? '' : record.title, (record.contentSnippet || '').slice(0, 600)])
    for (const name of namedIn(text)) {
      const key = normalizeName(name);
      // "US", "U.S.", "EU": every newsroom writes these in another way, so their absence says nothing.
      if (/^\p{L}{1,2}$/u.test(name.replace(/\./g, ''))) continue;
      if (!key || [...publishers].some(publisher => publisher === key || publisher.includes(` ${key}`) || publisher.startsWith(`${key} `) || key.includes(publisher))) continue;
      if (!names.has(key)) names.set(key, name);
    }
  // The longer form of a name stands for the shorter one inside it ("Elena Marsh", not also "Marsh").
  for (const key of [...names.keys()]) if ([...names.keys()].some(other => other !== key && ` ${other} `.includes(` ${key} `))) names.delete(key);
  const figures = new Map<string, string>();
  for (const source of sources) for (const figure of figuresIn(textOf(source))) if (figure.length > 1) figures.set(figure.toLowerCase(), figure);
  const terms = [...[...names.values()].map(name => ({label: name, in: texts.map(text => hasName(text.plain, text.raw, name))})),
    ...[...figures.values()].map(figure => ({label: figure, in: texts.map(text => text.figures.has(figure))}))];
  for (const side of SIDES) {
    const mine = texts.map((text, index) => text.bucket === side ? index : -1).filter(index => index >= 0), others = texts.map((text, index) => text.bucket !== side ? index : -1).filter(index => index >= 0);
    // One report is one report: a side is compared from two read articles on, with two others to compare them with.
    const readMine = mine.filter(index => texts[index].read), readOthers = others.filter(index => texts[index].read);
    if (readMine.length < 2 || readOthers.length < 2) continue;
    const count = (list: number[], term: (typeof terms)[number]) => list.filter(index => term.in[index]).length;
    const ranked = (list: Array<{label: string; weight: number}>) => list.sort((a, b) => b.weight - a.weight || a.label.localeCompare(b.label)).slice(0, most).map(item => item.label);
    result[side].only = ranked(terms.flatMap(term => { const own = count(readMine, term); return own >= 2 && !count(others, term) ? [{label: term.label, weight: own}] : []; }));
    result[side].silent = ranked(terms.flatMap(term => { const rest = count(readOthers, term); return rest >= 2 && rest >= readOthers.length / 2 && !count(mine, term) ? [{label: term.label, weight: rest}] : []; }));
  }
  return result;
}

/** Which articles to read when not all of them are: the sides take turns, so each one is heard. */
export function articlesToRead<T extends {bucket: string}>(sources: T[], most: number): T[] {
  const lists = [...SIDES, 'unknown'].map(bucket => sources.filter(source => source.bucket === bucket)), chosen: T[] = [];
  for (let turn = 0; chosen.length < most && lists.some(list => list.length > turn); turn++) for (const list of lists) if (list[turn] && chosen.length < most) chosen.push(list[turn]);
  return chosen;
}

/** The sides that have publishers, then the ones that have none so far: what the app has not seen is no fault of a story. */
const sideList = (counts: PublisherCounts, words: Record<Side, string>, joint: string): string[] => {
  const there = SIDES.filter(side => counts[side]), none = SIDES.filter(side => !counts[side]);
  return [...there.map(side => `${counts[side].toLocaleString('en-US')} ${words[side]}`), ...(none.length ? [`none ${none.map((side, index) => index ? words[side].replace(joint, '') : words[side]).join(' or ')} so far`] : [])];
};
/** The answer to "from which side?", in one sentence. Every publisher counts once; the ones without a rating are said. */
export function sideSentence(counts: PublisherCounts): string {
  const rated = counts.left + counts.center + counts.right, all = rated + counts.unknown;
  if (!rated) return all === 1 ? 'One publisher, not rated for its side.' : `${all.toLocaleString('en-US')} publishers. None of them is rated for its side.`;
  if (all === 1) return `One publisher, ${counts.left ? 'on the left' : counts.right ? 'on the right' : 'in the center'}.`;
  const parts = sideList(counts, {left: 'on the left', center: 'in the center', right: 'on the right'}, 'on the ').join(', ');
  return `${parts}${counts.unknown ? `; ${counts.unknown.toLocaleString('en-US')} not rated` : ''}.`;
}

/** The same answer for a card in the list: "5 left, 8 center, none right so far". */
export function sideShort(counts: PublisherCounts): string {
  if (!(counts.left + counts.center + counts.right)) return 'none rated';
  const parts = sideList(counts, {left: 'left', center: 'center', right: 'right'}, ''), none = parts[parts.length - 1].startsWith('none') ? parts.pop()! : '';
  return [...parts, counts.unknown ? `${counts.unknown.toLocaleString('en-US')} not rated` : '', none].filter(Boolean).join(', ');
}

/** The place of every mark of the figure: rows from the bottom up, centred in the mark's own column. Pure, so it can be
 * checked: `x` and `y` are the left and top edge, `height` is what the tallest column needs. */
export function placeMarks(marks: Array<{column: number; width: number}>, columns: Array<{left: number; width: number}>, size: number, gap: number): {places: Array<{x: number; y: number}>; height: number} {
  const rows = columns.map(() => [] as Array<{marks: number[]; width: number}>);
  marks.forEach((mark, index) => {
    const list = rows[mark.column], room = columns[mark.column].width, row = list[list.length - 1];
    if (row && row.width + gap + mark.width <= room) { row.marks.push(index); row.width += gap + mark.width; }
    else list.push({marks: [index], width: mark.width});
  });
  const height = Math.max(1, ...rows.map(list => list.length)) * (size + gap) - gap, places: Array<{x: number; y: number}> = marks.map(() => ({x: 0, y: 0}));
  rows.forEach((list, column) => list.forEach((row, at) => {
    let x = columns[column].left + (columns[column].width - row.width) / 2;
    for (const index of row.marks) { places[index] = {x: Math.round(x), y: Math.round(height - size - at * (size + gap))}; x += marks[index].width + gap; }
  }));
  return {places, height: Math.round(height)};
}

/** Documents that an article links to: court files, laws, official sites, papers and PDF files. Never the publisher's own pages. */
const OFFICIAL = /(^|\.)(gov|mil|int)(\.[a-z]{2})?$|(^|\.)(europa\.eu|courtlistener\.com|documentcloud\.org|arxiv\.org|doi\.org|supremecourt\.gov|gc\.ca|gov\.uk|parliament\.uk|bundestag\.de|un\.org|who\.int|imf\.org|worldbank\.org)$/;
export type StoryDocument = {title: string; url: string; host: string};
export function documentsIn(html: string, articleUrl: string): StoryDocument[] {
  if (!html || typeof DOMParser !== 'function') return [];
  const own = (() => { try { return new URL(articleUrl).hostname.replace(/^www\./, ''); } catch { return ''; } })(), found = new Map<string, StoryDocument>();
  for (const link of Array.from(new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href]'))) {
    let url: URL; try { url = new URL(link.getAttribute('href') || '', articleUrl); } catch { continue; }
    const host = url.hostname.replace(/^www\./, ''), title = (link.textContent || '').replace(/\s+/g, ' ').trim();
    if (!/^https?:$/.test(url.protocol) || !host || (!OFFICIAL.test(host) && !/\.pdf$/i.test(url.pathname)) || (own && host === own && !/\.pdf$/i.test(url.pathname))) continue;
    url.hash = '';
    if (title.length > 2 && url.pathname.length > 1 && !found.has(url.href)) found.set(url.href, {title, url: url.href, host});
  }
  return [...found.values()].slice(0, 12);
}
