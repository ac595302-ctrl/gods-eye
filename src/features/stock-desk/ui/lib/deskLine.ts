import { formatRuleValue, type MarketRuleDraft, type QuoteMetric } from './marketRules';

/** The desk's command line. A command runs at once on this computer; everything else is a question, which goes to a model
 * only when the operator sends it. The line under the field always says what Enter will do, so nothing is guessed. */
export type DeskAction =
  | { type: 'add'; symbols: string[] }
  | { type: 'remove'; symbols: string[] }
  | { type: 'compare'; symbols: string[] }
  | { type: 'compare-off' }
  | { type: 'focus'; symbol: string }
  | { type: 'level'; price: number }
  | { type: 'alert'; draft: MarketRuleDraft }
  | { type: 'ask'; question: string }
  | { type: 'help'; message: string };

const SYMBOL = /^\^?[A-Z]{1,5}(?:[.-][A-Z]{1,2})?$|^[A-Z0-9]{2,10}-USD$|^[A-Z]{1,3}=[FX]$/;
const symbolOf = (word: string) => { const value = word.replace(/^\$/, '').replace(/[,;.?!]+$/, '').toUpperCase(); return SYMBOL.test(value) ? value : null; };
/** Tickers after a verb: one word in any case, or several when they are in capitals or have commas between them.
 * "add context on NVDA" is therefore a question, not five tickers. */
function symbolsOf(text: string): string[] | null {
  const listed = /,/.test(text), words = text.split(listed ? /\s*,\s*/ : /\s+(?:and\s+)?/i).filter(Boolean);
  if (!words.length || words.length > 8) return null;
  const clear = listed || words.length === 1, symbols = words.map((word) => clear || word === word.toUpperCase() ? symbolOf(word) : null);
  return symbols.some((symbol) => !symbol) ? null : [...new Set(symbols as string[])];
}
/** Words of a condition, which are never the ticker. */
const WORD = /^(above|below|over|under|at|price|volume|rsi|sma|ema|macd|news|new|when|if|me|on|high|low|rises?|falls?|day|week)$/i;
const EXAMPLE = 'Write what to watch, for example: alert above 750, alert NVDA > 3%, alert rsi below 30, or alert 20 crosses above 50.';

function alertOf(text: string, focus: string): DeskAction {
  let rest = text.trim(), symbol = focus;
  const [first = ''] = rest.split(/\s+/), named = WORD.test(first) ? null : symbolOf(first);
  // A ticker first, in capitals or with "$"; in small letters only when a condition follows it at once.
  if (named && (/^\$/.test(first) || (/[A-Z]/.test(first) && first === first.toUpperCase()) || /^\s*(?:[<>]|above\b|below\b|price\b|volume\b|rsi\b|news\b|filings?\b)/i.test(rest.slice(first.length)))) { symbol = named; rest = rest.slice(first.length).trim(); }
  else { const inside = rest.split(/\s+/).find((word) => /^\$?[A-Z]{2,5}(?:-USD)?$/.test(word) && !WORD.test(word)); if (inside) symbol = symbolOf(inside) || focus; }
  const lower = rest.toLowerCase(), down = /[<]|\bbelow\b|\bunder\b|\blow\b|\bfalls?\b/.test(lower), comparator = down ? 'below' as const : 'above' as const;
  const numbers = [...lower.matchAll(/(-?)\$?(\d[\d,]*(?:\.\d+)?)\s*(%|[kmb]\b)?/g)].map((match) => ({ value: Number(match[1] + match[2].replace(/,/g, '')) * ({ k: 1e3, m: 1e6, b: 1e9 }[match[3] || ''] || 1), unit: match[3] || '' }));
  const alert = (draft: MarketRuleDraft): DeskAction => ({ type: 'alert', draft });
  if (/\b52[- ]?w(ee)?k\b|\bnew (high|low)\b/.test(lower)) return alert({ kind: 'technical', symbol, signal: 'extreme', comparator: /\blow\b/.test(lower) ? 'below' : 'above' });
  if (/\bcross(es)?\b/.test(lower)) {
    const days = numbers.map((item) => item.value).filter((value) => Number.isInteger(value) && value >= 2 && value <= 400);
    if (days.length !== 2 || days[0] === days[1]) return { type: 'help', message: 'Name two averages in days, for example: alert 20 crosses above 50.' };
    // "50 crosses below 20" is the same event as "20 crosses above 50".
    return alert({ kind: 'technical', symbol, signal: 'cross', fast: Math.min(...days), slow: Math.max(...days), comparator: days[0] < days[1] ? comparator : down ? 'above' : 'below' });
  }
  if (/^news\b/.test(lower)) return alert({ kind: 'news', symbol, keywords: rest.slice(4).replace(/^\s*(about|on|with)\s+/i, '').split(',').map((word) => word.trim()).filter(Boolean).slice(0, 8) });
  if (/^(filings?|8-k|10-k|10-q)\b/.test(lower)) return alert({ kind: 'filing', symbol, forms: [...lower.matchAll(/\b(8-k|10-k|10-q)\b/g)].map((match) => match[1].toUpperCase()) });
  if (/\brsi\b/.test(lower)) { const level = numbers.find((item) => item.value > 0 && item.value < 100); return level ? alert({ kind: 'technical', symbol, signal: 'rsi', period: 14, comparator, value: level.value }) : { type: 'help', message: 'Give the RSI level, for example: alert rsi above 70.' }; }
  const number = numbers[0];
  if (!number || !/[<>]|\b(above|below|over|under|at|price|volume|rises?|falls?)\b|%/.test(lower)) return { type: 'help', message: EXAMPLE };
  // A price unless the line says otherwise. "> 3" with no unit stays a day change, as the desk always read it.
  const metric: QuoteMetric = /\bvolume\b/.test(lower) ? 'volume' : number.unit === '%' ? 'changePct' : /\$|\bprice\b/.test(lower) ? 'price' : /[<>]/.test(lower) && Math.abs(number.value) <= 30 ? 'changePct' : 'price';
  return alert({ kind: 'quote', symbol, metric, comparator, value: metric === 'changePct' && down && number.value > 0 ? -number.value : number.value });
}

function one(text: string, focus: string): DeskAction {
  const line = text.trim(), verb = /^([a-z]+)\b\s*/i.exec(line), word = verb?.[1].toLowerCase() || '', rest = verb ? line.slice(verb[0].length) : '';
  if (word === 'alert') return alertOf(rest, focus);
  if (word === 'add' || word === 'remove' || word === 'compare') {
    if (word === 'compare' && /^(off|none|clear)$/i.test(rest)) return { type: 'compare-off' };
    const symbols = symbolsOf(rest.replace(/^(with|to)\s+/i, ''));
    if (symbols) return { type: word, symbols: word === 'compare' ? symbols.filter((symbol) => symbol !== focus).slice(0, 3) : symbols };
  }
  if (word === 'focus' || word === 'open' || word === 'show') { const symbols = symbolsOf(rest); if (symbols?.length === 1) return { type: 'focus', symbol: symbols[0] }; }
  if (word === 'level' || word === 'line') { const price = Number(rest.replace(/^(at|on)\s+/i, '').replace(/[$,]/g, '')); if (rest && price > 0) return { type: 'level', price }; }
  if (/^\$?[A-Z]{1,5}(?:[.-][A-Z]{1,3})?$/.test(line) && symbolOf(line)) return { type: 'focus', symbol: symbolOf(line)! };
  return { type: 'ask', question: line };
}
/** One line may hold several commands with "·" or ";" between them. When any part is a question, the whole line is one. */
export function parseDeskLine(text: string, focus: string): DeskAction[] {
  const line = text.trim();
  if (!line) return [];
  const actions = line.split(/\s*[·;]\s*/).filter(Boolean).map((part) => one(part, focus));
  return actions.some((action) => action.type === 'ask') ? [{ type: 'ask', question: line }] : actions;
}
const list = (items: string[]) => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
export function describeAlert(draft: MarketRuleDraft): string {
  const way = 'comparator' in draft ? draft.comparator : 'above';
  if (draft.kind === 'quote') return `${draft.symbol} ${draft.metric === 'price' ? 'price' : draft.metric === 'volume' ? 'volume' : 'day change'} at or ${way} ${formatRuleValue(draft.metric, draft.value)}`;
  if (draft.kind === 'technical') return draft.signal === 'rsi' ? `${draft.symbol} RSI at or ${way} ${draft.value}` : draft.signal === 'cross' ? `${draft.symbol} ${draft.fast}-day average goes ${way} the ${draft.slow}-day average` : `${draft.symbol} makes a new 52-week ${way === 'above' ? 'high' : 'low'}`;
  if (draft.kind === 'filing') return `${draft.symbol} files ${draft.forms.length ? list(draft.forms) : 'any SEC form'}`;
  return draft.kind === 'news' ? `${draft.symbol} in the news${draft.keywords.length ? `: ${list(draft.keywords)}` : ''}` : draft.name;
}
/** What Enter does, in a few words. */
export function describeDeskAction(action: DeskAction): string {
  if (action.type === 'add') return `Add ${list(action.symbols)} to the strip`;
  if (action.type === 'remove') return `Remove ${list(action.symbols)} from the strip`;
  if (action.type === 'compare') return action.symbols.length ? `Compare with ${list(action.symbols)}` : 'This is the instrument on the chart. Name another one.';
  if (action.type === 'compare-off') return 'Remove the comparison';
  if (action.type === 'focus') return `Show ${action.symbol}`;
  if (action.type === 'level') return `Draw a line at ${formatRuleValue('price', action.price)}`;
  if (action.type === 'alert') return `Set an alert: ${describeAlert(action.draft)}`;
  return action.type === 'help' ? action.message : 'Ask the model';
}
