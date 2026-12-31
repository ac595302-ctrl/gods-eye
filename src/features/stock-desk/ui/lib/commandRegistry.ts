import { LINK_COLOURS, type LinkColour } from './deskLinks';

/** The Stock Desk function registry behind the ⌘K palette (adaptation plan §3.1, 24 Nov 2026). One typed list of what
 * the desk can do; the palette, its tests and any later keyboard entry read the same list. A command only names a
 * destination or an action; the desk carries it out with its existing owners (asset view, dashboard sections, the
 * watchlist list, Ask Feed and saved views). Symbols are research symbols as typed, never resolved by guessing. */
export type DeskView = 'dashboard' | 'asset' | 'screener' | 'strategies' | 'watchlist' | 'terminal' | 'portfolio' | 'calls';
export type AssetSection = 'overview' | 'chart' | 'financials' | 'filings' | 'news' | 'valuation' | 'rules' | 'options';
export type DashboardDetail = 'news' | 'calendar' | 'macro' | 'analysis';
export type SavedDeskView = { id: string; name: string; view: DeskView; symbol?: string; link?: LinkColour | null; section?: AssetSection; detail?: DashboardDetail; savedAt: number };

export type DeskCommandAction =
  | { kind: 'asset'; symbol: string; section: AssetSection }
  | { kind: 'view'; view: Exclude<DeskView, 'asset'>; detail?: DashboardDetail }
  | { kind: 'watch'; symbol: string }
  | { kind: 'ask'; symbol?: string; question: string }
  | { kind: 'link'; colour: LinkColour | null }
  | { kind: 'save-view'; name: string }
  | { kind: 'open-view'; id: string }
  | { kind: 'settings' };
export type DeskCommand = { id: string; code: string; label: string; detail: string; action: DeskCommandAction };

type AssetFunction = { code: string; label: string; section: AssetSection; words: string[] };
export const ASSET_FUNCTIONS: AssetFunction[] = [
  { code: 'OV', label: 'Overview', section: 'overview', words: ['overview', 'quote', 'profile', 'open'] },
  { code: 'CH', label: 'Price chart', section: 'chart', words: ['chart', 'graph', 'price', 'history'] },
  { code: 'FIN', label: 'Financial statements', section: 'financials', words: ['financials', 'statements', 'income', 'balance', 'cash', 'fundamentals', 'eps', 'revenue'] },
  { code: 'FIL', label: 'Filings and events', section: 'filings', words: ['filings', 'sec', '8-k', '10-q', '10-k', 'events', 'insiders'] },
  { code: 'NEWS', label: 'News', section: 'news', words: ['news', 'headlines', 'articles'] },
  { code: 'VAL', label: 'Valuation', section: 'valuation', words: ['valuation', 'dcf', 'value', 'worth'] },
  { code: 'RULES', label: 'Market rules', section: 'rules', words: ['rules', 'alerts', 'alert', 'notify'] },
  { code: 'OPT', label: 'Options model', section: 'options', words: ['options', 'calls', 'puts', 'greeks', 'payoff', 'spread', 'straddle'] },
];
type DeskFunction = { code: string; label: string; detail: string; action: DeskCommandAction; words: string[] };
const DESK_FUNCTIONS: DeskFunction[] = [
  { code: 'DASH', label: 'Market overview', detail: 'Indexes, movers and market news', action: { kind: 'view', view: 'dashboard', detail: 'news' }, words: ['overview', 'dashboard', 'home', 'market'] },
  { code: 'MACRO', label: 'Rates and macro', detail: 'Treasury curve and official macro series', action: { kind: 'view', view: 'dashboard', detail: 'macro' }, words: ['macro', 'rates', 'yield', 'curve', 'treasury', 'inflation', 'fred'] },
  { code: 'CAL', label: 'Calendars', detail: 'Earnings, IPOs and economic releases', action: { kind: 'view', view: 'dashboard', detail: 'calendar' }, words: ['calendar', 'earnings', 'ipo', 'releases'] },
  { code: 'TERM', label: 'Terminal', detail: 'Watch deck, focus chart and flows', action: { kind: 'view', view: 'terminal' }, words: ['terminal', 'deck', 'flows'] },
  { code: 'SCR', label: 'Screener', detail: 'Strict screens over stated criteria', action: { kind: 'view', view: 'screener' }, words: ['screener', 'screen', 'filter'] },
  { code: 'STRAT', label: 'Strategies', detail: 'Strategy workspace and tests', action: { kind: 'view', view: 'strategies' }, words: ['strategies', 'strategy', 'backtest'] },
  { code: 'PORT', label: 'Portfolio', detail: 'Holdings, the paper account and their risk', action: { kind: 'view', view: 'portfolio' }, words: ['portfolio', 'holdings', 'positions', 'paper', 'trade', 'risk', 'var'] },
  { code: 'CALLS', label: 'Earnings calls', detail: 'Results as filed, the call transcribed on this device, beat or miss', action: { kind: 'view', view: 'calls' }, words: ['calls', 'earnings', 'call', 'transcript', 'beat', 'miss', 'results'] },
  { code: 'WATCH', label: 'Watchlist', detail: 'Your lists and their focus', action: { kind: 'view', view: 'watchlist' }, words: ['watchlist', 'lists', 'watch'] },
  { code: 'SET', label: 'Research model', detail: 'Choose the model and its reasoning', action: { kind: 'settings' }, words: ['settings', 'preferences', 'model', 'reasoning'] },
];
const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
const LIMIT = 12;

/** How well `query` names a function: 3 its exact code; 2 every typed word starts its code, a keyword or a label word;
 * 1 the label contains the text; 0 not at all. */
function score(query: string, code: string, label: string, words: string[]) {
  const text = query.toLowerCase().trim();
  if (!text) return 1;
  if (code.toLowerCase() === text) return 3;
  const vocabulary = [code.toLowerCase(), ...words, ...label.toLowerCase().split(/[^a-z0-9-]+/)].filter(Boolean);
  if (text.split(' ').every((part) => vocabulary.some((word) => word.startsWith(part)))) return 2;
  return label.toLowerCase().includes(text) ? 1 : 0;
}
const assetCommand = (symbol: string, fn: AssetFunction): DeskCommand => ({ id: `asset:${symbol}:${fn.section}`, code: fn.code, label: `${symbol} · ${fn.label}`, detail: fn.section === 'overview' ? 'Open the asset' : `Open ${symbol} at ${fn.label.toLowerCase()}`, action: { kind: 'asset', symbol, section: fn.section } });
function forSymbol(symbol: string, rest: string): DeskCommand[] {
  const ranked = ASSET_FUNCTIONS.map((fn) => ({ fn, rank: score(rest, fn.code, fn.label, fn.words) })).filter((item) => item.rank > 0).sort((a, b) => b.rank - a.rank);
  const commands = ranked.map((item) => assetCommand(symbol, item.fn));
  if (!rest || score(rest, 'ADD', 'Add to watchlist', ['add', 'watch', 'watchlist']) > 0) commands.push({ id: `watch:${symbol}`, code: 'ADD', label: `Add ${symbol} to the watchlist`, detail: 'Saved in Memory with your watchlist', action: { kind: 'watch', symbol } });
  if (!rest || score(rest, 'ASK', 'Ask AI', ['ask', 'ai', 'research']) > 0) commands.push({ id: `ask:${symbol}`, code: 'ASK', label: `Ask AI about ${symbol}`, detail: 'Drafts the question for Ask AI; nothing runs until you send', action: { kind: 'ask', symbol, question: `Research ${symbol} with dated public sources, its SEC filings and statements as filed. Separate observations from proposals.` } });
  return commands;
}

/** Commands for what the operator typed, best first. "NVDA fin" → NVDA's statements; "macro" → rates and macro;
 * "ask …" → a drafted Ask Feed question; "link red" / "unlink"; "save view Earnings prep"; a saved view by name. */
export function deskCommands(input: string, context: { symbol?: string | null; views?: SavedDeskView[] } = {}): DeskCommand[] {
  const text = input.trim().replace(/\s+/g, ' '), lower = text.toLowerCase(), views = context.views || [];
  const current = context.symbol && SYMBOL.test(context.symbol) ? context.symbol : null;
  if (!text) return [...(current ? forSymbol(current, '').slice(0, 4) : []), ...DESK_FUNCTIONS.map(deskCommand)].slice(0, LIMIT);
  if (/^ask\b/.test(lower)) {
    const question = text.slice(3).trim();
    return question ? [{ id: 'ask', code: 'ASK', label: `Ask AI: ${question}`, detail: current ? `About ${current}; drafted for Ask AI, nothing runs until you send` : 'Drafted for Ask AI; nothing runs until you send', action: { kind: 'ask', ...(current ? { symbol: current } : {}), question } }] : [];
  }
  if (/^(unlink|link)(\s|$)/.test(lower)) {
    const named = lower.split(' ')[1] || '';
    const colours = lower.startsWith('unlink') ? [] : LINK_COLOURS.filter((colour) => !named || colour.id.startsWith(named));
    return [...colours.map((colour) => ({ id: `link:${colour.id}`, code: 'LINK', label: `Link this desk to ${colour.label}`, detail: `Every desk on ${colour.label} follows one symbol`, action: { kind: 'link' as const, colour: colour.id } })),
      ...(!named || 'unlink'.startsWith(lower) || lower.startsWith('unlink') ? [{ id: 'link:none', code: 'LINK', label: 'Unlink this desk', detail: 'Keep this desk’s own symbol', action: { kind: 'link' as const, colour: null } }] : [])];
  }
  const save = /^save(?: view)?\s+(.+)$/i.exec(text);
  if (save) return [{ id: 'save-view', code: 'VIEW', label: `Save this view as “${save[1].slice(0, 60)}”`, detail: 'Section, symbol and link colour, kept in Memory', action: { kind: 'save-view', name: save[1].slice(0, 60) } }];
  const viewQuery = lower.replace(/^view\s+/, '');
  const savedMatches = views.filter((view) => view.name.toLowerCase().includes(viewQuery)).map((view) => ({ id: `view:${view.id}`, code: 'VIEW', label: view.name, detail: `Saved view${view.symbol ? ` · ${view.symbol}` : ''}`, action: { kind: 'open-view' as const, id: view.id } }));
  const [first, ...restTokens] = text.split(' ');
  const deskRanked = DESK_FUNCTIONS.map((fn) => ({ fn, rank: score(lower, fn.code, fn.label, fn.words) })).filter((item) => item.rank > 0).sort((a, b) => b.rank - a.rank);
  const deskMatches = deskRanked.map((item) => deskCommand(item.fn));
  // "news" or "fin" alone means the symbol on screen, before the same text read as a ticker.
  const currentMatches = current ? ASSET_FUNCTIONS.map((fn) => ({ fn, rank: score(lower, fn.code, fn.label, fn.words) })).filter((item) => item.rank >= 2)
    .sort((a, b) => b.rank - a.rank).map((item) => assetCommand(current, item.fn)) : [];
  const symbol = first.toUpperCase();
  const symbolMatches = SYMBOL.test(symbol) ? forSymbol(symbol, restTokens.join(' ')) : [];
  // A word that names a desk function ("macro", "screener") ranks above the same text read as a ticker.
  const deskFirst = (deskRanked[0]?.rank || 0) >= 2;
  const ordered = [...savedMatches, ...(deskFirst ? deskMatches : []), ...currentMatches, ...(deskFirst ? symbolMatches.slice(0, 1) : symbolMatches), ...(deskFirst ? [] : deskMatches)];
  return ordered.filter((command, index) => ordered.findIndex((other) => other.id === command.id) === index).slice(0, LIMIT);
}
function deskCommand(fn: DeskFunction): DeskCommand { return { id: `desk:${fn.code}`, code: fn.code, label: fn.label, detail: fn.detail, action: fn.action }; }

const VIEWS: DeskView[] = ['dashboard', 'asset', 'screener', 'strategies', 'watchlist', 'terminal', 'portfolio', 'calls'];
const SECTIONS = ASSET_FUNCTIONS.map((fn) => fn.section);
const DETAILS: DashboardDetail[] = ['news', 'calendar', 'macro', 'analysis'];
/** Saved views as Memory stores them: exact, bounded shapes; anything else is unsupported, never repaired. */
export function validSavedViews(value: unknown): SavedDeskView[] | null {
  if (!Array.isArray(value) || value.length > 50) return null;
  const valid = value.every((item) => item && typeof item === 'object'
    && typeof item.id === 'string' && item.id.length <= 80 && typeof item.name === 'string' && item.name.trim().length > 0 && item.name.length <= 60
    && VIEWS.includes(item.view) && Number.isFinite(item.savedAt)
    && (item.symbol === undefined || (typeof item.symbol === 'string' && SYMBOL.test(item.symbol)))
    && (item.link === undefined || item.link === null || LINK_COLOURS.some((colour) => colour.id === item.link))
    && (item.section === undefined || SECTIONS.includes(item.section))
    && (item.detail === undefined || DETAILS.includes(item.detail)));
  return valid ? value as SavedDeskView[] : null;
}
