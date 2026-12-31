import { clip, controlText, FLOW_LIMITS, stepKind, usesModel, WHOLE_WATCHLIST, type Flow, type FlowItem, type FlowMade, type FlowModelChoice, type FlowOpen, type FlowProblem, type FlowRunWhy, type FlowStep, type FlowWhen, type StepKindId } from './flowModel';
import { countedWords, cutText, datesOf, firstLine, holdsPhrase, inOrder, itemText, itemTime, numbered, onlyNew, outline, plural, publishersOf, seenKey, table, textFile } from './flowText';

/**
 * What each step does (21 Dec 2026). A step takes the items of the step before it and gives its own, with a true count and
 * one sentence. The features' own services do the reading and the saving; they come in as `FlowServices`, so a test runs
 * every step without an app, a network or a model.
 *
 * "Try it" reads and shows; it never writes and never uses a model. A step that would do so gives a `plan` instead.
 */
export type Resolved = { choice: FlowModelChoice; name: string };
/** `text` marks a source as [C7], the `id` of its citation; `items` are the same sources as results, in the same order. */
export type Answer = { text: string; sourcePins?: FlowItem['sourcePins']; items: FlowItem[]; citations: ReportCitation[] };
export type ReportCitation = { id: string; provider: 'news' | 'memory' | 'gmail' | 'x' | 'map'; remoteId: string; title: string; url?: string; image?: string; author?: string; date?: string };
export interface FlowServices {
  findNews(ask: { words: string; hours: number; limit: number; without?: string; publishers?: string }, signal: AbortSignal): Promise<FlowItem[]>;
  /** Admits stories to Memory as Global Feed does, and gives them back with their identity. */
  keepNews(items: FlowItem[], signal: AbortSignal): Promise<FlowItem[]>;
  /** The full text of one story or page. `keep` saves it with the story, as the Reader does. */
  readPage(page: { url: string; item?: FlowItem }, keep: boolean, signal: AbortSignal): Promise<FlowItem>;
  watchlist(): string[];
  quotes(symbols: string[], signal: AbortSignal): Promise<FlowItem[]>;
  companyNews(symbols: string[], signal: AbortSignal): Promise<FlowItem[]>;
  trading(symbols: string[], signal: AbortSignal): Promise<{ items: (FlowItem & { times: number })[]; checked: number }>;
  appItems(ask: { hours: number; important: boolean }, signal: AbortSignal): Promise<FlowItem[]>;
  records(ask: { words: string; kind: string; limit: number }, signal: AbortSignal): Promise<FlowItem[]>;
  record(objectId: string, signal: AbortSignal): Promise<FlowItem | null>;
  names(items: FlowItem[], signal: AbortSignal): Promise<{ items: FlowItem[]; /** Names whose kind no source gives. */ untyped: number }>;
  /** The results with the real coordinates that their sources give. */
  places(items: FlowItem[], signal: AbortSignal): Promise<FlowItem[]>;
  /** The chosen model, or the first one that is ready. Throws a `StepProblem` when none is. */
  model(choice: FlowModelChoice | null, signal: AbortSignal): Promise<Resolved>;
  research(ask: { question: string; items: FlowItem[]; model: Resolved; report?: string }, progress: (sentence: string) => void, signal: AbortSignal): Promise<Answer & { left: number }>;
  ask(ask: { task: string; items: FlowItem[]; model: Resolved }, signal: AbortSignal): Promise<Answer & { left: number }>;
  /** Each of these saves once for one `id`: the same step run again replaces its own result. */
  saveReport(input: { inputs?: FlowItem[]; sourcePins?: FlowItem['sourcePins']; id: string; title: string; markdown: string; question: string; citations: ReportCitation[] }, signal: AbortSignal): Promise<Saved>;
  saveRecords(input: { id: string; title: string; summary: string; markdown: string; items: FlowItem[] }, signal: AbortSignal): Promise<Partial<Saved>>;
  saveTimeline(input: { flowId: string; name: string; items: FlowItem[]; order: 'newest' | 'oldest' }, signal: AbortSignal): Promise<Partial<Saved> & { total: number }>;
  saveFile(input: { id: string; name: string; type: string; text: string; items: FlowItem[] }, signal: AbortSignal): Promise<Saved>;
  saveMap(input: { flowId: string; name: string; items: FlowItem[] }, signal: AbortSignal): Promise<Saved>;
  /** The one way out for a message; gives its ID in Notifications. `about`: the run itself says it (it asks, stopped or is done), not a "Tell me" step. */
  tell(message: FlowMessage): Promise<string | null>;
  /** The newest story or alert that would start this automation, so that a run by hand and a try have something to show. */
  newestCause(when: FlowWhen, signal: AbortSignal): Promise<{ items: FlowItem[]; cause?: string }>;
  /** Of these keys, the ones that this flow did not find before. */
  fresh(flowId: string, keys: string[], signal: AbortSignal): Promise<string[]>;
}
/** `made`: what its owner has now, by its ID. `waiting`: Memory is still writing it. */
export type Saved = { open: FlowOpen; sourcePins?: FlowItem['sourcePins']; made?: FlowMade[]; waiting?: boolean; notice?:string };
/** A failure with one plain sentence and, when there is one, the place to repair it. */
export class StepProblem extends Error {
  constructor(message: string, readonly fix?: FlowOpen, /** A second try can help. */ readonly again = false) { super(message); this.name = 'StepProblem'; }
}
export const problemOf = (error: unknown): FlowProblem => {
  if (error instanceof StepProblem) return { message: error.message, ...(error.fix ? { fix: error.fix } : {}), ...(error.again ? { again: true as const } : {}) };
  const said = error instanceof Error ? error.message.trim() : '';
  if (error instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(said)) return { again: true, message: 'God’s Eye could not reach this source. Check the connection and try again.' };
  if (error instanceof Error && error.name === 'TimeoutError') return { again: true, message: 'The source did not answer in time. It often works a minute later.' };
  return { again: true, message: said && said.length < 300 ? said : 'This step did not work. Try again.' };
};

export type FlowMessage = { title: string; text: string; open?: FlowOpen; private: boolean; runId: string; about?: string; level?: 'success' | 'info' | 'warning' | 'error' };
export type StepContext = {
  flow: Pick<Flow, 'id' | 'name' | 'model'>;
  step: FlowStep;
  /** What the last step that worked gave, or what started the run. */
  input: FlowItem[];
  /** False for the first step that works on nothing yet. */
  follows: boolean;
  run: { id: string; try: boolean; why: FlowRunWhy; cause?: string; startedAt: number };
  /** The steps before this one, nearest first. */
  earlier: string[];
  /** What the steps before say they did, for the message of "Tell me". */
  parts: { text: string; open?: FlowOpen }[];
  services: FlowServices;
  signal: AbortSignal;
  progress(sentence: string): void;
};
export type StepResult = {
  /** What the next step works on. */
  items: FlowItem[];
  count: number;
  /** Everything that matched, when the step keeps fewer. */
  total?: number;
  /** The first line that a person reads, when it is not the first line of the result: a plain list starts with a notice. */
  line?: string;
  sentence: string;
  /** Of `items`, what this step gave itself, when that is not all of them. */
  made?: FlowItem[];
  /** The things that it saved, each with the ID of its owner. */
  saved?: FlowMade[];
  /** What the screen shows; the first items when absent. */
  preview?: FlowItem[];
  open?: FlowOpen;
  note?: string;
  /** Its words in the result line of the run: "Found 13 stories from 9 sources." */
  part?: string;
  /** In a try: this step would write or use a model, so it only says what it would do. */
  plan?: true;
};
type Work = (context: StepContext) => Promise<StepResult>;

const text = (step: FlowStep, name: string) => String(step.settings[name] ?? '').trim();
const number = (step: FlowStep, name: string) => Number(step.settings[name]) || 0;
const label = (step: FlowStep, name: string) => controlText(stepKind(step.kind).controls[name], step.settings[name]).text;
const automatic = (context: StepContext) => context.run.why !== 'hand';
const top = (items: FlowItem[]) => items.slice(0, FLOW_LIMITS.items);
const from = (count: number, one: string, many: string, publishers: number) => `${plural(count, one, many)}${publishers ? ` from ${plural(publishers, 'publisher')}` : ''}`;
const joined = (notes: (string | undefined | false)[]) => notes.filter(Boolean).join(' ') || undefined;
const PRIVATE = (count: number) => count ? `${plural(count, 'private message')} ${count === 1 ? 'was' : 'were'} left out.` : '';
const splitPrivate = (items: FlowItem[]) => ({ open: items.filter(item => !item.private), hidden: items.filter(item => item.private).length });
/** Makes sure that a result carries text only inside its limit. */
const tidy = (item: FlowItem): FlowItem => item.text && item.text.length > FLOW_LIMITS.itemText && item.kind !== 'report' && item.kind !== 'text' ? { ...item, text: cutText(item.text, FLOW_LIMITS.itemText) } : item;

async function onlyFresh<T extends FlowItem>(context: StepContext, items: T[]) {
  if (!onlyNew(context.step) || !automatic(context) || !items.length) return { items, known: 0 };
  const unseen = new Set(await context.services.fresh(context.flow.id, items.map(seenKey), context.signal));
  const kept = items.filter(item => unseen.has(seenKey(item)));
  return { items: kept, known: items.length - kept.length };
}
const NOTHING_NEW = 'Nothing new since the last run.';
const symbolsOf = (context: StepContext) => {
  const chosen = text(context.step, 'symbols').split(/[\s,;]+/).map(symbol => symbol.replace(/^\$/, '').toUpperCase()).filter(Boolean);
  const symbols = [...new Set(chosen.length ? chosen.flatMap(symbol => symbol === WHOLE_WATCHLIST ? context.services.watchlist() : [symbol]) : context.services.watchlist())];
  if (!symbols.length) throw new StepProblem('Your watchlist is empty. Add a stock to it, or write the symbols in this step.', { app: 'alco', title: 'Stock Desk', label: 'Open Stock Desk' });
  return symbols;
};
/** What a model step will give, for the steps after it in a try: they count and name it as a run does. */
export const planned = (context: Pick<StepContext, 'step' | 'input'>, kind: 'report' | 'text', title: string): Pick<StepResult, 'items' | 'made' | 'count' | 'plan'> => { const item: FlowItem = { id: `plan:${context.step.id}`, kind, title, plan: true }; return { items: top([item, ...context.input]), made: [item], count: 0, plan: true }; };
export const subjectOf = (context: Pick<StepContext, 'step' | 'flow'>) => text(context.step, 'title') || context.flow.name;

const work: Record<StepKindId, Work> = {
  async 'find-news'(context) {
    const { step, services, signal } = context, words = text(step, 'words'), hours = number(step, 'hours'), limit = number(step, 'count');
    context.progress(`Looking for news about ${words}.`);
    const without = text(step, 'without'), publishers = text(step, 'publishers').split(',').map(name => name.trim().toLowerCase()).filter(Boolean), since = context.run.startedAt - hours * 3_600_000;
    const all = await services.findNews({ words, hours, limit: FLOW_LIMITS.items, without, publishers: text(step, 'publishers') }, signal), pages = new Set<string>();
    const matching = inOrder(all).filter(item => {
      const at = itemTime(item), key = seenKey(item);
      if (at === null || at < since || pages.has(key)) return false;
      if (without && holdsPhrase(`${item.title} ${item.text || ''}`, without)) return false;
      if (publishers.length && !publishers.some(name => (item.source || '').toLowerCase().includes(name))) return false;
      pages.add(key);
      return true;
    });
    const { items: fresh, known } = await onlyFresh(context, matching);
    if (!fresh.length) return { items: [], count: 0, sentence: known ? NOTHING_NEW : `No stories about ${words} from the last ${label(step, 'hours')}.`, part: known ? NOTHING_NEW : `Found no stories about ${words}.` };
    let items = fresh.slice(0, limit), unread = 0;
    if (!context.run.try) {
      items = await services.keepNews(items, signal);
      if (step.settings.read) {
        // The first five stories are read in full, three at a time; the others keep the publisher's summary.
        const first = items.slice(0, 5), texts = new Map<string, FlowItem>();
        let next = 0, done = 0;
        await Promise.all(Array.from({ length: Math.min(3, first.length) }, async () => {
          while (next < first.length) {
            const item = first[next++];
            try { texts.set(item.id, await services.readPage({ url: item.url || '', item }, true, signal)); } catch (error) { if (signal.aborted) throw error; unread += 1; }
            context.progress(`Read ${++done} of ${first.length} stories.`);
          }
        }));
        items = items.map(item => texts.get(item.id) || item);
      }
    }
    const sources = publishersOf(items).length, more = fresh.length - items.length;
    return {
      items: items.map(tidy), count: items.length, total: fresh.length, sentence: `${from(items.length, 'story', 'stories', sources)}.`, part: `Found ${from(items.length, 'story', 'stories', sources)}.`,
      note: joined([more > 0 && `${plural(more, 'more story', 'more stories')} matched; this step keeps ${limit}.`, unread > 0 && `The full text of ${plural(unread, 'story', 'stories')} could not be read, so the publisher’s summary is used.`]),
    };
  },
  async 'check-stocks'(context) {
    const { step, services, signal } = context, symbols = symbolsOf(context).slice(0, FLOW_LIMITS.items), least = number(step, 'moved');
    context.progress(`Reading ${plural(symbols.length, 'price')}.`);
    const quotes = await services.quotes(symbols, signal), move = (item: FlowItem) => item.changePercent ?? Number.parseFloat(item.figures?.find(figure => figure.label === 'Change')?.value || '');
    if (!quotes.length) throw new StepProblem('No price came back for these stocks. The exchange data may be closed or busy; try again in a moment.');
    const size = { moved: Math.abs, up: (value: number) => value, down: (value: number) => -value }[text(step, 'sort')], sized = (item: FlowItem) => { const value = size!(move(item)); return Number.isFinite(value) ? value : -Infinity; };
    const unmeasured = least ? quotes.filter(item => !Number.isFinite(move(item))).length : 0;
    if (unmeasured === quotes.length) throw new StepProblem('Prices arrived without percentage changes. This threshold could not be checked.');
    const coverage = unmeasured ? `No percentage change was available for ${plural(unmeasured, 'stock')}.` : '';
    const ordered = size ? [...quotes].sort((a, b) => sized(b) - sized(a) || 0) : quotes;
    const above = least ? ordered.filter(item => Math.abs(move(item)) >= least) : ordered, missing = symbols.length - quotes.length, { items: moved, known } = await onlyFresh(context, above);
    if (!moved.length && known) return { items: [], count: 0, sentence: NOTHING_NEW, part: NOTHING_NEW };
    if (!moved.length) return { items: [], count: 0, sentence: `None of ${plural(quotes.length - unmeasured, 'stock')} moved ${least}% or more.`, part: `No measured stock moved ${least}% or more.`,
      note: joined([coverage, missing > 0 && `No price was found for ${plural(missing, 'symbol')}.`]) };
    let news: FlowItem[] = [], failed = false;
    if (step.settings.news) {
      context.progress('Reading the newest stories about them.');
      try { news = await services.companyNews(moved.slice(0, 6).map(item => item.symbol!).filter(Boolean), signal); } catch (error) { if (signal.aborted) throw error; failed = true; }
    }
    const up = moved.filter(item => move(item) > 0).length, down = moved.filter(item => move(item) < 0).length;
    const direction = [up && `${up} up`, down && `${down} down`].filter(Boolean).join(', ');
    // A limit drops stocks: the sentence says how many were looked at, so that nobody takes the rest for lost.
    const kept = !least ? plural(moved.length, 'stock') : known ? `${plural(moved.length, 'more stock')} moved ${least}% or more` : `${moved.length < quotes.length ? `${moved.length} of ` : ''}${plural(quotes.length, 'stock')} moved ${least}% or more`;
    const line = `${kept}${direction ? `: ${direction}` : ''}${news.length ? `, with ${plural(news.length, 'story', 'stories')} about them` : ''}.`;
    return { items: top([...moved, ...news]).map(tidy), count: moved.length, sentence: line, part: least ? line : `Checked ${line}`, note: joined([coverage, missing > 0 && `No price was found for ${plural(missing, 'symbol')}.`, failed && 'The stories about them could not be read.']) };
  },
  async 'unusual-trading'(context) {
    const { step, services, signal } = context, symbols = symbolsOf(context), times = number(step, 'times');
    context.progress(`Comparing the volume of ${plural(Math.min(symbols.length, 48), 'stock')} with normal days.`);
    const { items: all, checked } = await services.trading(symbols.slice(0, 48), signal);
    if (!checked) throw new StepProblem('No trading data came back for these stocks. Try again in a moment.');
    const { items: above, known } = await onlyFresh(context, all.filter(item => item.times >= times)), found = above.sort((a, b) => b.times - a.times).slice(0, number(step, 'count')).map(({ times: _times, ...item }) => item);
    const note = joined(['Volumes come from the exchange; the direction of large trades is an estimate.', symbols.length > 48 && `Only the first 48 of ${symbols.length} stocks were checked.`]);
    if (!found.length && known) return { items: [], count: 0, sentence: NOTHING_NEW, part: NOTHING_NEW };
    if (!found.length) return { items: [], count: 0, sentence: `None of ${plural(checked, 'stock')} traded ${times} times normal or more.`, part: 'Found no unusual trading.', note };
    return { items: found.map(tidy), count: found.length, total: above.length, sentence: `${plural(found.length, 'stock')} of ${checked} traded ${times} times normal or more.`, part: `Found unusual trading in ${plural(found.length, 'stock')}.`, note };
  },
  async 'read-apps'(context) {
    const { step, services, signal } = context, words = text(step, 'words'), hours = number(step, 'hours'), since = context.run.startedAt - hours * 3_600_000;
    context.progress('Reading your connected apps.');
    const all = (await services.appItems({ hours, important: step.settings.level === 'important' }, signal)).filter(item => { const at = itemTime(item); return at !== null && at >= since && (!words || holdsPhrase(itemText(item), words)); });
    const { items: fresh, known } = await onlyFresh(context, inOrder(all)), items = fresh.slice(0, number(step, 'count'));
    if (!items.length) return { items: [], count: 0, sentence: known ? NOTHING_NEW : `No items from the last ${label(step, 'hours')}.`, part: known ? NOTHING_NEW : 'Found nothing in your connected apps.' };
    const line = plural(items.length, 'item'), more = fresh.length - items.length;
    return { items: items.map(tidy), count: items.length, total: fresh.length, sentence: `${line}.`, part: `Read ${line}.`, note: more > 0 ? `${plural(more, 'more item')} matched; this step keeps ${items.length}.` : undefined };
  },
  async 'read-memory'(context) {
    const { step, services, signal } = context, words = text(step, 'words'), exact = text(step, 'record');
    context.progress('Looking in Memory.');
    if (exact) {
      const item = await services.record(exact, signal);
      if (!item) throw new StepProblem('This item is not in Memory any more. Choose words to find in Memory in this step.');
      return { items: [tidy(item)], count: 1, sentence: `The item “${clip(item.title, 120)}”.`, part: `Read “${clip(item.title, 120)}” from Memory.` };
    }
    const items = await services.records({ words, kind: text(step, 'kind') || 'all', limit: number(step, 'count') }, signal);
    if (!items.length) return { items: [], count: 0, sentence: `Memory has no items about ${words}.`, part: `Found nothing about ${words} in Memory.` };
    return { items: items.map(tidy), count: items.length, sentence: `${plural(items.length, 'item')} in Memory about ${words}.`, part: `Read ${plural(items.length, 'item')} from Memory.` };
  },
  async 'read-page'(context) {
    const url = text(context.step, 'address'), address = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    if (!URL.canParse(address) || !new URL(address).hostname.includes('.')) throw new StepProblem('This is not a web address. Write one such as https://example.com/story.');
    context.progress('Reading the page.');
    const item = await context.services.readPage({ url: address }, false, context.signal);
    const long = (item.text || '').split(/\s+/).filter(Boolean).length;
    if (!long) throw new StepProblem('The page has no text that the reader can use. It may need a sign-in or a payment.');
    return { items: [tidy(item)], count: 1, sentence: `“${clip(item.title, 160)}”, ${plural(long, 'word')}.`, part: `Read “${clip(item.title, 120)}”.` };
  },
  async research(context) {
    const { step, services, signal, input } = context, question = text(step, 'question'), { open } = splitPrivate(input);
    if (context.run.try) return { ...planned(context, 'text', clip(question, 200)), sentence: `It will ask an AI model: ${clip(question, 200)}`, preview: [], note: open.length ? `It also gets ${plural(open.length, 'result')} from the step before.` : undefined };
    const model = await services.model(context.flow.model, signal);
    context.progress(`${named(model).replace(/^a/, 'A')} is looking for the answer.`);
    const answer = await services.research({ question, items: open, model }, context.progress, signal);
    return answered(context, answer, clip(question, 200), model, splitPrivate(input).hidden, 'Answered the question');
  },
  async 'ask-model'(context) {
    const { step, services, signal, input } = context, task = text(step, 'task'), { open, hidden } = splitPrivate(input);
    if (!open.length) return { items: input, count: 0, sentence: 'Only private messages were found, so no AI model is asked.', preview: [] };
    if (context.run.try) return { ...planned(context, 'text', clip(task.charAt(0).toUpperCase() + task.slice(1), 200)), sentence: `It will ask an AI model to ${clip(task, 200)}, with ${plural(open.length, 'result')}.`, preview: [], note: PRIVATE(hidden) || undefined };
    const model = await services.model(context.flow.model, signal);
    context.progress(`${named(model).replace(/^a/, 'A')} is working with ${plural(open.length, 'result')}.`);
    return answered(context, await services.ask({ task, items: open, model }, signal), clip(task.charAt(0).toUpperCase() + task.slice(1), 200), model, hidden, `Asked ${named(model)}`);
  },
  async 'people-places'(context) {
    const { step, services, signal, input } = context, what = text(step, 'what'), limit = number(step, 'count');
    const there = input.filter(item => !item.plan);
    if (!there.length) return { items: input, count: 0, plan: true, sentence: 'It will collect the names in the answer.', preview: [] };
    context.progress('Collecting the names in the results.');
    const { items: all } = await services.names(there, signal);
    const typed = all.filter(item => what === 'all' ? true : kindOfName(item) === what), untyped = typed.filter(item => kindOfName(item) === 'name').length, items = typed.slice(0, limit);
    if (!items.length) return { items: [], count: 0, sentence: 'The sources name nobody that the app knows.', part: 'Found no names.' };
    const count = (kind: string) => items.filter(item => kindOfName(item) === kind).length;
    const said = [[count('person'), 'person', 'people'], [count('organization'), 'organization', 'organizations'], [count('place'), 'place', 'places'], [count('name'), 'other name', 'other names']].filter(([many]) => many).map(([many, one, more]) => plural(many as number, one as string, more as string));
    const line = said.length < 2 ? said.join('') : `${said.slice(0, -1).join(', ')} and ${said.at(-1)}`;
    return { items, count: items.length, total: typed.length, sentence: `${line}.`, part: `Found ${line}.`, note: joined([typed.length > items.length && `${plural(typed.length - items.length, 'more name')} were found; this step keeps ${limit}.`, untyped > 0 && 'For some names the sources do not say if it is a person, a place or an organization.']) };
  },
  async timeline(context) {
    const { step, services, signal, input } = context, order = step.settings.order === 'oldest' ? 'oldest' : 'newest', found = input.filter(item => item.kind !== 'text' && item.kind !== 'report' && item.kind !== 'file');
    const dated = found.filter(item => itemTime(item) !== null), undated = found.length - dated.length, items = inOrder(dated, order);
    const note = undated ? `${plural(undated, 'result')} ${undated === 1 ? 'has' : 'have'} no date, so ${undated === 1 ? 'it is' : 'they are'} not on the timeline.` : undefined;
    if (!items.length) return { items: input, count: 0, sentence: 'None of the results has a date, so there is no timeline.', part: 'Found no dates for a timeline.', preview: [], note };
    const line = `${plural(items.length, 'event')}, ${datesOf(items)}.`;
    if (context.run.try) return { items: [...items, ...input.filter(item => !dated.includes(item))], count: items.length, plan: true, sentence: `It will add ${items.length === 1 ? 'this one' : `these ${items.length}`} to the timeline “${context.flow.name}”.`, preview: items, note: joined([note, SAME]) };
    context.progress('Saving the timeline.');
    const saved = await services.saveTimeline({ flowId: context.flow.id, name: context.flow.name, items, order }, signal);
    return { items: top([...items, ...input.filter(item => !dated.includes(item))]), count: items.length, preview: items, made: items, sentence: saved.total > items.length ? `${line} The timeline “${context.flow.name}” now has ${plural(saved.total, 'event')}.` : line, part: `Added ${plural(items.length, 'event')} to the timeline “${context.flow.name}”.`, open: saved.open, saved: saved.made, note: joined([note, automatic(context) && SAME, saved.waiting && WAITING]) };
  },
  async 'keep-only'(context) {
    const { step, input } = context, words = text(step, 'words'), hours = number(step, 'hours'), without = text(step, 'without'), limit = number(step, 'count'), since = context.run.startedAt - hours * 3_600_000;
    const nothing = !words && !hours && !without && !limit;
    const kept = input.filter(item => {
      const said = itemText(item), at = itemTime(item);
      return (!words || holdsPhrase(said, words)) && (!without || !holdsPhrase(said, without)) && (!hours || (at !== null && at >= since));
    });
    const items = limit ? kept.slice(0, limit) : kept, dropped = input.length - items.length;
    return { items, count: items.length, total: kept.length, sentence: dropped ? `Kept ${items.length} of ${input.length}.` : `Kept all ${input.length}.`, part: nothing ? undefined : `Kept ${items.length} of them.`, note: nothing ? 'Without a word or a time, this step keeps everything.' : undefined };
  },
  async report(context) {
    const { step, services, signal, input } = context, title = subjectOf(context), byModel = usesModel(step), { open, hidden } = splitPrivate(input), results = open.filter(item => item.kind !== 'report' && item.kind !== 'file');
    const { sources, citations, mark, said } = cite(results), counted = sources.length ? plural(sources.length, 'source') : plural(results.length, 'result');
    if (context.follows && !open.length) return { items: input, count: 0, sentence: hidden ? 'Only private messages were found, so no report is made.' : 'Nothing to work on.', preview: [] };
    if (context.run.try) return { ...planned(context, 'report', title), preview: [], sentence: byModel ? `It will ask an AI model to write a report about ${title}, with ${counted}.` : `It will make a plain list about ${title}, with ${counted}.`, note: PRIVATE(hidden) || undefined };
    if (!byModel) {
      context.progress('Making the list.');
      const marked = outline({ title, items: results, notes: hidden ? [PRIVATE(hidden)] : [], mark, said });
      const kept = await services.saveReport({ inputs: results, id: stepId(context), title, markdown: marked, question: `A plain list about ${title}, made without an AI model.`, citations }, signal), place = kept.open;
      const item: FlowItem = { id: `report:${stepId(context)}`, kind: 'report', title, ...(kept.sourcePins?.length ? { sourcePins: kept.sourcePins } : {}), text: marked.replace(/\[C(\d{1,3})\]/g, '[$1]'), source: 'Report Studio', open: place, ...(sources.length ? { sources } : {}) };
      return { items: top([item, ...input]), made: [item], saved: kept.made, count: 1, preview: [item], line: firstLine([...results.filter(entry => entry.kind === 'text'), ...inOrder(results.filter(entry => entry.kind !== 'text'))]), open: place, sentence: `A plain list with ${counted}, made without an AI model.`, part: `Made a plain list with ${counted}.`, note: joined([PRIVATE(hidden), kept.notice || (kept.waiting && WAITING)]) };
    }
    const model = await services.model(context.flow.model, signal), ask = text(step, 'ask') || 'what happened, what is confirmed by whom, what is not confirmed, and what to watch next';
    context.progress(`${named(model).replace(/^a/, 'A')} is writing the report.`);
    const answer = await services.research({ question: `Write a report about ${title}. It should answer: ${ask}`, items: open, model, report: title }, context.progress, signal), numbers = numbersOf(answer);
    const kept = await services.saveReport({ sourcePins: answer.sourcePins, id: stepId(context), title, markdown: numbers.marked, question: `Report about ${title}: ${ask}`, citations: numbers.citations }, signal), place = kept.open;
    const item: FlowItem = { id: `report:${stepId(context)}`, kind: 'report', title, text: numbers.text, source: named(model), open: place, ...(answer.sourcePins?.length ? { sourcePins: answer.sourcePins } : {}), ...(numbers.sources.length ? { sources: numbers.sources } : {}) }, with_ = numbers.sources.length ? ` with ${plural(numbers.sources.length, 'source')}` : '';
    return { items: top([item, ...input]), made: [item], saved: kept.made, count: 1, preview: [item], open: place, sentence: `A report by ${named(model)}${with_}.`, part: `Wrote a report${with_}.`, note: joined([PRIVATE(hidden), LEFT(answer.left), kept.notice || (kept.waiting && WAITING)]) };
  },
  async 'save-memory'(context) {
    const { step, services, signal, input } = context, last = step.settings.what === 'all' ? undefined : context.earlier.find(id => input.some(item => item.by === id && item.kind !== 'file'));
    // "The result of the step before" is what the nearest step gave that gave something; a message or a map only passes it on.
    const chosen = last ? input.filter(item => item.by === last) : input, results = chosen.filter(item => item.kind !== 'report' && item.kind !== 'file'), report = chosen.find(item => item.kind === 'report');
    // Report Studio keeps its reports in Memory itself.
    const keeps = [...(report ? [report] : []), ...results];
    if (context.run.try) return { items: input, count: keeps.length, plan: true, sentence: `It will keep ${countedWords(keeps)} in Memory.`, preview: keeps };
    if (!results.length && report) return { items: input, count: 1, preview: [report], open: report.open, ...(typeof report.open?.data?.reportId === 'string' ? { saved: [{ kind: 'report' as const, id: report.open.data.reportId, title: report.title, open: report.open }] } : {}), sentence: 'The report is in Memory.', part: 'Saved the report to Memory.' };
    if (!results.length) return { items: input, count: 0, sentence: 'Nothing to work on.', preview: [] };
    context.progress(`Saving ${plural(results.length, 'result')}.`);
    const kept = await services.keepNews(results, signal), title = `${context.flow.name}, ${new Date(context.run.startedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`;
    const summary = `${plural(kept.length, 'result')}${publishersOf(kept).length ? ` from ${plural(publishersOf(kept).length, 'publisher')}` : ''}, saved by the workflow “${context.flow.name}”.`;
    const saved = await services.saveRecords({ id: stepId(context), title, summary, markdown: textFile(title, kept), items: kept }, signal);
    const byId = new Map(kept.map(item => [item.id, item])), all = [...(report ? [report] : []), ...kept], line = `Saved ${countedWords(all)} to Memory.`;
    return { items: input.map(item => byId.get(item.id) || item), count: all.length, preview: all, open: saved.open, saved: saved.made, sentence: line, part: line, note: saved.waiting ? WAITING : undefined };
  },
  async 'save-file'(context) {
    const { step, services, signal, input } = context, csv = step.settings.format === 'csv', { open, hidden } = splitPrivate(input), rows = open.filter(item => item.kind !== 'file' && (!csv || (item.kind !== 'report' && item.kind !== 'text')));
    const day = new Date(context.run.startedAt), name = (text(step, 'name') || `${context.flow.name} ${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\.(md|csv|txt)$/i, '').replace(/\s+/g, ' ').trim(), file = `${name}.${csv ? 'csv' : 'md'}`;
    const line = csv ? plural(rows.length, 'row') : plural(rows.length, 'result');
    if (context.run.try) return { items: input, count: 0, plan: true, sentence: `It will save ${line} as “${file}” in Unified Files.`, preview: [], note: PRIVATE(hidden) || undefined };
    if (!rows.length) return { items: input, count: 0, sentence: hidden ? 'Only private messages were found, so no file was made.' : 'Nothing to work on.', preview: [] };
    context.progress('Saving the file.');
    const body = csv ? table(rows) : textFile(name, rows), kept = await services.saveFile({ id: stepId(context), name: file, type: csv ? 'text/csv' : 'text/markdown', text: body, items: rows }, signal), place = kept.open;
    const item: FlowItem = { id: `file:${stepId(context)}`, kind: 'file', title: file, ...(kept.sourcePins?.length ? { sourcePins: kept.sourcePins } : {}), text: csv ? `\`\`\`\n${body.slice(0, 3_000)}\n\`\`\`` : body, source: 'Unified Files', open: place };
    return { items: top([item, ...input]), made: [item], saved: kept.made, count: 1, preview: [item], open: place, sentence: `“${file}”, ${line}.`, part: `Saved the file “${file}”.`, note: PRIVATE(hidden) || undefined };
  },
  async 'show-map'(context) {
    const { services, signal, input } = context;
    context.progress('Looking for the places of the results.');
    const all = input.filter(item => item.kind !== 'report' && item.kind !== 'text' && item.kind !== 'file'), found = await services.places(all, signal), placed = found.filter(item => item.place), missing = all.length - placed.length;
    const note = missing > 0 ? `${plural(missing, 'result')} ${missing === 1 ? 'has' : 'have'} no place in the source, so ${missing === 1 ? 'it is' : 'they are'} not on the map.` : undefined;
    if (!placed.length) return { items: input, count: 0, sentence: 'None of the results has a real place, so nothing was put on the map.', part: 'Found no places for the map.', preview: [] };
    const line = `${plural(placed.length, 'place')} on World Map.`;
    if (context.run.try) return { items: input, count: placed.length, plan: true, sentence: `It will show ${line}`, preview: placed, note };
    const saved = await services.saveMap({ flowId: context.flow.id, name: context.flow.name, items: placed }, signal), byId = new Map(placed.map(item => [item.id, item]));
    return { items: input.map(item => byId.get(item.id) || item), count: placed.length, preview: placed, open: saved.open, saved: saved.made, sentence: line, part: `Put ${plural(placed.length, 'result')} on the map.`, note: joined([note, saved.waiting && WAITING]) };
  },
  async 'tell-me'(context) {
    const { step, services, input, flow } = context, own = text(step, 'message'), said = context.parts.map(part => part.text), first = input[0];
    const automaticWords = said.join(' ') || (context.run.cause ? `New: ${context.run.cause}${first?.source ? `, ${first.source}` : ''}.` : first ? `${first.title}${first.source ? `, ${first.source}` : ''}.` : 'The workflow is done.');
    const message = own || automaticWords, open = [...context.parts].reverse().find(part => part.open)?.open || first?.open;
    const item: FlowItem = { id: `message:${stepId(context)}`, kind: 'alert', title: flow.name, text: message, source: 'Notifications', ...(open ? { open } : {}) };
    if (context.follows && !input.length && !step.settings.empty) return { items: [], count: 0, sentence: 'Nothing was found, so no message was shown.', preview: [] };
    if (context.run.try) return { items: input, count: 0, plan: true, sentence: `It will tell you: ${message}`, preview: [item] };
    const note = await services.tell({ title: flow.name, text: message, open, private: input.some(entry => entry.private), runId: context.run.id });
    return { items: input, count: 1, preview: [item], ...(note ? { saved: [{ kind: 'notification' as const, id: note, title: flow.name, ...(open ? { open } : {}) }] } : {}), sentence: note ? `Told you: ${message}` : 'You had the message of this run already.' };
  },
};
const WAITING = 'Memory is still writing it.', SAME = 'Each run adds to this same timeline.';
const LEFT = (count: number) => count ? `${plural(count, 'item')} that AI models may not read ${count === 1 ? 'was' : 'were'} left out.` : '';
const stepId = (context: StepContext) => `${context.run.id}-${context.step.id}`;
/** person, organization, place, or "name" when no source says which. */
const kindOfName = (item: FlowItem) => item.kind === 'place' ? 'place' : item.figures?.find(figure => figure.label === 'Kind')?.value.toLowerCase() || 'name';

/** The words of an AI model with its numbered sources: the same numbers in the list, the page and the report. */
function answered(context: StepContext, answer: Answer & { left: number }, title: string, model: Resolved, hidden: number, part: string): StepResult {
  const { text: said, sources } = numbersOf(answer), item: FlowItem = { ...(answer.sourcePins?.length ? { sourcePins: answer.sourcePins } : {}), id: `answer:${stepId(context)}`, kind: 'text', title, text: said, source: named(model), ...(sources.length ? { sources } : {}) };
  const known = new Set(context.input.map(seenKey)), found = sources.filter(entry => !known.has(seenKey(entry))), counted = sources.length ? ` with ${plural(sources.length, 'source')}` : '';
  return { items: top([item, ...context.input, ...found]), made: [item], count: 1, preview: [item, ...sources].slice(0, FLOW_LIMITS.preview), sentence: `An answer by ${named(model)}${counted}.`, part: `${part}${counted}.`, note: joined([PRIVATE(hidden), LEFT(answer.left)]) };
}
const named = (model: Resolved) => `an AI model (${model.name})`;
/** A source needs a name, a date and the place that opens it; its text stays with the result itself. */
const bare = ({ text: _text, sources: _sources, by: _by, ...item }: FlowItem): FlowItem => item;
function numbersOf(answer: Answer) {
  const { text: said, marked, order } = numbered(answer.text, answer.citations);
  return { text: said, marked, sources: order.map(index => bare(answer.items[index])), citations: order.map((index, place) => ({ ...answer.citations[index], id: `C${place + 1}` })) };
}
/** The numbered source list of a plain list: first the sources of the answers in it, then the results, newest first. */
function cite(items: FlowItem[]) {
  const numbers = new Map<string, number>(), sources: FlowItem[] = [], citations: ReportCitation[] = [];
  const add = (item: FlowItem) => {
    const record = item.memory?.objectId, story = item.memory?.articleId, key = seenKey(item);
    if (numbers.has(key) || (!record && !story && !item.url)) return;
    sources.push(bare(item)); numbers.set(key, sources.length);
    citations.push({ id: `C${sources.length}`, provider: record ? 'memory' : 'news', remoteId: clip(record || story || key, 256), title: clip(item.title, 1_000), ...(item.url ? { url: item.url.slice(0, 4_000) } : {}), ...(item.picture && item.picture.length < 4_000 ? { image: item.picture } : {}), ...(item.source ? { author: clip(item.source, 500) } : {}), ...(item.at ? { date: item.at.slice(0, 100) } : {}) });
  };
  const answers = items.filter(item => item.kind === 'text' || item.kind === 'report');
  for (const answer of answers) answer.sources?.forEach(add);
  inOrder(items.filter(item => !answers.includes(item))).forEach(add);
  const mark = (item: FlowItem | undefined) => item && numbers.has(seenKey(item)) ? `[C${numbers.get(seenKey(item))}]` : '';
  return { sources, citations, mark: (item: FlowItem) => mark(item) && ` ${mark(item)}`, said: (item: FlowItem) => (item.text || '').replace(/([ \t]*)\[(\d{1,3})\](?!\()/g, (_all, space: string, number: string) => { const found = mark(item.sources?.[Number(number) - 1]); return found ? space + found : ''; }) };
}

export const NOTHING = 'Nothing to work on.';
/** Runs one step. A step after an empty one has nothing to do, so it costs nothing: no read, no model. */
export async function runStep(context: StepContext): Promise<StepResult> {
  const { step, input, follows } = context, takes = stepKind(step.kind).takes.length > 0;
  if (takes && !input.length && step.kind !== 'tell-me' && (follows || step.kind !== 'research')) return { items: [], count: 0, sentence: follows ? NOTHING : 'This step works with the results of a step before it. Add one that gets something.', preview: [] };
  const result = await work[step.kind](context);
  context.signal.throwIfAborted();
  const made = new Set((result.made ?? (stepKind(step.kind).group === 'get' || step.kind === 'keep-only' || step.kind === 'people-places' ? result.items : [])).map(item => item.id));
  const items = !made.size ? result.items : result.items.map(item => made.has(item.id) ? { ...item, by: step.id } : item);
  // A second "get" step adds to what the steps before it found; it does not take their place.
  if (!takes && input.length) return { ...result, preview: result.preview ?? result.items, items: top([...new Map([...items, ...input].map(item => [item.id, item])).values()]) };
  return { ...result, items };
}
/** The line of a step until it says more. */
export const STARTING: Record<StepKindId, string> = {
  'find-news': 'Looking for news.', 'check-stocks': 'Reading prices.', 'unusual-trading': 'Comparing volumes.', 'read-apps': 'Reading your connected apps.', 'read-memory': 'Looking in Memory.', 'read-page': 'Reading the page.',
  research: 'Looking for the answer.', 'ask-model': 'Asking the AI model.', 'people-places': 'Collecting names.', timeline: 'Putting the results in order.', 'keep-only': 'Checking each result.',
  report: 'Making the report.', 'save-memory': 'Saving to Memory.', 'save-file': 'Saving the file.', 'show-map': 'Looking for places.', 'tell-me': 'Telling you.',
};
