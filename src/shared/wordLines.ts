/** Whole-word lines for SVG or canvas labels, which cannot wrap by themselves. Nothing is cut and no ellipsis is added
 * (owner, 4 Dec 2026: cut-off text looks cheap); a word longer than a line keeps a line of its own. */
export function wordLines(text: string, perLine: number): string[] {
  const lines: string[] = [];
  for (const word of String(text || '').trim().split(/\s+/).filter(Boolean)) {
    if (lines.length && lines[lines.length - 1].length + 1 + word.length <= perLine) lines[lines.length - 1] += ` ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** A trailing ellipsis that a publisher (or an older copy of this app) left on a cut text. */
const TRAILING_CUT = /(?:\s*(?:\[\s*(?:…|\.{3}|&#8230;|&hellip;)\s*\]|…|\.{3,}|&#8230;|&hellip;))\s*$/u;
const SENTENCE_END = /[.!?。！？](?:["'”’)\]]*)$/u;
type SentenceSegmenter = new (locale?: string, options?: { granularity: 'sentence' }) => { segment(input: string): Iterable<{ segment: string }> };

/** A title or an initial that ends in a full stop inside a sentence ("Sen. Bill Cassidy", "Dr. Lee", "John F. Kennedy",
 * "U.S. officials"). The platform's sentence rules end a sentence there, so a card once showed only "Sen." as its
 * summary (14 Dec 2026). Such a unit joins the next one. A sentence that really ends with one ("... at Apple Inc.")
 * joins its next sentence too: a longer unit, never a cut one. */
const INNER_ABBREVIATION = /(?:^|[\s("'“‘])(?:Sen|Sens|Rep|Reps|Gov|Lt|Gen|Col|Maj|Sgt|Capt|Cmdr|Adm|Dr|Mr|Mrs|Ms|Mx|Prof|Rev|Hon|Pres|Sec|Supt|Det|Insp|St|Mt|Ft|Jr|Sr|No|Nos|vs|Vol|Fig|Inc|Corp|Co|Ltd|Dept|Univ|Ave|Blvd|Rd|Jan|Feb|Mar|Apr|Aug|Sept|Sep|Oct|Nov|Dec|[A-Z]|(?:[A-Z]\.){1,3}[A-Z])\.$/u;

function joinInnerAbbreviations(units: string[]): string[] {
  const joined: string[] = [];
  for (const unit of units) {
    const previous = joined.at(-1);
    if (previous !== undefined && INNER_ABBREVIATION.test(previous.trimEnd())) joined[joined.length - 1] = previous + unit;
    else joined.push(unit);
  }
  return joined;
}

/** One segmenter for the life of the page: making one costs more than reading a summary with it, and a list of stories
 * asks for several per story. */
let sentences: InstanceType<SentenceSegmenter> | null = null;
/** The text's sentences, each with its trailing space. Uses the platform's sentence rules where present. */
export function sentenceUnits(text: string): string[] {
  const value = String(text ?? '');
  if (!value.trim()) return [];
  const Segmenter = (Intl as unknown as { Segmenter?: SentenceSegmenter }).Segmenter;
  if (Segmenter) return joinInnerAbbreviations([...(sentences ??= new Segmenter(undefined, { granularity: 'sentence' })).segment(value)].map(part => part.segment).filter(part => part.length > 0));
  return joinInnerAbbreviations(value.match(/[^.!?。！？]+(?:[.!?。！？]+["'”’)\]]*|$)\s*/gu) || [value]);
}

/** WordPress's feed footer ("The post X first appeared on Y.", and its own words for it in six languages), often after a
 * "[…]" cut marker. */
const FEED_FOOTER = /\s*(\[\s*(?:…|\.{3}|&#8230;|&hellip;)\s*\])?\s*(?:The post .{1,400}? (?:first appeared|appeared first) on|La entrada .{1,400}? (?:se publicó|aparece|apareció) primero en|O (?:post|conteúdo) .{1,400}? (?:apareceu|aparece) primeiro em|L[’']article .{1,400}? est apparu en premier sur|Der Beitrag .{1,400}? erschien zuerst auf|L[’']articolo .{1,400}? (?:proviene da|sembra essere il primo su)|Het bericht .{1,400}? verscheen eerst op) .{1,200}$/su;
/** A cut marker in square brackets at the end of a sentence unit: the publisher's text was cut at this place. */
const BRACKET_CUT = /\[\s*(?:…|\.{3}|&#8230;|&hellip;)\s*\]\s*$/u;

/** A feed summary without its publisher's footer. Where a cut marker came before the footer, the text keeps the marker
 * at its end, so wholeSentences drops the cut sentence. The stored source text is never changed by this. */
export function withoutFeedFooter(value: string | undefined): string {
  const text = String(value ?? '');
  return text.replace(FEED_FOOTER, (_footer, marker?: string) => marker ? ' […]' : '').trim();
}

/** Drops a cut final fragment: one that ends in an ellipsis, or (after complete sentences) one no sentence end closes.
 * A text that is one cut sentence becomes empty. A publisher's feed footer goes first (withoutFeedFooter). */
export function wholeSentences(value: string | undefined): string {
  const text = withoutFeedFooter(value);
  if (!text) return '';
  const cut = TRAILING_CUT.test(text);
  const units = sentenceUnits(text);
  // One short line after a cut ("Leer más", a footer in another language) belongs to the feed, not to the story: the cut
  // sentence before it goes with it (22 Dec 2026: a card ended in "programa de [...]").
  if (!cut && units.length > 1 && BRACKET_CUT.test(units.at(-2)!) && units.at(-1)!.length <= 300) return units.slice(0, -2).join('').trim();
  const last = (units.at(-1) || '').trim();
  if (!cut && (SENTENCE_END.test(last) || units.length === 1)) return text;
  const kept = units.slice(0, -1).join('').trim();
  return cut || kept ? kept : text;
}

/** The longest run of whole sentences within maxLength characters. A first sentence longer than the bound gives an
 * empty string: the caller shows nothing (or its own short field) rather than a cut sentence. */
export function sentencesWithin(value: string | undefined, maxLength: number): string {
  const text = wholeSentences(String(value ?? '').replace(/\s+/g, ' '));
  if (text.length <= maxLength) return text;
  let kept = '';
  for (const unit of sentenceUnits(text)) {
    if ((kept + unit).trimEnd().length > maxLength) break;
    kept += unit;
  }
  return kept.trim();
}

/** A card's summary: whole sentences within maxLength, or the whole first sentence when it alone is longer. Some feeds
 * send the full article as the summary; a card that printed it all stretched its row (19 Dec 2026). */
export function leadSentences(value: string | undefined, maxLength: number): string {
  return sentencesWithin(value, maxLength) || (sentenceUnits(wholeSentences(String(value ?? '').replace(/\s+/g, ' ')))[0] || '').trim();
}

/** A title from a longer text, such as a chat's first question: whole sentences within maxLength; when the first sentence
 * is longer, whole clauses (each ending at , ; : or a dash); only when one clause is longer still, whole words. Nothing
 * is cut inside a word and no ellipsis is added (owner, 4 Dec 2026). */
export function titleWithin(value: string | undefined, maxLength: number): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= maxLength) return text;
  const sentences = sentencesWithin(text, maxLength);
  if (sentences) return sentences;
  // A clause ends at a mark followed by a space, so "https:" or "3,000" is not a clause end.
  let kept = '';
  for (const clause of text.split(/(?<=[,;:—–])\s+/u)) {
    const next = kept ? `${kept} ${clause}` : clause;
    if (next.length > maxLength) break;
    kept = next;
  }
  kept = kept.replace(/[,;:—–]$/u, '').trim();
  if (kept) return kept;
  const first = wordLines(text, maxLength)[0] ?? '';
  // One word longer than the whole title (a pasted link): the bound wins.
  return first.length <= maxLength ? first : first.slice(0, maxLength);
}

/** Web-result titles that research runs stored before 12 Dec 2026 were cut at 240 characters, often inside a word. Such a
 * title shows its whole sentences (or whole words); a title of another length, or one that ends a sentence, is unchanged. */
export function wholeWebTitle(title: string | undefined): string {
  const text = String(title ?? '');
  return text.length === 240 && !SENTENCE_END.test(text.trim()) ? titleWithin(text, 239) : text;
}
