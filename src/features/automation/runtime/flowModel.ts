/**
 * Workflows and automations: the shapes every part shares (21 Dec 2026). No React, no store, no request.
 *
 * - A workflow (`Flow`) is a short list of steps in plain verbs. Each step takes what the step before it found.
 * - An automation is a workflow with a `when` other than "by hand"; `on` is its one switch.
 * - A step is a sentence with a few controls in it ("Find news about **Panama ports** from the last **3 days**").
 *   The catalogue below holds the words, the controls, what a step needs, what it gives, and what fits after it.
 * - A run (`FlowRun`) holds one line for each step with its true state, true count and first few results.
 *
 * Who does what: `flowClient.ts` is what a screen calls; `flowRunner.ts` runs the steps in the app window with the
 * features' own services (`flowServices.ts`, `flowSteps.ts`); `server/flowStore.ts` keeps flows, due times and runs;
 * `ui/FlowHost.tsx` takes due work in any open app window. Nothing here is a second research store: what a run finds and
 * makes is kept by Unified Memory, Report Studio, Unified Files, Timeline and Alerts.
 */

// --- Limits (the server enforces the same ones) -------------------------------------------------------------------------
export const FLOW_LIMITS = {
  /** A workflow of the former builder keeps up to `oldSteps`; nothing can be added to it above `steps`. */
  steps: 12, oldSteps: 40, name: 120, about: 600, text: 2_000, flows: 200,
  /** Runs kept: the newest of each flow, and of all flows together. */
  runsPerFlow: 20, runs: 400,
  /** Items one step passes on, and the text kept of each; the results shown of a step, and the text of a shown result. */
  items: 60, itemText: 6_000, preview: 12, previewText: 4_000,
  /** The shortest time between two runs by time. */
  everyMinutes: 15,
} as const;

// --- When ---------------------------------------------------------------------------------------------------------------
/** 0 is Sunday, as in `Date.getDay()`. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type FlowWhen =
  | { kind: 'hand' }
  /** Every N minutes (15 minutes to 24 hours), counted from the time it was switched on. */
  | { kind: 'every'; minutes: number }
  /** At HH:MM local time on these days. No days means every day; [1,2,3,4,5] is every weekday. */
  | { kind: 'daily'; at: string; days: Weekday[] }
  /** When a newly received news story holds one (or each) of these words, or belongs to one of these feed topics. */
  | { kind: 'story'; words: string[]; match: 'any' | 'all'; topics: string[] }
  /** When an Alerts rule raises an alert. An empty `ruleId` means any alert. */
  | { kind: 'alert'; ruleId: string; ruleName: string }
  /** Once each time the app starts. */
  | { kind: 'open' };
export type FlowWhenKind = FlowWhen['kind'];

// --- Flow ---------------------------------------------------------------------------------------------------------------
export type FlowModelChoice = { engine: 'codex' | 'opencode'; model: string; effort?: string; /** The readable name. */ name?: string };
export type FlowValue = string | number | boolean;
export type FlowStep = { id: string; kind: StepKindId; settings: Record<string, FlowValue> };
/** Where a flow came from. An old saved workflow or automation keeps its old record; the flow only points at it. */
export type FlowOrigin =
  | { kind: 'made' }
  | { kind: 'recipe'; id: string }
  /** `lost`: one that this app could not read. It stands in the list, off and without steps, until the person fills or
   * deletes it. `about`: the description that the person wrote for it. */
  | { kind: 'old-workflow' | 'old-automation'; id: string; lost?: true; about?: string }
  | { kind: 'from'; feature: string };
export type Flow = {
  id: string;
  name: string;
  steps: FlowStep[];
  when: FlowWhen;
  /** The automation's switch. Always false when `when` is by hand. */
  on: boolean;
  /** The person's answer when an automation with an AI model is switched on: true is "Do it by itself each time", false is
   * "Ask me first" (the model step waits as "Ready for you"). Null: not asked yet, so it cannot be switched on. */
  allowModelAlone: boolean | null;
  /** Null means the model chosen for research in Settings. */
  model: FlowModelChoice | null;
  createdAt: number;
  updatedAt: number;
  origin: FlowOrigin;
};
/** A flow as the saved list shows it. */
export type FlowListItem = Flow & {
  /** The next run by time; null when it has none (by hand, switched off, or started by a story, an alert or opening). */
  nextRunAt: number | null;
  lastRun: FlowRunBrief | null;
  /** The last run that gave something, ready to show without another request. Null when there is none yet. */
  lastResult: FlowLastResult | null;
  /** Runs that are ready for the person, newest first. One from before a change of the steps stays, with `beforeChange`. */
  waiting: FlowRunBrief[];
  /** An old saved item that was not changed yet: it runs as it is, and Save keeps it as a flow beside the old record. */
  old: boolean;
};
export const isAutomation = (flow: Pick<Flow, 'when'>) => flow.when.kind !== 'hand';

// --- What steps pass on -------------------------------------------------------------------------------------------------
export type FlowItemKind = 'article' | 'quote' | 'trade' | 'event' | 'record' | 'entity' | 'place' | 'text' | 'file' | 'report' | 'alert';
/** One result: something a person can recognise and open. Items keep their source, date and Memory identity. */
export type FlowItem = {
  /** Stable for the same thing: the same story found twice has the same ID. */
  id: string;
  kind: FlowItemKind;
  title: string;
  text?: string;
  /** The publisher, provider or app that it came from. */
  source?: string;
  /** ISO time of the thing itself. Absent when the source gives none; never the time of the run. */
  at?: string;
  url?: string;
  picture?: string;
  /** Real coordinates only. */
  place?: { lat: number; lon: number; label: string };
  symbol?: string;
  /** A figure with its unit as the source gives it. */
  figures?: { label: string; value: string }[];
  /** Unified Memory identity, when the thing is a kept record. A story has its article and revision. */
  /** `original`: the complete text of the page, as it was read for this result. */
  memory?: { objectId?: string; articleId?: string; revisionId?: string; original?: { sourceId: string; namespace: string; sha256: string } };
  /** Local acquisition token, distinct from the stable per-symbol result key. No provider response in checkpoints. */
  marketInput?:string;
  /** Unrounded market percentage, used before rendering a price alert. */
  changePercent?: number;
  marketReceipt?:import('../../../shared/universalHandoff').ResolvedUniversalHandoffItem['marketEdition'];
  /** Exact parents of an answer, report or file, carried across workflow checkpoints. */
  sourcePins?: import('../../../shared/canonicalParentPins').CanonicalParentPin[];
  /** Not made yet: a try or a live result shows here what a run will give, such as the report with its title. */
  plan?: true;
  /** A private message or a sensitive record: no model reads it and no report or file holds it. */
  private?: true;
  open?: FlowOpen;
  /** For a report or an answer: its sources in the order of their numbers. "[2]" in `text` is the second one. */
  sources?: FlowItem[];
  /** The step that gave this result. The runner sets it. */
  by?: string;
};
/** Where a result lives. `openFlowResult` opens it. */
export type FlowOpen = { app: string; title: string; label: string; data?: Record<string, unknown> };
/**
 * What a step made, by the ID that its owner knows: a report in Report Studio, a record in Unified Memory, a file in Unified
 * Files, a message in Notifications. `checkMade` says whether it is still there, and `openFlowResult` never opens an empty one.
 */
export type FlowMade = {
  kind: 'report' | 'record' | 'file' | 'notification';
  id: string;
  title: string;
  /** The source under which Unified Memory keeps it: known before Memory has written it, and the same after each run. */
  sourceId?: string;
  open?: FlowOpen;
};
/** `unknown`: its owner did not answer. */
export type FlowMadeState = 'here' | 'gone' | 'unknown';

// --- Runs ---------------------------------------------------------------------------------------------------------------
/**
 * `needs-you`: a model step of an automation waits for one press (`continueRun`), or a question must be answered.
 * `waiting` (a run): it is due and no app window has started it yet.
 */
export type FlowRunState = 'waiting' | 'working' | 'needs-you' | 'done' | 'failed' | 'stopped';
export type FlowStepState = 'waiting' | 'working' | 'needs-you' | 'done' | 'failed' | 'stopped';
export type FlowRunWhy = 'hand' | 'time' | 'missed' | 'story' | 'alert' | 'open';
export type FlowProblem = { message: string; /** A second try can help: show "Try again" first. */ again?: true; /** Where to repair it, when there is such a place. */ fix?: FlowOpen };
export type FlowStepRun = {
  stepId: string;
  kind: StepKindId;
  /** The step as it was when it ran: "Find news about Panama ports from the last 3 days". */
  title: string;
  state: FlowStepState;
  /** How many results it really gave. Null until it knows. */
  count: number | null;
  /** One short sentence: "8 stories from 6 publishers." While working: what it does now. */
  sentence: string;
  /** The first results (at most 12). Where the text is the result, `text` holds it as Markdown: a report's body, a model's
   * answer, the first part of a file, the words of a message. A report and an answer have their `sources`. */
  preview: FlowItem[];
  startedAt: number | null;
  endedAt: number | null;
  problem?: FlowProblem;
  /** What this step made, where it lives. */
  open?: FlowOpen;
  /** The things that it made, each with its ID. */
  made?: FlowMade[];
  /** The first line of what it gave: the first sentence of a report or an answer, or the title of the first result. */
  line?: string;
  /** A gentle remark that stops nothing: "Without a word or a time, this step keeps everything." */
  note?: string;
  /** Its words in the result line of the run: "Found 13 stories from 9 sources." */
  part?: string;
};
export type FlowRun = {
  id: string;
  flowId: string;
  name: string;
  /** "Try it": real free reads, no change, no model. */
  try: boolean;
  why: FlowRunWhy;
  /** For a run started by a story or an alert: its headline. */
  cause?: string;
  state: FlowRunState;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  steps: FlowStepRun[];
  /** The end: what came out, and one button to open it where it lives. `parts` is the same sentence in pieces, each with
   * the place it opens: "Found 13 stories from 9 sources." "Wrote a short report." */
  result: { sentence: string; open?: FlowOpen; parts?: { text: string; open?: FlowOpen }[]; /** All that the run made, the main thing first. */ made?: FlowMade[]; /** The first line of the main result. */ line?: string } | null;
  problem?: FlowProblem;
};
/** `at`: when that run ended. `open` is the one place to open, `made` everything with its ID, `line` its first line. */
export type FlowLastResult = { runId: string; at: number; sentence: string; line: string; open?: FlowOpen; made: FlowMade[] };
export type FlowRunBrief = Pick<FlowRun, 'id' | 'state' | 'why' | 'createdAt' | 'endedAt'> & { sentence: string; /** What it made, to open from "Last runs". */ open?: FlowOpen; /** The workflow was changed after this run started; the run goes on with the steps that it started with. */ beforeChange?: true };

// --- The step catalogue -------------------------------------------------------------------------------------------------
export type StepKindId =
  | 'find-news' | 'check-stocks' | 'unusual-trading' | 'read-apps' | 'read-memory' | 'read-page'
  | 'research' | 'ask-model' | 'people-places' | 'timeline' | 'keep-only'
  | 'report' | 'save-memory' | 'save-file' | 'show-map' | 'tell-me';
export type StepChoice = { value: string | number; label: string };
export type StepControl = {
  /** `text`: one line. `long`: a few lines. `symbols`: tickers with commas; empty means the watchlist. */
  type: 'text' | 'long' | 'symbols' | 'address' | 'number' | 'choice' | 'switch';
  /** The accessible name. */
  label: string;
  default: FlowValue;
  /** The words shown in the sentence while the control is empty. */
  blank?: string;
  /** An empty required control stops a run; `ask` is the question to show. */
  required?: boolean;
  ask?: string;
  choices?: StepChoice[];
  min?: number;
  max?: number;
  maxLength?: number;
};
export type StepNeed = 'model' | 'connected-app' | 'coordinates';
export type StepKind = {
  id: StepKindId;
  group: 'get' | 'work' | 'give';
  /** The verb in the picker: "Find news". */
  verb: string;
  /** One line under it. */
  does: string;
  /** The step as a sentence: plain strings are words, `{ control }` is a control. */
  sentence: ReadonlyArray<string | { control: string }>;
  /** A control that is in neither `sentence` nor `more` is set by the app and is not shown. */
  controls: Readonly<Record<string, StepControl>>;
  /** Controls that stay under "More options". */
  more: readonly string[];
  needs: readonly StepNeed[];
  /** Kinds it can use from the step before. Empty: it starts by itself. */
  takes: readonly FlowItemKind[];
  gives: readonly FlowItemKind[];
  /** What fits after it, best first. */
  after: readonly StepKindId[];
  reads?: string;
  writes?: string;
  /** `always` uses a model; `choice` only when its `by` control says so. */
  model: 'never' | 'choice' | 'always';
};

const HOURS: StepChoice[] = [
  { value: 6, label: '6 hours' }, { value: 24, label: '24 hours' }, { value: 72, label: '3 days' }, { value: 168, label: '7 days' }, { value: 720, label: '30 days' },
];
const COUNTS: StepChoice[] = [{ value: 5, label: '5' }, { value: 10, label: '10' }, { value: 20, label: '20' }, { value: 40, label: '40' }];
const GIVE: readonly StepKindId[] = ['report', 'save-memory', 'tell-me', 'save-file'];
const RESULTS: readonly FlowItemKind[] = ['article', 'quote', 'trade', 'event', 'record', 'entity', 'place', 'text', 'file', 'report', 'alert'];

const kinds: Record<StepKindId, Omit<StepKind, 'id'>> = {
  'find-news': {
    group: 'get', verb: 'Find news', does: 'Searches Global Feed for stories.',
    sentence: ['Find news about ', { control: 'words' }, ' from the last ', { control: 'hours' }],
    controls: {
      words: { type: 'text', label: 'News topic or words', default: '', blank: 'a topic or words', required: true, ask: 'What should the news be about?', maxLength: 200 },
      hours: { type: 'choice', label: 'How recent', default: 72, choices: HOURS },
      count: { type: 'choice', label: 'How many stories', default: 10, choices: COUNTS },
      without: { type: 'text', label: 'Leave out stories with these words', default: '', blank: 'nothing', maxLength: 200 },
      publishers: { type: 'text', label: 'Only these publishers', default: '', blank: 'all publishers', maxLength: 200 },
      read: { type: 'switch', label: 'Read the full text of the first stories', default: true },
      fresh: { type: 'switch', label: 'In an automation: only stories it did not find before', default: true },
    },
    more: ['count', 'without', 'publishers', 'read', 'fresh'],
    needs: [], takes: [], gives: ['article'], after: ['report', 'research', 'timeline', 'people-places', 'keep-only', 'save-memory', 'tell-me'],
    reads: 'news', model: 'never',
  },
  'check-stocks': {
    group: 'get', verb: 'Check stocks', does: 'Reads prices and news for stocks.',
    sentence: ['Check ', { control: 'symbols' }],
    controls: {
      symbols: { type: 'symbols', label: 'Stock symbols', default: '', blank: 'my watchlist', maxLength: 300 },
      moved: { type: 'number', label: 'Only those that moved at least (percent)', default: 0, min: 0, max: 50 },
      sort: { type: 'choice', label: 'Order', default: 'given', choices: [{ value: 'given', label: 'as they are written' }, { value: 'moved', label: 'largest move first' }, { value: 'up', label: 'largest rise first' }, { value: 'down', label: 'largest fall first' }] },
      news: { type: 'switch', label: 'Add the newest stories about them', default: true },
      fresh: { type: 'switch', label: 'In an automation: a stock that moved comes once a day', default: true },
    },
    more: ['moved', 'sort', 'news', 'fresh'],
    needs: [], takes: [], gives: ['quote', 'article'], after: ['report', 'ask-model', 'tell-me', 'save-memory', 'save-file'],
    reads: 'stock prices', model: 'never',
  },
  'unusual-trading': {
    group: 'get', verb: 'Find unusual trading', does: 'Looks for trading that is far from normal.',
    sentence: ['Find unusual trading in ', { control: 'symbols' }],
    controls: {
      symbols: { type: 'symbols', label: 'Stock symbols', default: '', blank: 'my watchlist', maxLength: 300 },
      times: { type: 'choice', label: 'Volume at least', default: 2, choices: [{ value: 1.5, label: '1.5 times normal' }, { value: 2, label: '2 times normal' }, { value: 3, label: '3 times normal' }] },
      count: { type: 'choice', label: 'How many stocks', default: 10, choices: COUNTS },
      fresh: { type: 'switch', label: 'In an automation: each stock comes once a day', default: true },
    },
    more: ['times', 'count', 'fresh'],
    needs: [], takes: [], gives: ['trade'], after: ['report', 'research', 'tell-me', 'save-memory', 'save-file'],
    reads: 'trading data', model: 'never',
  },
  'read-apps': {
    group: 'get', verb: 'Read connected apps', does: 'Reads what your connected apps sent to God’s Eye.',
    sentence: ['Read ', { control: 'level' }, ' from my connected apps from the last ', { control: 'hours' }],
    controls: {
      level: { type: 'choice', label: 'Which items', default: 'all', choices: [{ value: 'all', label: 'everything' }, { value: 'important', label: 'important items' }] },
      hours: { type: 'choice', label: 'How recent', default: 24, choices: HOURS },
      words: { type: 'text', label: 'Only items with these words', default: '', blank: 'any words', maxLength: 200 },
      count: { type: 'choice', label: 'How many', default: 20, choices: COUNTS },
      fresh: { type: 'switch', label: 'In an automation: only items it did not find before', default: true },
    },
    more: ['words', 'count', 'fresh'],
    needs: ['connected-app'], takes: [], gives: ['event'], after: ['timeline', 'show-map', 'tell-me', 'report', 'save-memory'],
    reads: 'connected apps', model: 'never',
  },
  'read-memory': {
    group: 'get', verb: 'Read from Memory', does: 'Finds items you already keep.',
    sentence: ['Read from Memory about ', { control: 'words' }],
    controls: {
      words: { type: 'text', label: 'Words to find in Memory', default: '', blank: 'a topic or words', required: true, ask: 'What should it find in Memory?', maxLength: 200 },
      kind: { type: 'choice', label: 'Kind of item', default: 'all', choices: [{ value: 'all', label: 'all kinds' }, { value: 'article', label: 'articles' }, { value: 'person', label: 'people' }, { value: 'organization', label: 'organizations' }, { value: 'location', label: 'places' }, { value: 'event', label: 'events' }, { value: 'note', label: 'notes' }] },
      count: { type: 'choice', label: 'How many items', default: 20, choices: COUNTS },
      /** Set by "Use in a workflow" on one record: exactly this record is read. */
      record: { type: 'text', label: 'One exact item', default: '', maxLength: 240 },
    },
    more: ['kind', 'count'],
    needs: [], takes: [], gives: ['record'], after: ['report', 'research', 'timeline', 'ask-model', 'save-file', 'show-map'],
    reads: 'Memory', model: 'never',
  },
  'read-page': {
    group: 'get', verb: 'Read a page', does: 'Reads one web page with the article reader.',
    sentence: ['Read the page ', { control: 'address' }],
    controls: { address: { type: 'address', label: 'Web address', default: '', blank: 'a web address', required: true, ask: 'Which web address should it read?', maxLength: 2000 } },
    more: [],
    needs: [], takes: [], gives: ['article'], after: ['ask-model', 'people-places', 'report', 'save-memory'],
    reads: 'a web page', model: 'never',
  },
  research: {
    group: 'work', verb: 'Research a question', does: 'An AI model looks for the answer and names its sources.',
    sentence: ['Research ', { control: 'question' }],
    controls: { question: { type: 'long', label: 'Question to research', default: '', blank: 'a question', required: true, ask: 'What question should it answer?', maxLength: 2000 } },
    more: [],
    needs: ['model'], takes: RESULTS, gives: ['text'], after: GIVE,
    reads: 'the web and Memory', model: 'always',
  },
  'ask-model': {
    group: 'work', verb: 'Ask an AI model', does: 'It works only with what the steps before found.',
    sentence: ['Ask an AI model to ', { control: 'task' }],
    controls: { task: { type: 'long', label: 'What the model should do with the results', default: 'summarize the results in a few plain sentences', blank: 'do something with the results', required: true, ask: 'What should the model do with the results?', maxLength: 2000 } },
    more: [],
    needs: ['model'], takes: RESULTS, gives: ['text'], after: GIVE,
    model: 'always',
  },
  'people-places': {
    group: 'work', verb: 'Pull out people and places', does: 'Lists the names that the sources mention.',
    sentence: ['Pull out ', { control: 'what' }, ' from the results'],
    controls: {
      what: { type: 'choice', label: 'What to pull out', default: 'all', choices: [{ value: 'all', label: 'people, organizations and places' }, { value: 'person', label: 'people' }, { value: 'organization', label: 'organizations' }, { value: 'place', label: 'places' }] },
      count: { type: 'choice', label: 'How many names', default: 20, choices: COUNTS },
    },
    more: ['count'],
    needs: [], takes: ['article', 'event', 'record', 'text'], gives: ['entity', 'place'], after: ['show-map', 'save-memory', 'report', 'save-file'],
    model: 'never',
  },
  timeline: {
    group: 'work', verb: 'Add to a timeline', does: 'Puts the results in order of time and keeps them on one timeline.',
    sentence: ['Add the results to a timeline, ', { control: 'order' }, ' first'],
    controls: { order: { type: 'choice', label: 'Order', default: 'newest', choices: [{ value: 'newest', label: 'newest' }, { value: 'oldest', label: 'oldest' }] } },
    more: [],
    needs: [], takes: ['article', 'event', 'record', 'trade', 'alert'], gives: ['event'], after: ['report', 'save-memory', 'save-file', 'tell-me'],
    writes: 'a timeline in Memory', model: 'never',
  },
  'keep-only': {
    group: 'work', verb: 'Keep only', does: 'Drops the results that do not match.',
    sentence: ['Keep only results about ', { control: 'words' }, ' from ', { control: 'hours' }],
    controls: {
      words: { type: 'text', label: 'Words the results must hold', default: '', blank: 'anything', maxLength: 200 },
      hours: { type: 'choice', label: 'How recent', default: 0, choices: [{ value: 0, label: 'any time' }, ...HOURS.map(item => ({ value: item.value, label: `the last ${item.label}` }))] },
      without: { type: 'text', label: 'Leave out results with these words', default: '', blank: 'nothing', maxLength: 200 },
      count: { type: 'choice', label: 'At most', default: 0, choices: [{ value: 0, label: 'all of them' }, ...COUNTS] },
    },
    more: ['without', 'count'],
    needs: [], takes: RESULTS, gives: RESULTS, after: ['report', 'timeline', 'save-memory', 'tell-me', 'save-file', 'people-places'],
    model: 'never',
  },
  report: {
    group: 'give', verb: 'Write a report', does: 'Makes a report in Report Studio with its sources.',
    sentence: ['Write a report ', { control: 'by' }, ' about ', { control: 'title' }],
    controls: {
      by: { type: 'choice', label: 'How to write it', default: 'model', choices: [{ value: 'model', label: 'with an AI model' }, { value: 'outline', label: 'as a plain list instead' }] },
      title: { type: 'text', label: 'Report subject', default: '', blank: 'these results', maxLength: 200 },
      ask: { type: 'long', label: 'What the report should answer', default: '', blank: 'what happened, what is confirmed and what to watch', maxLength: 2000 },
    },
    more: ['ask'],
    needs: ['model'], takes: RESULTS, gives: ['report'], after: ['tell-me', 'save-memory', 'save-file'],
    writes: 'Report Studio', model: 'choice',
  },
  'save-memory': {
    group: 'give', verb: 'Save to Memory', does: 'Keeps the results as items that every feature can find.',
    sentence: ['Save ', { control: 'what' }, ' to Memory'],
    controls: { what: { type: 'choice', label: 'What to save', default: 'last', choices: [{ value: 'last', label: 'the result of the step before' }, { value: 'all', label: 'everything it found' }] } }, more: [],
    needs: [], takes: RESULTS, gives: RESULTS, after: ['tell-me', 'report', 'save-file'],
    writes: 'Memory', model: 'never',
  },
  'save-file': {
    group: 'give', verb: 'Save a file', does: 'Puts the results in Unified Files.',
    sentence: ['Save the results as ', { control: 'format' }],
    controls: {
      format: { type: 'choice', label: 'File type', default: 'md', choices: [{ value: 'md', label: 'a text file' }, { value: 'csv', label: 'a table (CSV)' }] },
      name: { type: 'text', label: 'File name', default: '', blank: 'the workflow’s name and date', maxLength: 120 },
    },
    more: ['name'],
    needs: [], takes: RESULTS, gives: ['file'], after: ['tell-me'],
    writes: 'Unified Files', model: 'never',
  },
  'show-map': {
    group: 'give', verb: 'Show on the map', does: 'Puts results with real coordinates on World Map.',
    sentence: ['Show the places on World Map'], controls: {}, more: [],
    needs: ['coordinates'], takes: ['article', 'event', 'place', 'record'], gives: ['place'], after: ['tell-me', 'report', 'save-memory'],
    writes: 'World Map', model: 'never',
  },
  'tell-me': {
    group: 'give', verb: 'Tell me', does: 'Shows a message in the app when it gets here.',
    sentence: ['Tell me: ', { control: 'message' }],
    controls: {
      message: { type: 'text', label: 'Message', default: '', blank: 'what it found', maxLength: 200 },
      empty: { type: 'switch', label: 'Also when nothing was found', default: false },
    },
    more: ['empty'],
    needs: [], takes: RESULTS, gives: ['alert'], after: [],
    writes: 'Notifications', model: 'never',
  },
};
export const STEP_KINDS: readonly StepKind[] = (Object.keys(kinds) as StepKindId[]).map(id => ({ id, ...kinds[id] }));
const byId = new Map(STEP_KINDS.map(kind => [kind.id, kind]));
export const isStepKind = (value: unknown): value is StepKindId => typeof value === 'string' && byId.has(value as StepKindId);
export function stepKind(id: StepKindId): StepKind {
  const kind = byId.get(id);
  if (!kind) throw new Error(`Unknown step: ${id}`);
  return kind;
}
/** The steps offered after these: what fits the last one first, then the rest of the same catalogue. */
export function stepsThatFit(steps: readonly FlowStep[]): { best: StepKind[]; more: StepKind[] } {
  const last = steps.at(-1);
  if (!last) return { best: STEP_KINDS.filter(kind => kind.group === 'get'), more: STEP_KINDS.filter(kind => kind.id === 'research') };
  const best = stepKind(last.kind).after.map(stepKind), names = new Set(best.map(kind => kind.id));
  return { best, more: STEP_KINDS.filter(kind => !names.has(kind.id)) };
}

// --- Making and reading steps -------------------------------------------------------------------------------------------
export const newFlowId = (prefix: 'flow' | 'step' | 'run' = 'flow') => `${prefix}-${globalThis.crypto.randomUUID()}`;
export function makeStep(kind: StepKindId, settings: Record<string, FlowValue> = {}): FlowStep {
  const controls = stepKind(kind).controls;
  return cleanStep({ id: newFlowId('step'), kind, settings: { ...Object.fromEntries(Object.entries(controls).map(([id, control]) => [id, control.default])), ...settings } });
}
export function makeFlow(input: Partial<Flow> = {}, now = Date.now()): Flow {
  const flow: Flow = {
    id: newFlowId(), name: '', steps: [], when: { kind: 'hand' }, on: false, allowModelAlone: null, model: null, createdAt: now, updatedAt: now, origin: { kind: 'made' }, ...input,
  };
  return { ...flow, name: flow.name || flowName(flow) };
}

/** One control's value inside its limits; an unknown choice becomes the default. */
export function cleanValue(control: StepControl, value: unknown): FlowValue {
  if (control.type === 'switch') return typeof value === 'boolean' ? value : Boolean(control.default);
  if (control.type === 'choice') return control.choices?.find(choice => choice.value === value || String(choice.value) === String(value))?.value ?? control.default;
  if (control.type === 'number') {
    const number = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(number) ? Math.min(control.max ?? number, Math.max(control.min ?? number, number)) : control.default;
  }
  const text = String(value ?? '').slice(0, control.maxLength ?? FLOW_LIMITS.text);
  return control.type === 'long' ? text : text.replace(/\s+/g, ' ');
}
/** The step with only the catalogue's controls, each inside its limits. */
export function cleanStep(step: FlowStep): FlowStep {
  const controls = stepKind(step.kind).controls;
  return { id: step.id, kind: step.kind, settings: Object.fromEntries(Object.entries(controls).map(([id, control]) => [id, cleanValue(control, step.settings?.[id] ?? control.default)])) };
}
export const usesModel = (step: FlowStep) => { const kind = stepKind(step.kind); return kind.model === 'always' || (kind.model === 'choice' && step.settings.by === 'model'); };

/** This word among the symbols of a step is the person's whole watchlist: the former builder put it beside their own stocks. */
export const WHOLE_WATCHLIST = 'WATCHLIST';
export type SentencePart = { text: string } | { control: string; text: string; blank: boolean };
/** The words of a control's value: "3 days", "my watchlist". */
export function controlText(control: StepControl, value: FlowValue | undefined): { text: string; blank: boolean } {
  if (control.type === 'choice') return { text: control.choices?.find(choice => choice.value === value)?.label ?? String(value ?? ''), blank: false };
  if (control.type === 'switch') return { text: value ? 'yes' : 'no', blank: false };
  const said = String(value ?? '').trim(), text = control.type === 'symbols' ? said.replace(/\bwatchlist\b/i, 'my watchlist') : said;
  return text ? { text, blank: false } : { text: control.blank || control.label.toLowerCase(), blank: true };
}
/** The step as a sentence: a screen shows the control parts as the controls. */
export function describeStep(step: FlowStep): SentencePart[] {
  const kind = stepKind(step.kind);
  return kind.sentence.map(part => typeof part === 'string' ? { text: part } : { control: part.control, ...controlText(kind.controls[part.control], step.settings[part.control]) });
}
export const stepSentence = (step: FlowStep) => describeStep(step).map(part => part.text).join('');

/** What stops this flow from running: empty places that only the person can fill. */
export type FlowBlank = { stepId: string; control: string; ask: string };
export function flowBlanks(flow: Pick<Flow, 'steps'>): FlowBlank[] {
  return flow.steps.flatMap(step => Object.entries(stepKind(step.kind).controls)
    .filter(([id, control]) => control.required && !String(step.settings[id] ?? '').trim())
    .map(([id, control]) => ({ stepId: step.id, control: id, ask: control.ask || `${control.label}?` })));
}
/** A first step that has nothing to work on: "Put events in order" run by hand. A story or an alert that starts the flow is its input. */
export function stepsWithoutInput(flow: Pick<Flow, 'steps' | 'when'>): string[] {
  const first = flow.steps[0];
  if (!first || flow.when.kind === 'story' || flow.when.kind === 'alert' || first.kind === 'research' || first.kind === 'tell-me') return [];
  return stepKind(first.kind).takes.length ? [first.id] : [];
}

/** A name from the steps: "News about Panama ports, then a report". */
export function flowName(flow: Pick<Flow, 'steps'>): string {
  const names: Partial<Record<StepKindId, (step: FlowStep) => string>> = {
    'find-news': step => `News about ${step.settings.words || 'a topic'}`,
    'check-stocks': step => step.settings.symbols ? `Stocks ${step.settings.symbols}` : 'My watchlist',
    'unusual-trading': step => step.settings.symbols ? `Unusual trading in ${step.settings.symbols}` : 'Unusual trading',
    'read-apps': () => 'Connected apps', 'read-memory': step => `Memory about ${step.settings.words || 'a topic'}`, 'read-page': () => 'A web page',
    research: step => String(step.settings.question || 'Research'),
  };
  const ends: Partial<Record<StepKindId, string>> = { report: 'a report', timeline: 'a timeline', 'save-file': 'a file', 'show-map': 'the map', 'tell-me': 'a message', 'save-memory': 'Memory' };
  const first = flow.steps[0];
  if (!first) return 'New workflow';
  const start = names[first.kind]?.(first) || stepKind(first.kind).verb;
  const last = flow.steps.slice(1).reverse().find(step => ends[step.kind]);
  return clip(last ? `${start}, then ${ends[last.kind]}` : start, FLOW_LIMITS.name);
}
/** Cuts at a word, without adding marks. */
export function clip(text: string, limit: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= limit) return clean;
  const cut = clean.slice(0, limit + 1), space = cut.lastIndexOf(' ');
  return (space > limit / 2 ? cut.slice(0, space) : clean.slice(0, limit)).trim();
}

/** One plain line: "Reads news. Saves to Memory. Uses an AI model (GPT-6.3 Astra)." */
export function describeAccess(flow: Pick<Flow, 'steps' | 'model'>, defaultModel?: string): string {
  const once = (list: (string | undefined)[]) => [...new Set(list.filter((item): item is string => Boolean(item)))];
  const join = (list: string[]) => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
  const reads = once(flow.steps.map(step => stepKind(step.kind).reads)), writes = once(flow.steps.map(step => stepKind(step.kind).writes)), name = flow.model?.name || flow.model?.model || defaultModel;
  const lines = [reads.length ? `Reads ${join(reads)}.` : '', writes.length ? `Writes to ${join(writes)}.` : 'Changes nothing.'];
  lines.push(flow.steps.some(usesModel) ? `Uses an AI model${name ? ` (${name})` : ''}.` : 'Uses no AI model.');
  return lines.filter(Boolean).join(' ');
}
/** The switch must ask first: "Do it by itself each time" or "Ask me first". */
export const needsModelAnswer = (flow: { steps: FlowStep[]; when: FlowWhen; allowModelAlone?: boolean | null }) => flow.when.kind !== 'hand' && typeof flow.allowModelAlone !== 'boolean' && flow.steps.some(usesModel);

// --- When, in words and in time -----------------------------------------------------------------------------------------
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5];
export const weekdayName = (day: Weekday) => DAY_NAMES[day];
const listed = (items: string[], word: string) => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`;
export function parseClock(at: string): { hour: number; minute: number } | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(at.trim());
  return match ? { hour: Number(match[1]), minute: Number(match[2]) } : null;
}
export function describeWhen(when: FlowWhen): string {
  switch (when.kind) {
    case 'hand': return 'When you press Run';
    case 'every': return when.minutes % 60 ? `Every ${when.minutes} minutes` : when.minutes === 60 ? 'Every hour' : `Every ${when.minutes / 60} hours`;
    case 'daily': {
      const days = [...new Set(when.days)].sort();
      const which = !days.length || days.length === 7 ? 'Every day' : days.join() === WEEKDAYS.join() ? 'Every weekday' : days.join() === '0,6' ? 'Every Saturday and Sunday' : `Every ${listed(days.map(weekdayName), 'and')}`;
      return `${which} at ${when.at}`;
    }
    case 'story': {
      const words = listed(when.words, when.match === 'all' ? 'and' : 'or'), topics = listed(when.topics.map(topic => topic.toLowerCase()), 'or');
      return words && topics ? `When a new ${topics} story has ${words}` : words ? `When a new story has ${words}` : topics ? `When a new ${topics} story comes in` : 'When a new story comes in';
    }
    case 'alert': return when.ruleId ? `When the alert “${when.ruleName || 'chosen rule'}” comes` : 'When any alert comes';
    case 'open': return 'When the app opens';
  }
}
const clockTime = (at: Date) => `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
/** "today 07:00", "tomorrow 07:00", "Monday 07:00", "29 December 07:00". */
export function describeMoment(at: number, now = Date.now()): string {
  const day = new Date(at), today = new Date(now), days = Math.round((new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  const name = days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : days > 1 && days < 7 ? weekdayName(day.getDay() as Weekday) : day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
  return `${name} ${clockTime(day)}`;
}
/** An old saved one that could not be read. With its first step it is a workflow like any other. */
export const isLost = (flow: Pick<Flow, 'steps'> & { origin?: FlowOrigin }) => (flow.origin?.kind === 'old-workflow' || flow.origin?.kind === 'old-automation') && flow.origin.lost === true && !flow.steps.length;
/** What will really happen: "On. Next: tomorrow 07:00. The report will be ready without you." */
export function describeStatus(flow: Pick<Flow, 'steps' | 'when' | 'on' | 'updatedAt' | 'allowModelAlone'> & { nextRunAt?: number | null; origin?: FlowOrigin; old?: boolean }, now = Date.now()): string {
  if (isLost(flow)) return `This ${flow.when.kind === 'hand' ? 'one from an earlier version could not be read.' : 'old schedule could not be taken over, so it is off.'} Open it and add its steps again, or delete it.`;
  if (flow.when.kind === 'hand') return 'You start it.';
  // The former builder started it only while that screen was open.
  if (!flow.on) return flow.old ? 'From an earlier version, and off. Switch it on and it runs by itself.' : 'Off.';
  const next = nextRunOf(flow, now), model = flow.steps.find(usesModel), last = [...flow.steps].reverse().find(step => stepKind(step.kind).group === 'give' && step.kind !== 'tell-me');
  const start = next ? `Next: ${describeMoment(next, now)}.` : `It starts ${describeWhen(flow.when).replace(/^W/, 'w')}.`;
  const what = !model ? '' : flow.allowModelAlone ? ` The ${last?.kind === 'report' ? 'report' : 'result'} will be ready without you.` : ` It asks you before it ${model.kind === 'report' ? 'writes the report' : model.kind === 'research' ? 'researches the question' : 'asks the AI model'}.`;
  return `On. ${start}${what}`;
}
/** Keeps a `when` inside its limits. A story choice without a word or a topic, or a bad clock time, is a question for the person. */
export function whenProblem(when: FlowWhen): string | null {
  if (when.kind === 'every' && !(when.minutes >= FLOW_LIMITS.everyMinutes && when.minutes <= 1440)) return 'Choose between 15 minutes and 24 hours.';
  if (when.kind === 'daily' && !parseClock(when.at)) return 'Choose a time, such as 08:00.';
  if (when.kind === 'story' && !when.words.some(word => word.trim()) && !when.topics.length) return 'Which words or topic should the story have?';
  return null;
}
/**
 * The first time after `from` that this flow is due, in this computer's local time; null when it has no time of its own.
 * A clock time that daylight saving skips runs at the first moment after it, once.
 */
export function nextTimeAfter(when: FlowWhen, from: number, anchor = from): number | null {
  if (when.kind === 'every') {
    const step = Math.max(FLOW_LIMITS.everyMinutes, Math.min(1440, Math.round(when.minutes))) * 60_000;
    return anchor + Math.floor((from - anchor) / step + 1) * step;
  }
  if (when.kind !== 'daily') return null;
  const clock = parseClock(when.at);
  if (!clock) return null;
  const days = new Set(when.days), start = new Date(from);
  for (let offset = 0; offset <= 8; offset += 1) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset, clock.hour, clock.minute, 0, 0);
    if (day.getTime() > from && (!days.size || days.has(day.getDay() as Weekday))) return day.getTime();
  }
  return null;
}
/** The next run by time of a flow that is switched on. */
export function nextRunOf(flow: Pick<Flow, 'when' | 'on' | 'updatedAt'> & { nextRunAt?: number | null }, now = Date.now()): number | null {
  if (!flow.on) return null;
  if (flow.nextRunAt && flow.nextRunAt > now) return flow.nextRunAt;
  return nextTimeAfter(flow.when, now, flow.updatedAt);
}

/** A flow inside every limit; throws one plain sentence when it cannot be kept. The server calls this for each save. */
export function cleanFlow(input: Flow, now = Date.now()): Flow {
  if (!input || typeof input !== 'object' || !Array.isArray(input.steps)) throw new Error('This workflow cannot be read.');
  const most = input.origin?.kind === 'old-workflow' ? FLOW_LIMITS.oldSteps : FLOW_LIMITS.steps;
  if (input.steps.length > most) throw new Error(`A workflow can have up to ${most} steps.`);
  if (typeof input.id !== 'string' || !/^[\w:.-]{4,200}$/.test(input.id)) throw new Error('This workflow has no usable identity.');
  const seen = new Set<string>();
  const steps = input.steps.map(step => {
    if (!isStepKind(step?.kind)) throw new Error('One step is not in this version of the app.');
    const id = typeof step.id === 'string' && step.id && !seen.has(step.id) ? step.id.slice(0, 120) : newFlowId('step');
    seen.add(id);
    return cleanStep({ ...step, id });
  });
  const when = cleanWhen(input.when);
  const on = when.kind !== 'hand' && input.on === true;
  if (on) {
    const problem = whenProblem(when) || flowBlanks({ steps })[0]?.ask || (steps.length ? null : 'Add a step first.');
    if (problem) throw new Error(problem);
    if (needsModelAnswer({ steps, when, allowModelAlone: input.allowModelAlone })) throw new Error('This automation uses an AI model. Choose first: do it by itself each time, or ask you first?');
  }
  const model = input.model && typeof input.model.model === 'string' && input.model.model
    ? { engine: input.model.engine === 'opencode' ? 'opencode' as const : 'codex' as const, model: input.model.model.slice(0, 200), ...(input.model.effort ? { effort: String(input.model.effort).slice(0, 30) } : {}), ...(input.model.name ? { name: String(input.model.name).slice(0, 120) } : {}) }
    : null;
  return {
    id: input.id, name: clip(String(input.name || ''), FLOW_LIMITS.name) || flowName({ steps }), steps, when, on, allowModelAlone: typeof input.allowModelAlone === 'boolean' ? input.allowModelAlone : null, model,
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : now, updatedAt: now, origin: cleanOrigin(input.origin),
  };
}
function cleanOrigin(origin: FlowOrigin | undefined): FlowOrigin {
  if (!origin || typeof origin !== 'object') return { kind: 'made' };
  if (origin.kind === 'from') return { kind: 'from', feature: String(origin.feature || '').slice(0, 60) };
  if (origin.kind === 'recipe') return { kind: origin.kind, id: String(origin.id || '').slice(0, 200) };
  if (origin.kind === 'old-workflow' || origin.kind === 'old-automation') return { kind: origin.kind, id: String(origin.id || '').slice(0, 200), ...(origin.lost === true ? { lost: true as const } : {}), ...(typeof origin.about === 'string' && origin.about.trim() ? { about: clip(origin.about.trim(), FLOW_LIMITS.about) } : {}) };
  return { kind: 'made' };
}
export function cleanWhen(when: FlowWhen | undefined): FlowWhen {
  const words = (value: unknown, limit: number) => Array.isArray(value) ? [...new Set(value.map(item => String(item).replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean))].slice(0, limit) : [];
  switch (when?.kind) {
    case 'every': return { kind: 'every', minutes: Math.round(Number(when.minutes)) || 0 };
    case 'daily': return { kind: 'daily', at: normalClock(String(when.at || '')), days: ([...new Set(Array.isArray(when.days) ? when.days : [])].filter(day => Number.isInteger(day) && day >= 0 && day <= 6) as Weekday[]).sort() };
    case 'story': return { kind: 'story', words: words(when.words, 20), match: when.match === 'all' ? 'all' : 'any', topics: words(when.topics, 12) };
    case 'alert': return { kind: 'alert', ruleId: String(when.ruleId || '').slice(0, 120), ruleName: String(when.ruleName || '').slice(0, 160) };
    case 'open': return { kind: 'open' };
    default: return { kind: 'hand' };
  }
}
const normalClock = (at: string) => { const clock = parseClock(at); return clock ? `${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')}` : at.slice(0, 8); };

// --- Ready recipes ------------------------------------------------------------------------------------------------------
/** One press makes a working draft; a recipe with an empty place asks one question first. */
export type FlowRecipe = { id: string; name: string; does: string; make(): Flow };
const recipe = (id: string, name: string, does: string, steps: () => FlowStep[], when: FlowWhen = { kind: 'hand' }): FlowRecipe =>
  ({ id, name, does, make: () => makeFlow({ name, steps: steps(), when, origin: { kind: 'recipe', id } }) });
export const FLOW_RECIPES: readonly FlowRecipe[] = [
  recipe('news-report', 'News to a report', 'Finds stories on a topic and writes a report with its sources.', () => [makeStep('find-news'), makeStep('report')]),
  recipe('morning-news', 'Morning news', 'Every weekday morning: the newest stories on a topic, as a report.', () => [makeStep('find-news', { hours: 24 }), makeStep('report', { by: 'outline' }), makeStep('tell-me')], { kind: 'daily', at: '08:00', days: WEEKDAYS }),
  recipe('watch-story', 'Watch a story', 'Tells you when a new story has your words and adds it to a timeline.', () => [makeStep('timeline'), makeStep('tell-me')], { kind: 'story', words: [], match: 'any', topics: [] }),
  recipe('watchlist', 'My watchlist', 'Checks your stocks and tells you which ones moved.', () => [makeStep('check-stocks', { moved: 2 }), makeStep('tell-me')]),
  recipe('unusual', 'Unusual trading', 'Finds trading that is far from normal and saves it as a table.', () => [makeStep('unusual-trading'), makeStep('save-file', { format: 'csv' })]),
  recipe('names', 'People and places', 'Finds stories and lists the people and places in them.', () => [makeStep('find-news'), makeStep('people-places'), makeStep('save-memory')]),
  recipe('memory-brief', 'Brief from Memory', 'Turns what you already keep about a topic into a report.', () => [makeStep('read-memory'), makeStep('report')]),
  recipe('question', 'Answer a question', 'Researches a question and keeps the answer in Memory.', () => [makeStep('research'), makeStep('save-memory')]),
];
