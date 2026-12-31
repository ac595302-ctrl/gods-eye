import { CHOICE_FIELDS, NUMBER_FIELDS, tidyGroups, type ChoiceField, type NumberField, type NumberRule, type RuleGroup, type ScreenRule } from './screenRules';

/** Reads plain words into the rules of a screen, on this computer and at once. It reads numbers with their written units
 * only, says which words it could not read, and never guesses a rule for them. No model takes part. */
export interface ScreenWordsResult { groups: RuleGroup[]; place?: string; signal?: string; /** Words that became no rule. */ unread: string[] }

const NUMBER = String.raw`[−-]?\$?\s?\d[\d,]*(?:\.\d+)?\s?(?:%|percent|thousand|million|billion|trillion|[kmbt]n?\b|times\b|x\b)?`;
const FIELD_WORDS: Array<[NumberField, string]> = [
  ['forwardPe', String.raw`(?:forward|future|expected) (?:p\/e|pe|price to earnings)(?: ratio)?`], ['pe', String.raw`(?:trailing )?(?:p\/e|pe|price to earnings|price-to-earnings)(?: ratio)?`],
  ['priceToBook', String.raw`(?:p\/b|pb|price to book|price-to-book)(?: ratio)?`], ['dividendYield', String.raw`(?:dividend yields?|dividends?|yields?|yielding)`],
  ['marketCap', String.raw`(?:market (?:cap|value|capitali[sz]ation)|company (?:value|size)|market size|worth|valued|value)`],
  ['relativeVolume', String.raw`(?:relative volume|volume against usual|times (?:its )?(?:usual|average|normal) volume)`], ['avgVolume', String.raw`(?:average (?:daily )?volume|usual volume)`], ['volume', String.raw`(?:daily volume|volume|shares traded)`],
  ['shortFloat', String.raw`(?:short (?:float|interest|share)(?: of (?:the )?float)?|sold short|shorted)`], ['targetUpside', String.raw`(?:(?:analyst |price )?target(?:s)?(?: upside)?|(?:analyst )?upside)`],
  ['analystRating', String.raw`(?:analyst ratings?|ratings?)`], ['institutions', String.raw`(?:held by (?:institutions|funds)|institutional (?:ownership|holders|holding)|institutions)`], ['insiders', String.raw`(?:held by insiders|insider (?:ownership|holding)|insiders)`],
  ['belowHigh', String.raw`(?:(?:below|under|from|off) (?:its |the |their )?(?:52[- ]week|year(?:ly)?|one-year) high)`], ['aboveLow', String.raw`(?:(?:above|over|from|off) (?:its |the |their )?(?:52[- ]week|year(?:ly)?|one-year) low)`],
  ['vs50', String.raw`(?:(?:above|over) (?:its |the |their )?50[- ]day(?: (?:moving )?average| ma)?)`], ['vs200', String.raw`(?:(?:above|over) (?:its |the |their )?200[- ]day(?: (?:moving )?average| ma)?)`],
  ['change', String.raw`(?:change(?: today)?|today'?s? (?:change|move)|move today|daily (?:change|move)|up today|today)`], ['price', String.raw`(?:share price|stock price|price|shares? cost|trading|priced|costing)`],
];
const LOW_OPEN = String.raw`(?:above|over|more than|greater than|higher than|bigger than|larger than|exceeding|>)`, LOW_SHUT = String.raw`(?:at least|no less than|not less than|minimum(?: of)?|min|from|>=|≥)`;
const HIGH_OPEN = String.raw`(?:below|under|less than|lower than|smaller than|cheaper than|fewer than|<)`, HIGH_SHUT = String.raw`(?:at most|up to|no more than|not more than|maximum(?: of)?|max|<=|≤)`;
const JOIN = String.raw`(?:\s+(?:is|are|of|at|that is|that are|a|an|the|has|have|between|with|=|:))*\s*`;
type Bound = { min?: number; max?: number; minOpen?: true; maxOpen?: true };

const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, tn: 1e12, trillion: 1e12 };
/** A written number for one field, or null when its written unit does not belong to that field. */
function readNumber(text: string, field: NumberField): number | null {
  const match = /^([−-]?)(\$?)\s?(\d[\d,]*(?:\.\d+)?)\s?(%|percent|thousand|million|billion|trillion|[kmbt]n?|times|x)?$/i.exec(text.trim());
  if (!match) return null;
  const [, sign, dollar, digits, rawUnit] = match, unit = (rawUnit || '').toLowerCase(), kind = NUMBER_FIELDS[field].unit, scale = SCALE[unit];
  if (dollar && kind !== 'money') return null;
  if ((unit === '%' || unit === 'percent') !== (kind === 'percent') && unit && kind !== 'percent') return null;
  if (kind === 'percent' && unit && unit !== '%' && unit !== 'percent') return null;
  if (scale && kind !== 'money' && kind !== 'count') return null;
  if ((unit === 'times' || unit === 'x') && kind !== 'times') return null;
  // A company value or a volume without a size word ("value above 2") says nothing certain.
  if (field === 'marketCap' && !scale && Number(digits.replace(/,/g, '')) < 1e6) return null;
  const value = Number(digits.replace(/,/g, '')) * (scale || 1);
  return Number.isFinite(value) ? (sign ? -value : value) : null;
}

const CHOICE_WORDS: Array<[ChoiceField, string, string]> = [
  ['industry', 'biotechnology', 'biotech(?:nology|s)?'], ['industry', 'semiconductors', 'semiconductors?|chip ?makers?|chips?'], ['industry', 'cybersecurity', 'cyber ?security|cyber-security'], ['industry', 'ai-infrastructure', 'ai infrastructure|ai infra|data ?cent(?:er|re)s?'],
  ['industry', 'software', 'software|saas'], ['industry', 'banks', 'banks?|banking'], ['industry', 'oil-gas', 'oil and gas|oil (?:&|n) gas|oil'], ['industry', 'retail', 'retail(?:ers?)?'], ['industry', 'auto', 'autos?|car ?makers?|cars|automakers?'],
  ['industry', 'pharmaceuticals', 'pharma(?:ceuticals?)?|drug ?makers?|medicines?'], ['sector', 'technology', 'technology|tech'], ['sector', 'healthcare', 'health ?care|health'], ['sector', 'financial', 'financials?|finance'],
  ['sector', 'consumer-cyclical', 'consumer cyclicals?|consumer discretionary'], ['sector', 'consumer-defensive', 'consumer defensives?|consumer staples|staples'], ['sector', 'energy', 'energy'], ['sector', 'industrials', 'industrials?'],
  ['sector', 'communication-services', 'communications?(?: services)?|media|telecoms?'], ['sector', 'basic-materials', 'basic materials|materials|mining'], ['sector', 'real-estate', 'real estate|property|reits?'], ['sector', 'utilities', 'utilit(?:y|ies)'],
  ['exchange', 'nasdaq', 'nasdaq'], ['exchange', 'amex', 'amex|nyse american'], ['exchange', 'nyse', 'nyse|new york stock exchange'],
];
const PHRASES: Array<[string, ScreenRule[] | { signal: string } | { place: string }]> = [
  ['golden cross', [{ field: 'avg50vs200', min: 0, minOpen: true }, { field: 'vs50', min: 0 }]],
  ['over ?sold', { signal: 'oversold' }], ['over ?bought', { signal: 'overbought' }],
  ['(?:near|close to|at) (?:its |their |the )?(?:52[- ]week|year(?:ly)?|one-year) highs?', [{ field: 'belowHigh', min: -8, max: 8 }]], ['(?:near|close to|at) (?:its |their |the )?(?:52[- ]week|year(?:ly)?|one-year) lows?', [{ field: 'aboveLow', max: 12 }]],
  ['(?:above|over) (?:its |their |the )?50[- ]day(?: (?:moving )?average| ma)?', [{ field: 'vs50', min: 0 }]], ['(?:below|under) (?:its |their |the )?50[- ]day(?: (?:moving )?average| ma)?', [{ field: 'vs50', max: 0, maxOpen: true }]],
  ['(?:above|over) (?:its |their |the )?200[- ]day(?: (?:moving )?average| ma)?', [{ field: 'vs200', min: 0 }]], ['(?:below|under) (?:its |their |the )?200[- ]day(?: (?:moving )?average| ma)?', [{ field: 'vs200', max: 0, maxOpen: true }]],
  ['(?:pays?|paying|with) no dividends?|no dividends?|without (?:a )?dividends?|do(?:es)? not pay (?:a )?dividends?', [{ field: 'dividendYield', max: 0 }]],
  ['(?:high|large|big|good|strong) (?:dividends?|yields?)|high[- ]yield(?:ing)?|dividend income', [{ field: 'dividendYield', min: 4 }]],
  ['(?:that )?(?:pays?|paying|gives?) (?:a |good )?dividends?|dividend (?:stocks?|payers?|companies)|with (?:a )?dividends?|dividends?', [{ field: 'dividendYield', min: 0, minOpen: true }]],
  ['(?:strong|deep) value|undervalued|under-valued|cheap(?:ly valued)?|low[- ]priced|low valuations?|low (?:p\\/e|pe)|good value|value (?:stocks?|companies)', [{ field: 'pe', max: 15, maxOpen: true }]],
  ['low (?:p\\/b|pb|price to book)', [{ field: 'priceToBook', max: 2 }]],
  ['profitable|not (?:losing money|loss[- ]making)|(?:that )?(?:makes?|making) (?:a )?(?:profit|money)', [{ field: 'pe', min: 0, minOpen: true }]],
  ['(?:mega|giant|very large|huge)[- ]?(?:caps?)?', [{ field: 'marketCap', min: 2e11 }]], ['(?:large|big)(?:[- ]?caps?)?', [{ field: 'marketCap', min: 1e10 }]], ['mid(?:dle)?(?:[- ]?(?:sized?|caps?))?', [{ field: 'marketCap', min: 2e9, max: 1e10, maxOpen: true }]],
  ['micro[- ]?caps?|very small|tiny', [{ field: 'marketCap', max: 3e8, maxOpen: true }]], ['small(?:er)?(?:[- ]?caps?)?', [{ field: 'marketCap', min: 3e8, max: 2e9, maxOpen: true }]],
  ['most (?:active|traded)', { place: 'most_actives' }], ['(?:up|rising|green|gaining|higher|climbing) today|gainers|risers', [{ field: 'change', min: 0, minOpen: true }]], ['(?:down|falling|red|losing|lower|dropping) today|losers|fallers', [{ field: 'change', max: 0, maxOpen: true }]],
  ['(?:unusual|heavy|high|strong) volume|unusually active', [{ field: 'relativeVolume', min: 1.5 }]], ['(?:short[- ]squeezes?|heavily shorted|(?:high|large) short (?:float|interest)|most shorted)(?: candidates?)?', [{ field: 'shortFloat', min: 8 }]],
  ['(?:strong |high |big |good )?(?:analyst )?upside', [{ field: 'targetUpside', min: 10 }]], ['strong[- ]buy(?:s)?(?: rated| rating)?', [{ field: 'analystRating', max: 1.8 }]], ['buy[- ](?:rated|ratings?)|rated buy|analysts (?:like|say buy)|liked by analysts', [{ field: 'analystRating', max: 2.5 }]],
  ['penny (?:stocks?|shares)', [{ field: 'price', max: 5, maxOpen: true }]],
];
/** Joining words, and words that only name what a screen always returns. */
const QUIET = new Set(('a an the and or but also plus then so of in on at by to for from with that which who whose have has had is are be been being its their it they them i me my we us show find get give list want need please some any all only just very more most than as '
  + 'company companies stock stocks share shares ticker tickers name names business businesses firm firms equities equity us u.s. american market markets sector sectors industry industries listed trading trade traded currently now where between per each not no except excluding without').split(' '));

export function readScreenWords(input: string): ScreenWordsResult {
  let text = ` ${input.toLowerCase().replace(/[“”"()[\]{}]/g, ' ').replace(/[;\n]+/g, ' , ').replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/\s+/g, ' ')} `;
  const read: ScreenRule[][] = [], result: ScreenWordsResult = { groups: [], unread: [] };
  const put = (rules: ScreenRule[]) => ` ⟦${read.push(rules) - 1}⟧ `;
  const bounded = (field: NumberField, bound: Bound): string | null => bound.min !== undefined && bound.max !== undefined && bound.min > bound.max ? null : put([{ field, ...bound } as NumberRule]);
  const swap = (pattern: string, build: (groups: string[]) => string | null) => { text = text.replace(new RegExp(String.raw`(?<![\w⟦])(?:${pattern})(?![\w⟧])`, 'g'), (...found) => build(found.slice(1, -2) as string[]) ?? String(found[0])); };
  const one = (field: NumberField, raw: string, side: 'min' | 'max', open: boolean) => { const value = readNumber(raw, field); return value === null ? null : bounded(field, side === 'min' ? { min: value, ...(open ? { minOpen: true as const } : {}) } : { max: value, ...(open ? { maxOpen: true as const } : {}) }); };

  // "up 3% today", "down more than 5% today".
  swap(`(up|down)\\s*(more than|over|at least)?\\s*(${NUMBER})(?: or more)?(?: today)?`, ([way, compare, raw]) => {
    const value = readNumber(raw, 'change'); if (value === null || value < 0) return null;
    const open = compare === 'more than' || compare === 'over';
    return put([way === 'up' ? { field: 'change', min: value, ...(open ? { minOpen: true as const } : {}) } : { field: 'change', max: -value, ...(open ? { maxOpen: true as const } : {}) }]);
  });
  swap(`volume${JOIN}(at least|over|above|more than)?\\s*(\\d+(?:\\.\\d+)?)\\s?(?:x|times) (?:its |the )?(?:usual|average|normal)(?: volume)?`, ([compare, raw]) => bounded('relativeVolume', { min: Number(raw), ...(compare && compare !== 'at least' ? { minOpen: true as const } : {}) }));
  // 1. A field with its numbers, field first ("P/E below 15") and then number first ("over 4% yield", "20% below its 52-week high").
  for (const [field, words] of FIELD_WORDS) {
    const name = `(?:${words})`;
    swap(`${name}${JOIN}(?:from\\s+)?(${NUMBER})\\s*(?:to|and|-|–)\\s*(${NUMBER})`, ([low, high]) => {
      // "2 to 5%" and "$2 to 5 billion": the unit written once belongs to both numbers.
      const unit = /(%|percent|thousand|million|billion|trillion|[kmbt]n?)$/.exec(high.trim())?.[0] || '', from = readNumber(/[a-z%]$/.test(low.trim()) ? low : `${low.trim()}${unit && (' ' + unit)}`, field), to = readNumber(high, field);
      return from === null || to === null ? null : bounded(field, { min: from, max: to });
    });
    for (const [side, open, words2] of [['min', true, LOW_OPEN], ['min', false, LOW_SHUT], ['max', true, HIGH_OPEN], ['max', false, HIGH_SHUT]] as const) {
      swap(`${name}${JOIN}${words2}\\s*(${NUMBER})`, ([raw]) => one(field, raw, side, open));
      swap(`${words2}\\s*(${NUMBER})${JOIN}${name}`, ([raw]) => one(field, raw, side, open));
    }
    for (const [side, after] of [['min', String.raw`(?:or (?:more|higher|above|over|greater)|and (?:up|above|over|more)|\+|plus)`], ['max', String.raw`(?:or (?:less|lower|below|under|fewer)|and (?:below|under|less))`]] as const) {
      swap(`${name}${JOIN}(${NUMBER})\\s*${after}`, ([raw]) => one(field, raw, side, false));
      swap(`(${NUMBER})\\s*${after}${JOIN}${name}`, ([raw]) => one(field, raw, side, false));
    }
    if (['targetUpside', 'dividendYield'].includes(field)) swap(`(?:a |an )?(${NUMBER})\\s*${name}`, ([raw]) => one(field, raw, 'min', false));
    if (['belowHigh', 'aboveLow', 'vs50', 'vs200'].includes(field)) {
      swap(`within\\s*(${NUMBER})\\s*(?:of|from)\\s*(?:its |the |their )?(?:52[- ]week|year(?:ly)?|one-year) ${field === 'aboveLow' ? 'lows?' : 'highs?'}`, ([raw]) => {
        if (field === 'vs50' || field === 'vs200') return null;
        const value = readNumber(raw, field); return value === null ? null : put([field === 'belowHigh' ? { field, min: -value, max: value } : { field, max: value }]);
      });
      swap(`(${NUMBER})\\s*(?:or more )?${name}`, ([raw]) => one(field, raw, 'min', false));
    }
  }
  // A bare amount of dollars is a price; with a size word it is the value of the company.
  swap(String.raw`between\s+(\$\s?\d[\d,]*(?:\.\d+)?)\s+and\s+(\$?\s?\d[\d,]*(?:\.\d+)?)(?!\s?(?:[mbt]|million|billion|trillion))`, ([low, high]) => { const from = readNumber(low, 'price'), to = readNumber(high, 'price'); return from === null || to === null ? null : bounded('price', { min: from, max: to }); });
  for (const [side, open, words] of [['min', true, LOW_OPEN], ['min', false, LOW_SHUT], ['max', true, HIGH_OPEN], ['max', false, HIGH_SHUT]] as const) {
    swap(`${words}\\s*(\\$\\s?\\d[\\d,]*(?:\\.\\d+)?\\s?(?:million|billion|trillion|[mbt]n?\\b)?)`, ([raw]) => one(/[a-z]/.test(raw) ? 'marketCap' : 'price', raw, side, open));
  }
  // 2. Words without a number that have one settled meaning here; each one shows as a rule the person can change.
  for (const [words, meaning] of PHRASES) swap(words, () => {
    if (Array.isArray(meaning)) return put(meaning);
    if ('signal' in meaning) result.signal = meaning.signal; else result.place = meaning.place;
    return ' ';
  });
  for (const [field, is, words] of CHOICE_WORDS) swap(words, () => put([{ field, is }]));

  // 3. "not X", "except X and Y" make a "none of" group; "X or Y" makes an "any of" group; the rest must all hold.
  const written = [...text.matchAll(/⟦(\d+)⟧/g)].map((match) => Number(match[1]));
  const mark = String.raw`⟦(\d+)⟧`, filler = String.raw`(?:(?:stocks?|companies|company|shares|sectors?|industry|industries|names|caps?|the|a|an|is|are|be|in|any|rated)\s+)*`, used = new Set<number>(), none: ScreenRule[] = [];
  text = text.replace(new RegExp(String.raw`\b(?:not|no|except(?: for)?|excluding|without|exclude|avoid|skip|but not)\s+${filler}((?:${mark}\s*(?:,|or|and|nor|/)?\s*${filler})+)`, 'g'), (whole, list: string) => {
    // "not energy and P/E below 15": only plain names chain after "and"; a rule with a number ends the list.
    const ids = [...list.matchAll(/⟦(\d+)⟧/g)].map((match) => Number(match[1])), taken = ids.filter((id, index) => index === 0 || ids.slice(0, index + 1).every((item) => read[item].every((rule) => Object.hasOwn(CHOICE_FIELDS, rule.field))));
    for (const id of taken) { used.add(id); none.push(...read[id]); }
    return ' ' + ids.filter((id) => !taken.includes(id)).map((id) => `⟦${id}⟧`).join(' ') + ' ';
  });
  const any: RuleGroup[] = [];
  text = text.replace(new RegExp(String.raw`(?:${mark}\s*${filler}(?:,\s*)?(?:or|/)\s*(?:either\s+)?${filler})+${mark}`, 'g'), (list) => {
    const ids = [...list.matchAll(/⟦(\d+)⟧/g)].map((match) => Number(match[1]));
    ids.forEach((id) => used.add(id)); any.push({ match: 'any', rules: ids.flatMap((id) => read[id]) }); return ' ';
  });
  const all = sameFieldJoined(read.flatMap((rules, id) => used.has(id) ? [] : rules)), order = written.flatMap((id) => read[id].map((rule) => rule.field));
  // The rules stand in the order in which the person wrote them.
  all.sort((left, right) => order.indexOf(left.field) - order.indexOf(right.field));
  result.groups = tidyGroups([{ match: 'all', rules: all }, ...any, { match: 'none', rules: none }]);
  // 4. What is left and means something is said back, as written.
  const left = text.replace(/⟦\d+⟧/g, ' , ').split(/\s*,\s*/).map((part) => part.split(/\s+/).filter((word) => word && /[a-z0-9]/.test(word) && !QUIET.has(word.replace(/^[^\w]+|[^\w]+$/g, ''))).join(' ')).filter(Boolean);
  result.unread = [...new Set(left)].slice(0, 6);
  return result;
}
/** "cheap" and "P/E below 10" both speak about P/E: the written number wins over the settled meaning of a word. A lower
 * and an upper bound written apart ("price above $5 and price below $50") become one rule. */
function sameFieldJoined(rules: ScreenRule[]): ScreenRule[] {
  const out: ScreenRule[] = [];
  for (const rule of rules) {
    const index = Object.hasOwn(CHOICE_FIELDS, rule.field) ? -1 : out.findIndex((item) => item.field === rule.field);
    if (index < 0) { out.push(rule); continue; }
    const first = out[index] as NumberRule, next = rule as NumberRule;
    const low = first.min !== undefined ? first : next, high = first.max !== undefined ? first : next;
    out[index] = { field: first.field, ...(low.min !== undefined ? { min: low.min, ...(low.minOpen ? { minOpen: true as const } : {}) } : {}), ...(high.max !== undefined ? { max: high.max, ...(high.maxOpen ? { maxOpen: true as const } : {}) } : {}) };
  }
  return out;
}
