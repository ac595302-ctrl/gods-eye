import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanFlow, describeStatus, flowBlanks, STEP_KINDS, stepKind, stepSentence } from '../src/features/automation/runtime/flowModel';
import { flowFromOldAutomation, flowFromOldWorkflow, flowsFromOldRecords, oldRecordOf } from '../src/features/automation/runtime/flowOldRecords';

/** Items that the two former builders saved: each one still shows, does the same work with present steps, and stays as it was. */
const node = (engine: string | undefined, more: object = {}, prompt = '') => ({ id: `n-${engine}`, appId: 'tools', prompt, enabled: true, ...(engine ? { automation: { engine, ...more } } : {}) });
const scene = (nodes: object[], more: object = {}) => ({ id: 'scene-1', name: 'Old scene', repeatMode: 'manual', updatedAt: 5, nodes, ...more });

// Every former engine has steps of today, with its own settings.
const became = (engine: string, more: object = {}, prompt = '') => flowFromOldWorkflow(scene([node(engine, more, prompt)]))!.steps.map(step => [step.kind, step.settings] as const);
const [[news, words]] = became('global-feed-news-reader', { globalFeed: { query: 'Panama ports', recencyHours: 30 } });
assert.deepEqual([news, words.words, words.hours], ['find-news', 'Panama ports', 72], 'the next longer time that the step offers');
const [[stocks, stock]] = became('alco-market-catalyst-watch', { alcoCatalyst: { symbols: 'NVDA', includeWatchlist: false, triggerMovePct: 3 } });
assert.deepEqual([stocks, stock.symbols, stock.moved], ['check-stocks', 'NVDA', 3]);
assert.equal(stepSentence(flowFromOldWorkflow(scene([node('alco-market-catalyst-watch', { alcoCatalyst: { symbols: 'NVDA' } })]))!.steps[0]).includes('my watchlist, NVDA'), true, 'the watchlist that the former builder added is named as such');
assert.equal(became('alco-institutional-spike-sentinel')[0][0], 'unusual-trading');
assert.deepEqual(became('flash-wire-event-sieve', { flashWire: { minSeverity: 'high' } }).map(([kind, settings]) => [kind, settings.level]), [['read-apps', 'important']]);
assert.deepEqual(became('timeline-event-builder', { timeline: { sort: 'ascending' } }).map(([kind, settings]) => [kind, settings.order]), [['timeline', 'oldest']]);
assert.deepEqual(became('database-entity-sync').map(([kind]) => kind), ['people-places', 'save-memory']);
assert.deepEqual(became('files-bundle-export').map(([kind]) => kind), ['save-file']);
assert.deepEqual(became('intel-search-background-queue', {}, 'Who owns the port?').map(([kind, settings]) => [kind, settings.question]), [['research', 'Who owns the port?']]);
assert.deepEqual(became('dossier-assembly').map(([kind, settings]) => [kind, settings.by]), [['report', 'outline']]);
assert.deepEqual(became('something-newer', {}, 'Compare them').map(([kind, settings]) => [kind, settings.task]), [['ask-model', 'Compare them']]);
assert.ok(STEP_KINDS.length && stepKind('find-news'));

// Order, a switched-off step, the time and the name.
const whole = flowFromOldWorkflow(scene([node('global-feed-news-reader'), { ...node('files-bundle-export'), enabled: false }, node('dossier-assembly')], { repeatMode: 'scheduled' }))!;
assert.deepEqual([whole.name, whole.on, whole.when, whole.allowModelAlone, whole.steps.map(step => step.kind)], ['Old scene', false, { kind: 'every', minutes: 15 }, null, ['find-news', 'report']], 'opening the list switches nothing on');
const automation = flowFromOldAutomation({ id: 'a-1', appId: 'global-feed', name: 'My news', trigger: 'on-open', automation: { engine: 'global-feed-news-reader' } })!;
assert.deepEqual([automation.name, automation.when, automation.steps.length], ['My news', { kind: 'open' }, 1]);

// The list: an item without steps is still the person's item; one with nothing in it is left out; a copy shows once.
const empty = scene([], { id: 'scene-2', name: 'Nothing in it yet' }), first = scene([node('global-feed-news-reader')]), second = { ...first, name: 'Renamed', updatedAt: 9 };
const storage = { 'tactical-scenes': [first, second, empty, { id: 'x' }, null].map((content, index) => ({ id: `row-${index}`, content })), 'automation-definitions': [{ id: 'row-a', content: { id: 'a-1', appId: 'global-feed', name: 'My news', automation: { engine: 'global-feed-news-reader' } } }] };
const before = JSON.stringify(storage), list = flowsFromOldRecords(storage);
assert.deepEqual(list.map(flow => [flow.name, flow.steps.length]), [['Renamed', 1], ['Nothing in it yet', 0], ['My news', 1]]);
assert.equal(JSON.stringify(storage), before, 'the old records are only read');
assert.equal(flowsFromOldRecords(storage)[1], list[1], 'read once for each saved item');
assert.equal(oldRecordOf(list[1], storage)!.item.id, 'row-2'); assert.equal(oldRecordOf({ origin: { kind: 'made' } }, storage), null);

// What the former builders really stored (their ready-made workflows, drafts and settings of June 2026): each one opens with
// its name, its time and present steps, keeps the words of the person, and can be saved as it is.
const { scenes, automations } = JSON.parse(readFileSync('tests/fixtures/oldWorkflows.json', 'utf8')) as { scenes: any[]; automations: any[] };
const row = (content: unknown, index: number) => ({ id: `row-${index}`, timestamp: 1_781_247_600_000 + index, content }), real = flowsFromOldRecords({ 'tactical-scenes': scenes.map(row), 'automation-definitions': automations.map(row) });
assert.equal(real.length, scenes.length + automations.length); assert.ok(real.every(flow => !flow.on && flow.updatedAt && cleanFlow(flow).id === flow.id));
const named = Object.fromEntries(real.map(flow => [flow.name, flow])), kinds = (name: string) => named[name].steps.map(step => step.kind);
assert.deepEqual(scenes.map(item => [named[item.name].when.kind, kinds(item.name)]), [
  ['hand', ['check-stocks', 'research', 'ask-model', 'report', 'timeline']], ['hand', ['unusual-trading', 'research', 'report', 'ask-model', 'ask-model']],
  ['open', ['read-apps', 'ask-model', 'timeline', 'research', 'report']], ['every', ['find-news', 'people-places', 'save-memory', 'ask-model', 'save-file', 'report']],
  ['hand', ['find-news', 'read-apps', 'check-stocks', 'timeline', 'save-file']], ['hand', kinds('Tactical App Scene')]]);
assert.deepEqual(automations.map(item => [named[item.name].when.kind, kinds(item.name)]), [['hand', ['find-news']], ['every', ['ask-model']], ['open', ['check-stocks']], ['hand', ['report']], ['hand', ['ask-model']], ['hand', ['ask-model']]]);
assert.equal(named['Command Center Automation'].steps[0].settings.task, 'Compare the port news with last week and list what changed.');
assert.equal((named['Global News Evidence Binder'].origin as { about?: string }).about, scenes[3].description); assert.equal((cleanFlow(named['Global News Evidence Binder']).origin as { about?: string }).about, scenes[3].description, 'the description stays with the saved flow');
assert.equal('about' in named['Neural Map Automation'].origin, false, 'words that the builder filled in are not the words of the person');
assert.ok(real.every(flow => !flowBlanks(flow).length || flow.name === 'Neural Map Automation'), 'only one without a task asks for it');
assert.equal(describeStatus({ ...named['Breaking Event Map Brief'], old: true }), 'From an earlier version, and off. Switch it on and it runs by itself.', 'one that ran by itself does not stop in silence');

// The oldest forms, which only the former sidebar listed; with spaces in the ID; and one whose engine was "none".
const oldest = flowsFromOldRecords({ 'saved-automations': [{ id: 'r1', timestamp: 7, content: { automation: { app_id: 'global-feed', title: 'Port news', engine: 'global-feed-news-reader', globalFeed: { query: 'Panama ports' } } } }], 'automation-registry': [{ id: 'r2', content: { id: 'my own id', appId: 'files', name: 'Only words', description: 'Compare both lists.', automation: { engine: 'none' } } }] });
assert.deepEqual(oldest.map(flow => [flow.name, flow.steps.map(step => [step.kind, step.settings.words || step.settings.task])]).sort(), [['Only words', [['ask-model', 'Compare both lists.']]], ['Port news', [['find-news', 'Panama ports']]]]);
assert.ok(oldest.every(flow => cleanFlow(flow).id === flow.id), 'an old ID with spaces can be saved too'); assert.equal(oldest.find(flow => flow.name === 'Port news')!.updatedAt, 7);

// One damaged record stands in the list under its name and stops none of the others.
const trap = { id: 'trap', name: 'A record that throws' }; Object.defineProperty(trap, 'nodes', { enumerable: true, get() { throw new Error('damaged'); } });
const damaged = { 'tactical-scenes': [{ id: 'd0', content: trap }, { id: 'd1', content: { id: 'cut', name: 'Cut off', nodes: 'x' } }, { id: 'd2', content: 'text' }, { id: 'd3', content: { ...scenes[3], nodes: [7, null, ...scenes[3].nodes] } }], 'automation-definitions': [{ id: 'd4', content: { id: 'noapp', name: 'No app in it' } }, { id: 'd5', content: automations[0] }] };
const shown = flowsFromOldRecords(damaged);
assert.deepEqual(shown.map(flow => [flow.name, flow.steps.length, 'lost' in flow.origin]), [['A record that throws', 0, true], ['Cut off', 0, true], ['Global News Evidence Binder', 6, false], ['No app in it', 0, true], ['Global Feed Automation', 1, false]]);
assert.match(describeStatus({ ...shown[1], old: true }), /could not be read\. Open it and add its steps again, or delete it\.$/);
assert.equal(oldRecordOf(shown[0], damaged)!.item.id, 'd0'); assert.equal(oldRecordOf(shown[3], damaged)!.collection, 'automation-definitions');

// Saved more than once: deleting takes every copy, so an older one does not come up in its place.
const copies = { 'automation-definitions': [{ id: 'c1', content: { ...automations[0], updatedAt: 5 } }, { id: 'c2', content: { ...automations[0], updatedAt: 9, name: 'Newer' } }], 'installed-automations': [{ id: 'c3', content: { ...automations[0], updatedAt: 2 } }] };
const [only, ...none] = flowsFromOldRecords(copies), record = oldRecordOf(only, copies)!;
assert.deepEqual([only.name, none.length, record.item.id, record.copies!.map(copy => [copy.collection, copy.item.id])], ['Newer', 0, 'c2', [['automation-definitions', 'c1'], ['installed-automations', 'c3']]]);
const many = flowFromOldWorkflow(scene(Array.from({ length: 20 }, (_, index) => ({ ...node('global-feed-news-reader'), id: `step-${index}` }))))!;
assert.equal(cleanFlow(many).steps.length, 20, 'a long old workflow keeps every step');
console.log('flowOldRecords: ok');
