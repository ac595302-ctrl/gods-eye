/** Figures in an answer and the article each one is credited to (2 December 2026, a reader's question: "two sources report
 * different numbers about the same event; can I see both and jump back to the article each number came from?"). The answer
 * pairs a figure with a source; this finds those pairs so that each can be checked against the article's own words. */
export interface FigureClaim { figure: string; label: string; url: string; line: string;citationId?:string }
export interface FigureMatch { found: boolean; sentence?: string }

const MONTHS = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec';
const FIGURE = new RegExp(`(?<![\\w.,/-])(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d+))?(?:\\s*(%|percent|per cent|million|billion|thousand))?(?![\\w/-])`, 'gi');
const MONTH_BEFORE = new RegExp(`\\b(?:${MONTHS})\\.?\\s*$`, 'i'), MONTH_AFTER = new RegExp(`^\\s*(?:st|nd|rd|th)?,?\\s*(?:of\\s+)?(?:${MONTHS})\\b`, 'i');

/** The figures a line states, leaving out years, dates, times and list numbers. */
export function figuresIn(line: string): string[] {
  const found: string[] = [];
  for (const match of line.matchAll(FIGURE)) {
    const whole = match[0].trim(), digits = match[1].replace(/,/g, ''), at = match.index ?? 0;
    const before = line.slice(Math.max(0, at - 12), at), after = line.slice(at + match[0].length, at + match[0].length + 14);
    if (/^(19|20)\d{2}$/.test(digits) && !match[3]) continue; // a year
    if (MONTH_BEFORE.test(before) || MONTH_AFTER.test(after)) continue; // 1 December, Dec 1
    if (/^:\d|^\s*(?:a\.m\.|p\.m\.|am\b|pm\b)/i.test(after) || /\d:$/.test(before)) continue; // a time
    if (/^\s*$/.test(line.slice(0, at)) && /^\.\s/.test(after)) continue; // "1. " at the start of a list item
    if (!match[3] && !match[2] && Number(digits) < 2) continue; // 0 and 1 say little
    found.push(whole);
  }
  return [...new Set(found)];
}

/** Pairs of figure and source from an answer: in one table row, sentence or list item, each figure with each article linked
 * there. A citation marker [C3] stands for its source's address. */
export function figureClaims(answer: string, citations: Array<{ id: string; url?: string; title?: string; author?: string }>, limit = 12): FigureClaim[] {
  const byId = new Map(citations.map(citation => [citation.id, citation])), claims: FigureClaim[] = [], seen = new Set<string>();
  const units = answer.split('\n').flatMap(line => line.includes('|') ? [line] : line.split(/(?<=[.!?])\s+(?=[A-Z[])/));
  for (const unit of units) {
    const links: Array<{ label: string; url: string;citationId?:string }> = [];
    let plain = unit.replace(/\[([^\]]{1,160})\]\((https?:\/\/[^)\s]+)\)/g, (_all, label: string, url: string) => { links.push({ label, url }); return label; });
    plain = plain.replace(/\[(C\d+)\]/g, (_all, id: string) => { const citation = byId.get(id); if (citation?.url && /^https?:/.test(citation.url)) links.push({ label: citation.author || citation.title || id, url: citation.url,citationId:id }); return ''; });
    if (!links.length) continue;
    for (const figure of figuresIn(plain.replace(/https?:\/\/\S+/g, ''))) for (const link of links) {
      const key = JSON.stringify([figure,link.url,link.citationId||'']);
      if (seen.has(key)) continue;
      seen.add(key);
      claims.push({ figure, label: link.label.replace(/[*_`]/g, '').trim(), url: link.url,...(link.citationId?{citationId:link.citationId}:{}), line: plain.replace(/[|*_`]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) });
      if (claims.length >= limit) return claims;
    }
  }
  return claims;
}

/** Whether an article states the figure, and the sentence where it does. "224" matches "224" and "224,"; "125,000" matches
 * "125,000" and "125000"; "1.5 million" matches "1.5 million". A different figure is never counted as the same. */
export function figureInText(figure: string, text: string): FigureMatch {
  const number = figure.match(/^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/);
  if (!number) return { found: false };
  const digits = number[1].replace(/,/g, ''), grouped = Number(digits).toLocaleString('en-US'), decimal = number[2] ? `\\.${number[2]}` : '';
  const unit = (figure.match(/(%|percent|per cent|million|billion|thousand)$/i) || [])[1];
  const pattern = new RegExp(`(?<![\\d.,])(?:${digits}|${grouped.replace(/,/g, '[,\\u00a0\\u202f.]')})${decimal}(?![\\d]|[.,]\\d)${unit ? `\\s*(?:${unit === '%' ? '%|percent|per cent' : unit})` : ''}`, 'i');
  for (const paragraph of text.split(/\n+/)) {
    const flat = paragraph.replace(/\s+/g, ' ').trim(), hit = pattern.exec(flat);
    if (!hit) continue;
    let start = 0;
    for (const end of flat.slice(0, hit.index).matchAll(/[.!?][\"”’)]?\s+(?=[A-Z“"‘(\d])|(?<=[a-z]{2}[.!?])(?=[A-Z][a-z])/g)) start = end.index! + end[0].length;
    const after = /[.!?][\"”’)]?(?=\s+[A-Z“"‘(\d]|\s*$)|(?<=[a-z]{2}[.!?])(?=[A-Z][a-z])/.exec(flat.slice(hit.index + hit[0].length));
    const stop = after ? hit.index + hit[0].length + after.index + after[0].length : flat.length;
    // The whole sentence that holds the figure; nothing is cut and no ellipsis is added.
    return { found: true, sentence: flat.slice(start, stop).trim() };
  }
  return { found: false };
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
/** Whether a text states the figure, in digits or, up to twenty, as a word. */
export const statesFigure = (figure: string, text: string) => figureInText(figure, text).found || (/^\d{1,2}$/.test(figure) && Number(figure) <= 20 && new RegExp(`\\b${NUMBER_WORDS[Number(figure)]}\\b`, 'i').test(text));

export interface FigureSentence { figures: string[]; sentence: string }
/** The first sentences of an article that state figures, in reading order, for comparing outlets side by side. Nothing
 * decides which figures describe the same thing; the person compares. */
export function sentencesWithFigures(text: string, limit = 3): FigureSentence[] {
  const found: FigureSentence[] = [], seen = new Set<string>();
  for (const paragraph of text.split(/\n+/)) {
    const flat = paragraph.replace(/\s+/g, ' ').trim();
    for (const sentence of flat.split(/(?<=[.!?][\"”’)]?)\s+(?=[A-Z“"‘(\d])|(?<=[a-z]{2}[.!?])(?=[A-Z][a-z])/)) {
      const clean = sentence.trim();
      if (clean.length < 25 || clean.length > 420 || seen.has(clean)) continue;
      // A person's age ("Nozomi, 32, said") is not a figure about the event.
      const ages = new Set([...clean.matchAll(/\b[A-Z][\p{L}'-]+,\s(\d{1,3}),/gu)].map(match => match[1]));
      const figures = figuresIn(clean).filter(figure => !ages.has(figure));
      if (!figures.length) continue;
      seen.add(clean); found.push({ figures, sentence: clean });
      if (found.length >= limit) return found;
    }
  }
  return found;
}
