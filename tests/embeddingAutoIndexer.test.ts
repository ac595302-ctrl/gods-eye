import assert from 'node:assert/strict';
import { createEmbeddingAutoIndexer } from '../src/platform/memory/server/embedding/embeddingAutoIndexer';

// The meaning index keeps itself current while it is on; it never runs while the index or the setting is off,
// it yields to an operator-started run, and it stops polling quickly once everything is indexed.
const timers: Array<{ fn: () => void; ms: number }> = [];
const fire = async () => { const next = timers.shift(); assert.ok(next, 'a timer is scheduled'); next!.fn(); await new Promise((resolve) => setTimeout(resolve, 0)); return next!.ms; };
let enabled = false, allowed = true, busy = false, pending = 60, runs = 0, scanWindowOnly = false;
const indexer = { get enabled() { return enabled; }, get busy() { return busy; }, async run(limit: number) { runs++; const sources = Math.min(limit, pending); pending -= sources; return { sources, checked: scanWindowOnly ? 1000 : sources, indexed: sources, skipped: 0, failed: 0, partial: 0, removed: 0, errors: [], stoppedEarly: false }; } };
const auto = createEmbeddingAutoIndexer({ indexer: indexer as never, provider: { availability: async () => ({ available: true }) }, allowed: () => allowed, firstDelayMs: 100, busyDelayMs: 10, idleDelayMs: 1000, failureDelayMs: 5000, setTimer: (fn, ms) => { timers.push({ fn, ms }); return {}; }, clearTimer: () => { timers.length = 0; } });
auto.start();
assert.equal(await fire(), 100);
assert.equal(runs, 0, 'nothing runs while the meaning index is off'); assert.equal(auto.status().state, 'off');
enabled = true; auto.nudge();
await fire(); assert.equal(runs, 1); assert.equal(pending, 35); assert.equal(timers[0].ms, 10, 'more work: continue soon');
await fire(); await fire(); assert.equal(pending, 0);
assert.equal(auto.status().state, 'indexing');
await fire(); assert.equal(auto.status().state, 'up-to-date'); assert.equal(timers[0].ms, 1000, 'caught up: check again later');
busy = true; pending = 5; await fire(); assert.equal(runs, 4, 'an operator-started run is not interrupted'); busy = false;
await fire(); assert.equal(runs, 5); assert.equal(pending, 0, 'new records are picked up');
allowed = false; await fire(); await fire(); assert.equal(auto.status().state, 'off', 'the operator can turn automatic indexing off');
// A run that scanned a full window of already-indexed sources is not "done": keep scanning soon.
allowed = true; scanWindowOnly = true; await fire(); await fire(); assert.equal(auto.status().state, 'indexing'); assert.equal(timers[0].ms, 10, 'a full scan window with no work continues soon');
auto.stop(); assert.equal(timers.length, 0);
// Those who compare records by meaning are told once when a round ends that added vectors, and not when nothing was new.
{
  const timers3: Array<{ fn: () => void }> = []; let left = 60, told = 0;
  const step = async () => { timers3.shift()!.fn(); await new Promise((resolve) => setTimeout(resolve, 0)); };
  const round = createEmbeddingAutoIndexer({ indexer: { enabled: true, busy: false, async run(limit: number) { const sources = Math.min(limit, left); left -= sources; return { sources, checked: sources, indexed: sources, skipped: 0, failed: 0, partial: 0, removed: 0, errors: [], stoppedEarly: false }; } } as never,
    provider: { availability: async () => ({ available: true }) }, allowed: () => true, onIndexed: () => { told += 1; }, setTimer: (fn) => { timers3.push({ fn }); return {}; }, clearTimer: () => { timers3.length = 0; } });
  round.start(); await step(); await step(); assert.equal(told, 0, 'in the middle of a round nobody is told');
  await step(); await step(); assert.equal(round.status().state, 'up-to-date'); assert.equal(told, 1);
  await step(); assert.equal(told, 1, 'a round without new records tells nobody'); round.stop();
}
// Leads first: title-and-summary vectors for every record before full-body passages.
{
  const timers2: Array<{ fn: () => void }> = []; const order: string[] = []; let leadsLeft = 2;
  const fire2 = async () => { const next = timers2.shift()!; next.fn(); await new Promise((resolve) => setTimeout(resolve, 0)); };
  const leadIndexer = { enabled: true, busy: false, async runLeads() { order.push('leads'); const leads = leadsLeft > 0 ? 120 : 0; leadsLeft--; return { leads, checked: 500, exhausted: leadsLeft < 0 }; }, async run() { order.push('body'); return { sources: 0, checked: 10, indexed: 0, skipped: 0, failed: 0, partial: 0, removed: 0, errors: [], stoppedEarly: false }; } };
  const auto2 = createEmbeddingAutoIndexer({ indexer: leadIndexer as never, provider: { availability: async () => ({ available: true }) }, allowed: () => true, firstDelayMs: 1, busyDelayMs: 1, idleDelayMs: 1, setTimer: (fn) => { timers2.push({ fn }); return {}; }, clearTimer: () => { timers2.length = 0; } });
  auto2.start(); await fire2(); await fire2(); await fire2(); await fire2();
  assert.deepEqual(order, ['leads', 'leads', 'leads', 'body', 'body'], 'leads until exhausted, then body passages; the lead scan is not repeated every tick');
  auto2.stop();
}
// 3 Dec 2026: new titles arrive every minute, so a scan that reaches the last source almost always writes some. That
// scan still completes the title pass: the next check goes on to the body pass instead of scanning every source again.
{
  const timers4: Array<{ fn: () => void }> = []; const order: string[] = [];
  const fire4 = async () => { const next = timers4.shift()!; next.fn(); await new Promise((resolve) => setTimeout(resolve, 0)); };
  const busyIndexer = { enabled: true, busy: false, async runLeads() { order.push('leads'); return { leads: 5, checked: 2000, exhausted: true }; }, async run() { order.push('body'); return { sources: 0, checked: 10, indexed: 0, skipped: 0, failed: 0, partial: 0, removed: 0, errors: [], stoppedEarly: false, passEnded: true }; } };
  const auto4 = createEmbeddingAutoIndexer({ indexer: busyIndexer as never, provider: { availability: async () => ({ available: true }) }, allowed: () => true, firstDelayMs: 1, busyDelayMs: 1, idleDelayMs: 1, setTimer: (fn) => { timers4.push({ fn }); return {}; }, clearTimer: () => { timers4.length = 0; } });
  auto4.start(); await fire4(); await fire4(); await fire4();
  assert.deepEqual(order.filter(step => step === 'leads'), ['leads'], 'a title scan that reached the end is not started again because it wrote a few titles');
  assert.equal(order[1], 'body', 'the body pass comes next');
  auto4.stop();
}
// After a full pass with no work, unchanged records are not rescanned (each pass reads every source's policy
// metadata); a change, a nudge, or the periodic full pass starts a new pass.
{
  const timers3: Array<{ fn: () => void; ms: number }> = []; let mark = 'a', passes = 0, work = 0, now = 0;
  const realNow = Date.now; Date.now = () => now;
  const fire3 = async () => { const next = timers3.shift()!; next.fn(); await new Promise((resolve) => setTimeout(resolve, 0)); return next.ms; };
  const gated = { enabled: true, busy: false, async run() { passes++; const sources = work > 0 ? 1 : 0; work = Math.max(0, work - 1); return { sources, checked: sources, indexed: sources, skipped: 0, failed: 0, partial: 0, removed: 0, errors: [], stoppedEarly: false }; } };
  const auto3 = createEmbeddingAutoIndexer({ indexer: gated as never, provider: { availability: async () => ({ available: true }) }, allowed: () => true, changeMarker: () => mark, fullPassMs: 10_000, firstDelayMs: 1, busyDelayMs: 1, idleDelayMs: 100, setTimer: (fn, ms) => { timers3.push({ fn, ms }); return {}; }, clearTimer: () => { timers3.length = 0; } });
  auto3.start(); await fire3(); assert.equal(passes, 1); assert.equal(auto3.status().state, 'up-to-date');
  await fire3(); await fire3(); assert.equal(passes, 1, 'unchanged records: no rescan');
  mark = 'b'; work = 1; await fire3(); assert.equal(passes, 2, 'a change starts a pass'); await fire3(); assert.equal(passes, 3); assert.equal(auto3.status().state, 'up-to-date');
  await fire3(); assert.equal(passes, 3, 'the new state is remembered');
  auto3.nudge(); await fire3(); assert.equal(passes, 4, 'a nudge (index turned on, settings changed) forces a pass');
  now = 20_000; await fire3(); assert.equal(passes, 5, 'a full pass still runs periodically for time-based expiry');
  auto3.stop();
  // The no-work marker survives a restart: an unchanged store is not rescanned from cold.
  let saved: { marker: string; at: number } | undefined; const timers4: Array<{ fn: () => void }> = []; let passes4 = 0;
  const gated4 = { enabled: true, busy: false, async run() { passes4++; return { sources: 0, checked: 0, indexed: 0, skipped: 0, failed: 0, partial: 0, removed: 0, errors: [], stoppedEarly: false }; } };
  const make = () => createEmbeddingAutoIndexer({ indexer: gated4 as never, provider: { availability: async () => ({ available: true }) }, allowed: () => true, changeMarker: () => 'same', fullPassMs: 10_000, idleState: { load: () => saved, save: (value) => { saved = value; } }, firstDelayMs: 1, busyDelayMs: 1, idleDelayMs: 100, setTimer: (fn) => { timers4.push({ fn }); return {}; }, clearTimer: () => { timers4.length = 0; } });
  const fire4 = async () => { const next = timers4.shift()!; next.fn(); await new Promise((resolve) => setTimeout(resolve, 0)); };
  const first = make(); first.start(); await fire4(); assert.equal(passes4, 1); assert.equal(saved?.marker, 'same'); first.stop();
  const restarted = make(); restarted.start(); await fire4(); assert.equal(passes4, 1, 'restart with unchanged records: no cold full pass'); restarted.stop();
  Date.now = realNow;
}
// Transient worker pressure keeps the change cursor pending, backs off even when nudged, and survives a restart.
{
  const realNow = Date.now; let now = 1_000_000; Date.now = () => now;
  try {
    const timers: Array<{fn:()=>void;ms:number}> = [];
    let saved: {marker:string;at:number;pendingChanged?:boolean;retryAt?:number;retryFailures?:number}|undefined = {marker:'old',at:now-100};
    let changedCalls = 0, fullCalls = 0, told = 0;
    const report = {sources:1,checked:1,indexed:0,skipped:0,failed:1,partial:0,removed:0,errors:['source: queue full'],stoppedEarly:true,more:true,started:false};
    const indexer = {enabled:true,busy:false,async runChanged(){changedCalls++;if(changedCalls===1)throw Object.assign(Error('source: queue full'),{statusCode:503});return changedCalls <= 12 ? report : {...report,indexed:1,failed:0,errors:[],stoppedEarly:false,more:false};},async run(){fullCalls++;throw Error('full pass must not replace pending changes');}};
    const make = () => createEmbeddingAutoIndexer({indexer:indexer as never,provider:{availability:async()=>({available:true})},allowed:()=>true,changeMarker:()=> 'new',fullPassMs:100_000_000,firstDelayMs:1,busyDelayMs:10,idleDelayMs:1000,failureDelayMs:5000,onIndexed:()=>{told++;},idleState:{load:()=>saved,save:value=>{saved=value;}},setTimer:(fn,ms)=>{timers.push({fn,ms});return {};},clearTimer:()=>{timers.length=0;}});
    const fire = async () => {const timer=timers.shift();assert.ok(timer);timer.fn();await new Promise(resolve=>setTimeout(resolve,0));return timer.ms;};
    let auto=make();auto.start();await fire();
    assert.equal(changedCalls,1);assert.equal(auto.status().state,'failed');assert.match(auto.status().reason||'',/queue full/);assert.equal(timers[0].ms,5000);assert.equal(saved?.pendingChanged,true);
    auto.nudge();await fire();assert.equal(changedCalls,1,'a nudge does not defeat the cooldown');assert.equal(timers[0].ms,5000);
    auto.stop();auto=make();auto.start();await fire();assert.equal(changedCalls,1,'restart preserves the cooldown');assert.equal(timers[0].ms,5000);
    now+=5000;await fire();assert.equal(changedCalls,2);assert.equal(timers[0].ms,10_000,'consecutive failures back off');
    now+=10_000;await fire();assert.equal(changedCalls,3);assert.equal(timers[0].ms,20_000);
    for(const delay of [40_000,80_000,160_000,320_000,640_000,1_280_000,2_560_000,3_600_000,3_600_000]){
      now+=timers[0].ms;await fire();assert.equal(timers[0].ms,delay,'the delay grows to a one-hour bound');
    }
    now+=timers[0].ms;await fire();assert.equal(changedCalls,13);assert.equal(fullCalls,0);assert.equal(auto.status().state,'up-to-date');assert.equal(saved?.pendingChanged,undefined);assert.equal(told,1,'successful vectors notify readers after the retry');
    auto.stop();
  } finally { Date.now = realNow; }
}
console.log('Embedding auto-indexer tests passed.');

// Window visibility can change between batches. A visible desktop must leave
// time for map navigation, without imposing that limit on a headless worker.
{
  let visible = true;
  const limits: number[] = [];
  pending = 60; scanWindowOnly = false;
  const desktop = createEmbeddingAutoIndexer({
    indexer: {...indexer, async runLeads(limit: number) {
      limits.push(limit); return { checked: 0, leads: 0, exhausted: true };
    }} as never,
    provider: { availability: async () => ({ available: true }) },
    allowed: () => true, foreground: () => visible,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return {}; },
    clearTimer: () => { timers.length = 0; },
  });
  desktop.start(); await fire();
  assert.deepEqual(limits, [20]); assert.equal(pending, 55);
  visible = false; assert.equal(await fire(), 6000);
  assert.equal(pending, 30); assert.equal(timers[0].ms, 3000);
  desktop.stop();
}
