/** The rules of a stock screen: one table of fields with their declared units, one strict test and one set of words, used
 * by the server that runs a screen, by the screen alerts and by the Screener itself.
 *
 * A screen is a list of groups and every group must hold. Inside a group the rules are joined as `all` (and), `any`
 * (or) or `none` (not). A value that the source did not give is unknown: an unknown value never passes a rule, and it
 * never proves a "none of" rule either. Nothing here reads a unit from the size of a number; each field declares it. */

export type ScreenUnit = 'money' | 'percent' | 'times' | 'count' | 'rating';
export type NumberField = 'price' | 'change' | 'belowHigh' | 'aboveLow' | 'range' | 'vs50' | 'vs200' | 'avg50vs200' | 'marketCap' | 'pe' | 'forwardPe' | 'priceToBook'
  | 'dividendYield' | 'volume' | 'avgVolume' | 'relativeVolume' | 'shortFloat' | 'analystRating' | 'targetUpside' | 'institutions' | 'insiders';
export type ChoiceField = 'sector' | 'industry' | 'exchange';
export type ScreenNumbers = Partial<Record<NumberField, number>>;

interface FieldSpec {
  /** The name in menus and column heads. */
  label: string;
  /** The name inside a rule: "P/E below 15". */
  word: string;
  unit: ScreenUnit;
  group: 'Price' | 'Value' | 'Trading' | 'Analysts and owners';
  /** Read per company after the first pass, for a bounded number of companies. */
  late?: true;
  help?: string;
}
export const NUMBER_FIELDS: Record<NumberField, FieldSpec> = {
  price: { label: 'Price', word: 'Price', unit: 'money', group: 'Price' },
  change: { label: 'Today', word: 'Today', unit: 'percent', group: 'Price', help: 'The change since the previous close' },
  belowHigh: { label: 'Below 52-week high', word: 'Below its 52-week high by', unit: 'percent', group: 'Price', help: 'How far the price is under its highest price of the year' },
  aboveLow: { label: 'Above 52-week low', word: 'Above its 52-week low by', unit: 'percent', group: 'Price', help: 'How far the price is over its lowest price of the year' },
  range: { label: '52 weeks', word: 'Place in its 52-week range', unit: 'percent', group: 'Price', help: '0% is the lowest price of the year and 100% is the highest' },
  vs50: { label: 'Against 50-day average', word: 'Against its 50-day average', unit: 'percent', group: 'Price' },
  vs200: { label: 'Against 200-day average', word: 'Against its 200-day average', unit: 'percent', group: 'Price' },
  avg50vs200: { label: '50-day against 200-day average', word: '50-day average against the 200-day', unit: 'percent', group: 'Price' },
  marketCap: { label: 'Company value', word: 'Value', unit: 'money', group: 'Value', help: 'The price of all its shares' },
  pe: { label: 'P/E', word: 'P/E', unit: 'times', group: 'Value', help: 'Price divided by the last year of profit for each share. A company with a loss has none.' },
  forwardPe: { label: 'Forward P/E', word: 'Forward P/E', unit: 'times', group: 'Value', help: 'Price divided by the profit that analysts expect' },
  priceToBook: { label: 'Price to book', word: 'Price to book', unit: 'times', group: 'Value' },
  dividendYield: { label: 'Dividend', word: 'Dividend', unit: 'percent', group: 'Value', help: 'A year of dividends as a share of the price' },
  volume: { label: 'Volume', word: 'Volume', unit: 'count', group: 'Trading', help: 'Shares traded in the day' },
  avgVolume: { label: 'Average volume', word: 'Average volume', unit: 'count', group: 'Trading', help: 'Shares traded in a usual day of the last three months' },
  relativeVolume: { label: 'Volume against usual', word: 'Volume against usual', unit: 'times', group: 'Trading', help: 'The volume of the day divided by the average volume' },
  shortFloat: { label: 'Sold short', word: 'Sold short', unit: 'percent', group: 'Trading', late: true, help: 'Shares sold short as a share of the shares that trade' },
  analystRating: { label: 'Analyst rating', word: 'Analyst rating', unit: 'rating', group: 'Analysts and owners', late: true, help: '1 is strong buy and 5 is sell' },
  targetUpside: { label: 'Analyst target', word: 'Analyst target above the price by', unit: 'percent', group: 'Analysts and owners', late: true, help: 'The average target against the price' },
  institutions: { label: 'Held by institutions', word: 'Held by institutions', unit: 'percent', group: 'Analysts and owners', late: true },
  insiders: { label: 'Held by insiders', word: 'Held by insiders', unit: 'percent', group: 'Analysts and owners', late: true },
};
export const NUMBER_FIELD_IDS = Object.keys(NUMBER_FIELDS) as NumberField[];
export const LATE_FIELDS: ReadonlySet<string> = new Set(NUMBER_FIELD_IDS.filter((field) => NUMBER_FIELDS[field].late));

type Choices = Record<string, string>;
export const CHOICE_FIELDS: Record<ChoiceField, { label: string; choices: Choices }> = {
  sector: { label: 'Sector', choices: { technology: 'Technology', healthcare: 'Healthcare', financial: 'Financial', 'consumer-cyclical': 'Consumer cyclical', 'consumer-defensive': 'Consumer defensive', energy: 'Energy',
    industrials: 'Industrials', 'communication-services': 'Communication services', 'basic-materials': 'Basic materials', 'real-estate': 'Real estate', utilities: 'Utilities' } },
  industry: { label: 'Industry', choices: { biotechnology: 'Biotechnology', semiconductors: 'Semiconductors', software: 'Software', cybersecurity: 'Cybersecurity', 'ai-infrastructure': 'AI infrastructure', banks: 'Banks',
    'oil-gas': 'Oil and gas', retail: 'Retail', auto: 'Cars', pharmaceuticals: 'Medicines' } },
  exchange: { label: 'Exchange', choices: { nasdaq: 'Nasdaq', nyse: 'NYSE', amex: 'NYSE American' } },
};
/** Where a screen looks: the lists that the source publishes. */
export const SCREEN_PLACES: Choices = { broad: 'The wide market', most_actives: 'Most traded today', day_gainers: 'Biggest risers today', day_losers: 'Biggest fallers today', growth_technology_stocks: 'Growing technology',
  undervalued_large_caps: 'Low-priced large companies', undervalued_growth_stocks: 'Low-priced growing companies', aggressive_small_caps: 'Fast small companies', small_cap_gainers: 'Small risers today',
  most_shorted_stocks: 'Most sold short', portfolio_anchors: 'Steady large funds' };
/** Two ready-made signals that are more than one number; the server tests them. */
export const SCREEN_SIGNALS: Choices = { oversold: 'Looks oversold', overbought: 'Looks overbought' };
export const SCREEN_SIGNAL_HELP: Choices = { oversold: 'Within 15% of the 52-week low, or falling under the 50-day average', overbought: 'Within 8% of the 52-week high, or up more than 2% over the 50-day average' };

export type NumberRule = { field: NumberField; min?: number; max?: number; minOpen?: true; maxOpen?: true };
export type ChoiceRule = { field: ChoiceField; is: string };
export type ScreenRule = NumberRule | ChoiceRule;
export type GroupMatch = 'all' | 'any' | 'none';
export type RuleGroup = { match: GroupMatch; rules: ScreenRule[] };
export type ScreenRules = { version: 1; groups: RuleGroup[] };
export const MAX_GROUPS = 6, MAX_RULES = 24;

export const isNumberRule = (rule: ScreenRule): rule is NumberRule => Object.hasOwn(NUMBER_FIELDS, rule.field);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Reads rules that came from outside (a request, a saved screen). An unknown field or a broken bound is an error: to
 * drop it would widen the screen without a word. */
export function readScreenRules(value: unknown): ScreenRules | undefined {
  if (value === undefined || value === null) return undefined;
  const fail = (message: string) => Object.assign(Error(message), { statusCode: 400 });
  const groups = (value as { groups?: unknown }).groups;
  if (typeof value !== 'object' || !Array.isArray(groups) || groups.length > MAX_GROUPS) throw fail('The rules of this screen could not be read.');
  let count = 0;
  const read = groups.map((raw): RuleGroup => {
    const { match, rules } = (raw || {}) as { match?: unknown; rules?: unknown };
    if (!['all', 'any', 'none'].includes(match as string) || !Array.isArray(rules)) throw fail('A group of rules could not be read.');
    return { match: match as GroupMatch, rules: rules.map((item): ScreenRule => {
      const rule = (item || {}) as Record<string, unknown>;
      if (++count > MAX_RULES) throw fail(`A screen holds ${MAX_RULES} rules at most.`);
      if (typeof rule.field === 'string' && Object.hasOwn(CHOICE_FIELDS, rule.field)) {
        const field = rule.field as ChoiceField;
        if (typeof rule.is !== 'string' || !Object.hasOwn(CHOICE_FIELDS[field].choices, rule.is)) throw fail(`This choice of ${CHOICE_FIELDS[field].label.toLowerCase()} is not known.`);
        return { field, is: rule.is };
      }
      if (typeof rule.field !== 'string' || !Object.hasOwn(NUMBER_FIELDS, rule.field)) throw fail('A rule names a field that this desk does not have.');
      const low = rule.min !== undefined, high = rule.max !== undefined;
      if ((!low && !high) || (low && !finite(rule.min)) || (high && !finite(rule.max))) throw fail(`The numbers of the rule “${NUMBER_FIELDS[rule.field as NumberField].label}” could not be read.`);
      return { field: rule.field as NumberField, ...(low ? { min: rule.min as number } : {}), ...(high ? { max: rule.max as number } : {}), ...(low && rule.minOpen === true ? { minOpen: true as const } : {}), ...(high && rule.maxOpen === true ? { maxOpen: true as const } : {}) };
    }) };
  }).filter((group) => group.rules.length);
  return groups.length && read.length ? { version: 1, groups: read } : undefined;
}

// ---- Values -------------------------------------------------------------------------------------------------------
export interface ScreenSource {
  quote: { c: number };
  /** As the source gave them; absent when it did not. */
  dayChangePct?: number; dayVolume?: number;
  avgVolume?: number; marketCap?: number; pe?: number; forwardPe?: number; priceToBook?: number; dividendYield?: number;
  fiftyDayAverage?: number; twoHundredDayAverage?: number; fiftyTwoWeekHigh?: number; fiftyTwoWeekLow?: number;
  analystRating?: number; targetUpsidePct?: number; institutionalOwnershipPct?: number; insiderOwnershipPct?: number; shortFloatPct?: number;
}
const positive = (value: number | undefined) => finite(value) && value > 0 ? value : undefined;
const against = (value: number | undefined, base: number | undefined) => finite(value) && finite(base) && base > 0 ? (value - base) / base * 100 : undefined;

/** Every number a rule, a column or the picture can use. A value that the source did not give is absent. P/E, forward
 * P/E and price to book exist only above zero: a loss has no P/E, and it must not read as a low one. */
export function screenNumbers(row: ScreenSource): ScreenNumbers {
  const price = positive(row.quote?.c), high = positive(row.fiftyTwoWeekHigh), low = positive(row.fiftyTwoWeekLow), change = against(price, high);
  const values: Record<NumberField, number | undefined> = {
    price, change: row.dayChangePct, belowHigh: change === undefined ? undefined : change === 0 ? 0 : -change, aboveLow: against(price, low),
    // A price past the year's kept high or low is the new high or low: the place never leaves 0 to 100.
    range: price !== undefined && high !== undefined && low !== undefined && high > low ? Math.min(100, Math.max(0, (price - low) / (high - low) * 100)) : undefined,
    vs50: against(price, row.fiftyDayAverage), vs200: against(price, row.twoHundredDayAverage), avg50vs200: against(row.fiftyDayAverage, row.twoHundredDayAverage),
    marketCap: positive(row.marketCap), pe: positive(row.pe), forwardPe: positive(row.forwardPe), priceToBook: positive(row.priceToBook),
    dividendYield: finite(row.dividendYield) && row.dividendYield >= 0 ? row.dividendYield : undefined,
    volume: row.dayVolume, avgVolume: row.avgVolume, relativeVolume: finite(row.dayVolume) && positive(row.avgVolume) ? row.dayVolume / row.avgVolume! : undefined,
    shortFloat: row.shortFloatPct, analystRating: positive(row.analystRating), targetUpside: row.targetUpsidePct, institutions: row.institutionalOwnershipPct, insiders: row.insiderOwnershipPct,
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => finite(value))) as ScreenNumbers;
}

// ---- The strict test ----------------------------------------------------------------------------------------------
/** true and false are facts; undefined means that the source did not give the value. */
export type Verdict = boolean | undefined;
export interface ScreenRow { numbers: ScreenNumbers; choice(field: ChoiceField, value: string): Verdict }

export function testNumber(rule: NumberRule, value: number | undefined): Verdict {
  if (!finite(value)) return undefined;
  return (rule.min === undefined || (rule.minOpen ? value > rule.min : value >= rule.min)) && (rule.max === undefined || (rule.maxOpen ? value < rule.max : value <= rule.max));
}
export const testRule = (rule: ScreenRule, row: ScreenRow): Verdict => isNumberRule(rule) ? testNumber(rule, row.numbers[rule.field]) : row.choice(rule.field, rule.is);

/** `fits` only when every rule is known to hold; `unknown` when no known value breaks the group but one is missing. */
export function testGroup(group: RuleGroup, row: ScreenRow, pending?: (rule: ScreenRule) => boolean): Verdict {
  // A rule whose value is read later cannot break the group yet.
  const verdicts = group.rules.filter((rule) => group.match === 'any' || !pending?.(rule)).map((rule) => pending?.(rule) ? true : testRule(rule, row));
  if (group.match === 'any') return verdicts.includes(true) ? true : verdicts.includes(undefined) ? undefined : false;
  const broken = group.match === 'none';
  return verdicts.includes(broken) ? false : verdicts.includes(undefined) ? undefined : true;
}
export function testScreen(rules: ScreenRules | undefined, row: ScreenRow, pending?: (rule: ScreenRule) => boolean): Verdict {
  const verdicts = (rules?.groups || []).map((group) => testGroup(group, row, pending));
  return verdicts.includes(false) ? false : verdicts.includes(undefined) ? undefined : true;
}
export const lateRule = (rule: ScreenRule) => LATE_FIELDS.has(rule.field);
export const usesLateFields = (rules: ScreenRules | undefined) => Boolean(rules?.groups.some((group) => group.rules.some(lateRule)));

// ---- Words --------------------------------------------------------------------------------------------------------
const trim = (value: number, digits: number) => String(Number(value.toFixed(digits)));
export function shortCount(value: number) {
  const size = Math.abs(value);
  for (const [unit, suffix] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) if (size >= unit) return trim(value / unit, size / unit >= 100 ? 0 : size / unit >= 10 ? 1 : 2) + suffix;
  return trim(value, 2);
}
/** A rule's own number, whole: "$2B", "4%", "1.5 times". */
export function ruleNumber(field: NumberField, value: number) {
  const unit = NUMBER_FIELDS[field].unit;
  if (unit === 'money') { const text = field === 'marketCap' ? shortCount(Math.abs(value)) : trim(Math.abs(value), 4); return `${value < 0 ? '−' : ''}$${text}`; }
  if (unit === 'percent') return `${value < 0 ? '−' : ''}${trim(Math.abs(value), 2)}%`;
  if (unit === 'count') return shortCount(value);
  if (field === 'relativeVolume') return `${trim(value, 2)} times`;
  return trim(value, 2);
}
const SPECIAL = (rule: NumberRule): string | undefined => {
  const { field, min, max, minOpen, maxOpen } = rule, only = (low?: number, high?: number) => min === low && max === high;
  if (field === 'change' && only(0) && minOpen) return 'Up today';
  if (field === 'change' && only(undefined, 0) && maxOpen) return 'Down today';
  if (field === 'change' && max === undefined && min! > 0) return minOpen ? `Up more than ${ruleNumber(field, min!)} today` : `Up ${ruleNumber(field, min!)} or more today`;
  if (field === 'change' && min === undefined && max! < 0) return maxOpen ? `Down more than ${ruleNumber(field, -max!)} today` : `Down ${ruleNumber(field, -max!)} or more today`;
  if (field === 'dividendYield' && only(0) && minOpen) return 'Pays a dividend';
  if (field === 'dividendYield' && only(undefined, 0) && !maxOpen) return 'Pays no dividend';
  if (field === 'pe' && only(0) && minOpen) return 'Makes a profit';
  if (field === 'belowHigh' && min !== undefined && max !== undefined && min === -max) return `Within ${ruleNumber(field, max)} of its 52-week high`;
  if (field === 'aboveLow' && min === undefined) return `Within ${ruleNumber(field, max!)} of its 52-week low`;
  if ((field === 'vs50' || field === 'vs200') && only(0) && !minOpen) return `Above its ${field === 'vs50' ? '50' : '200'}-day average`;
  if ((field === 'vs50' || field === 'vs200') && only(undefined, 0) && maxOpen) return `Below its ${field === 'vs50' ? '50' : '200'}-day average`;
  if ((field === 'vs50' || field === 'vs200') && max === undefined && min! > 0) return `${minOpen ? 'More than ' : ''}${ruleNumber(field, min!)}${minOpen ? '' : ' or more'} above its ${field === 'vs50' ? '50' : '200'}-day average`;
  if (field === 'avg50vs200' && only(0) && minOpen) return '50-day average above the 200-day';
  if (field === 'analystRating' && only(undefined, 2.5)) return 'Analysts say buy';
  if (field === 'analystRating' && only(undefined, 1.8)) return 'Analysts say strong buy';
  return undefined;
};
/** "P/E below 15", "Dividend 4% or more", "Price $5 to $50", "Technology". */
export function ruleWords(rule: ScreenRule): string {
  if (!isNumberRule(rule)) return CHOICE_FIELDS[rule.field].choices[rule.is] || rule.is;
  const special = SPECIAL(rule); if (special) return special;
  const { field, min, max, minOpen, maxOpen } = rule, { word } = NUMBER_FIELDS[field], write = (value: number) => ruleNumber(field, value);
  if (min !== undefined && max !== undefined) return minOpen || maxOpen ? `${word} ${minOpen ? 'above' : 'from'} ${write(min)} and ${maxOpen ? 'below' : 'up to'} ${write(max)}` : `${word} ${write(min)} to ${write(max)}`;
  return min !== undefined ? minOpen ? `${word} above ${write(min)}` : `${word} ${write(min)} or more` : maxOpen ? `${word} below ${write(max!)}` : `${word} ${write(max!)} or less`;
}
export const groupWords = (group: RuleGroup) => group.match === 'all' ? group.rules.map(ruleWords).join(', ')
  : `${group.match === 'any' ? 'any one of' : 'not'} ${group.rules.map(ruleWords).join(' or ')}`;

// ---- The saved form of a screen, and the older menus ----------------------------------------------------------------
export type ScreenFilters = Record<string, unknown> & { rules?: unknown };
export interface Screen { place: string; signal?: string; groups: RuleGroup[]; sortBy: string; sortDir: 'asc' | 'desc'; limit: number }
export const SCREEN_LIMITS = [10, 25, 40, 60];
export const START_SCREEN: Screen = { place: 'broad', groups: [], sortBy: 'marketCap', sortDir: 'desc', limit: 25 };

/** The numbers behind each item of the older menus, in the same bounds that the server tests. `value` is an "any of". */
const OLD_MENUS: Record<string, Record<string, RuleGroup | RuleGroup[]>> = (() => {
  const all = (...rules: ScreenRule[]): RuleGroup => ({ match: 'all', rules }), over = (field: NumberField, min: number): NumberRule => ({ field, min }), upTo = (field: NumberField, max: number): NumberRule => ({ field, max });
  const above = (field: NumberField, min: number): NumberRule => ({ field, min, minOpen: true }), below = (field: NumberField, max: number): NumberRule => ({ field, max, maxOpen: true });
  return {
    marketCap: { mega: all(over('marketCap', 2e11)), large: all({ field: 'marketCap', min: 1e10, max: 2e11, maxOpen: true }), mid: all({ field: 'marketCap', min: 2e9, max: 1e10, maxOpen: true }),
      small: all({ field: 'marketCap', min: 3e8, max: 2e9, maxOpen: true }), micro: all(below('marketCap', 3e8)) },
    price: { under5: all(below('price', 5)), under10: all(below('price', 10)), over20: all(over('price', 20)), over50: all(over('price', 50)) },
    volume: { over100k: all(over('volume', 1e5)), over500k: all(over('volume', 5e5)), over1m: all(over('volume', 1e6)), relativeHigh: all(over('relativeVolume', 1.5)) },
    performance: { gainers: all(above('change', 0)), strongGainers: all(over('change', 3)), losers: all(below('change', 0)), nearHigh: all({ field: 'belowHigh', min: -8, max: 8 }), nearLow: all(upTo('aboveLow', 12)),
      above50d: all(over('vs50', 0)), below50d: all(below('vs50', 0)) },
    technical: { above50d: all(over('vs50', 0)), below50d: all(below('vs50', 0)), above200d: all(over('vs200', 0)), below200d: all(below('vs200', 0)), goldenCross: all(above('avg50vs200', 0), over('vs50', 0)) },
    valuation: { lowPe: all(upTo('pe', 18)), lowPb: all(upTo('priceToBook', 2)), profitable: all(above('pe', 0)), value: { match: 'any', rules: [upTo('pe', 24), upTo('priceToBook', 3), over('dividendYield', 2)] } },
    dividend: { none: all(upTo('dividendYield', 0)), positive: all(above('dividendYield', 0)), over2: all(over('dividendYield', 2)), over4: all(over('dividendYield', 4)) },
    analyst: { strongBuy: all(upTo('analystRating', 1.8)), buyOrBetter: all(upTo('analystRating', 2.5)), upside: all(over('targetUpside', 10)) },
    ownership: { highInstitutional: all(over('institutions', 55)), lowInstitutional: all(upTo('institutions', 25)), highShortFloat: all(over('shortFloat', 8)), insiderAligned: all(over('insiders', 5)) },
  };
})();
const OLD_SORTS: Record<string, string> = { changePct: 'change', analyst: 'analystRating', upside: 'targetUpside' };

const sameRule = (left: ScreenRule, right: ScreenRule) => JSON.stringify([left.field, (left as NumberRule).min, (left as NumberRule).max, (left as NumberRule).minOpen, (left as NumberRule).maxOpen, (left as ChoiceRule).is])
  === JSON.stringify([right.field, (right as NumberRule).min, (right as NumberRule).max, (right as NumberRule).minOpen, (right as NumberRule).maxOpen, (right as ChoiceRule).is]);
/** One "all" group and one "none" group at most, "any" groups as they are, no rule twice in a group. */
export function tidyGroups(groups: RuleGroup[]): RuleGroup[] {
  const join = (match: GroupMatch) => groups.filter((group) => group.match === match).flatMap((group) => group.rules).filter((rule, index, rules) => rules.findIndex((other) => sameRule(other, rule)) === index);
  return [{ match: 'all' as const, rules: join('all') }, ...groups.filter((group) => group.match === 'any').map((group) => ({ ...group, rules: group.rules.filter((rule, index, rules) => rules.findIndex((other) => sameRule(other, rule)) === index) })),
    { match: 'none' as const, rules: join('none') }].filter((group) => group.rules.length);
}

/** A saved or ready-made screen, old or new, as the rules that the Screener shows. The older menu items become the same
 * numbers; a value that is not known here is an error, never a wider screen. */
export function screenFromFilters(filters: ScreenFilters = {}): Screen {
  const groups: RuleGroup[] = [], text = (key: string) => typeof filters[key] === 'string' && filters[key] !== 'any' ? filters[key] as string : undefined, number = (key: string) => finite(filters[key]) ? filters[key] as number : undefined;
  let signal: string | undefined;
  for (const [menu, items] of Object.entries(OLD_MENUS)) {
    const value = text(menu); if (!value) continue;
    if (menu === 'technical' && Object.hasOwn(SCREEN_SIGNALS, value)) { signal = value; continue; }
    if (menu === 'price' && value === 'custom') {
      if (number('priceMin') !== undefined || number('priceMax') !== undefined) groups.push({ match: 'all', rules: [{ field: 'price', ...(number('priceMin') !== undefined ? { min: number('priceMin') } : {}), ...(number('priceMax') !== undefined ? { max: number('priceMax') } : {}) }] });
      continue;
    }
    if (!Object.hasOwn(items, value)) throw Error(`This screen has a rule that is not known (${value}).`);
    groups.push(...[items[value]].flat());
  }
  if (number('volumeMin') !== undefined) groups.push({ match: 'all', rules: [{ field: 'volume', min: number('volumeMin') }] });
  for (const field of Object.keys(CHOICE_FIELDS) as ChoiceField[]) { const value = text(field)?.toLowerCase(); if (value) groups.push({ match: 'all', rules: [{ field, is: value }] }); }
  groups.push(...(readScreenRules(filters.rules)?.groups || []));
  const checked = readScreenRules({ groups: tidyGroups(groups) }), sortBy = text('sortBy');
  return { place: text('universe') && Object.hasOwn(SCREEN_PLACES, text('universe')!) ? text('universe')! : 'broad', ...(signal ? { signal } : {}), groups: checked?.groups || [],
    sortBy: sortBy ? OLD_SORTS[sortBy] || sortBy : START_SCREEN.sortBy, sortDir: filters.sortDir === 'asc' ? 'asc' : 'desc', limit: Math.min(60, Math.max(10, Math.round(number('limit') ?? 25))) };
}
/** What the server runs, an alert keeps and a saved screen stores. */
export function screenToFilters(screen: Screen) {
  return { universe: screen.place, ...(screen.signal ? { technical: screen.signal } : {}), ...(screen.groups.length ? { rules: { version: 1 as const, groups: tidyGroups(screen.groups) } } : {}), sortBy: screen.sortBy, sortDir: screen.sortDir, limit: screen.limit };
}
/** "P/E below 15, Dividend above 2%, not Energy": names a screen that has no name of its own. */
export function screenWords(screen: Screen) {
  const parts = [...(screen.place !== 'broad' ? [SCREEN_PLACES[screen.place]] : []), ...screen.groups.map(groupWords), ...(screen.signal ? [SCREEN_SIGNALS[screen.signal]] : [])];
  return parts.join(', ') || 'All companies';
}

/** The lists that a rule makes worth reading, named as in the older menus. Only used to choose sources, never to judge. */
export function rulePlaces(rules: ScreenRules | undefined): string[] {
  const places = new Set<string>(), needed = (rules?.groups || []).filter((group) => group.match !== 'none').flatMap((group) => group.rules);
  for (const rule of needed) {
    if (!isNumberRule(rule)) { if (rule.is === 'technology' || rule.is === 'semiconductors' || rule.is === 'software') places.add('growth_technology_stocks'); continue; }
    if (rule.field === 'change' && rule.min !== undefined && rule.min >= 0) places.add('day_gainers');
    if (rule.field === 'change' && rule.max !== undefined && rule.max <= 0) places.add('day_losers');
    if (rule.field === 'volume' || rule.field === 'relativeVolume') places.add('most_actives');
    if (['pe', 'forwardPe', 'priceToBook', 'dividendYield'].includes(rule.field)) { places.add('undervalued_large_caps'); places.add('undervalued_growth_stocks'); }
    if (rule.field === 'marketCap' && rule.max !== undefined && rule.max <= 2e9) { places.add('aggressive_small_caps'); places.add('small_cap_gainers'); }
    if (rule.field === 'shortFloat') places.add('most_shorted_stocks');
  }
  return [...places];
}
