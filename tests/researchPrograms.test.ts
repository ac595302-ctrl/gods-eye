import assert from 'node:assert/strict';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { ResearchPrograms } from '../src/features/ask-ai/server/research/programs';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';
import type { ResearchProgram } from '../src/shared/researchProgram';

// An answer's program goes to the window that asked, once, with the sources it named; the model reads what it said, and the
// step keeps the program whole. Here the "window" is this test, so the replies are written by hand.
const signal = new AbortController().signal;
const programs = new ResearchPrograms(40);
await assert.rejects(programs.run({ purpose: 'Nobody takes it', code: 'print(1)', data: {}, seconds: 1 }, signal, () => {}), /No window of the app/);
let id = '';
const running = programs.run({ purpose: 'Taken once', code: 'print(1)', data: {}, seconds: 1 }, signal, program => { id = program.id; });
assert.throws(() => programs.finish(id, { output: '1', ms: 1 }), /ended/, 'a result needs a program that was taken');
assert.equal(programs.take(id).code, 'print(1)'); assert.throws(() => programs.take(id), /already taken/);
assert.throws(() => programs.finish(id, { output: 'x'.repeat(9000), ms: 1 })); programs.finish(id, { output: '1', ms: 3 });
assert.deepEqual(await running, { output: '1', ms: 3 });
const ended = new AbortController(), lost = programs.run({ purpose: 'Stopped', code: '1', data: {}, seconds: 1 }, ended.signal, () => {}); ended.abort();
await assert.rejects(lost, /answer ended/);

const bars = (days: number) => ({ columns: ['date', 'close'], rows: Array.from({ length: days }, (_, index) => `${new Date(Date.parse('2020-01-01') + index * 86_400_000).toISOString().slice(0, 10)},${100 + index}`).join('\n'),
  count: days, first: '2020-01-01', last: days===1000?'2022-09-26':'2020-01-30', currency: 'USD', exchangeTimezone: 'UTC', basis: 'provider_close' as const, sessionBasis: 'local_day' as const, missing: 0, splits: [], note: '', source: 'Fixture prices', capturedAt: Date.parse('2026-12-26') });
const seen: Record<string, any> = {}; let problem: unknown, taken: ResearchProgram | undefined;
const engine: ResearchEngine = { id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }), login: async () => ({ status: 'unsupported' }), dispose: async () => {},
  run: async input => { try {
    seen.tools = input.tools.map(tool => tool.name);
    if (!seen.tools.includes('run_program')) { seen.refused = await input.callTool('run_program', { purpose: 'Not offered', code: '1' }).catch(error => String(error)); return 'No programs here'; }
    seen.long = await input.callTool('market_bars', { symbol: 'TSLA', from: '2020-01-01', to: '2022-10-01', fields:'close' });
    seen.short = await input.callTool('market_bars', { symbol: 'AAPL', from: '2020-01-01', to: '2020-02-01', fields:'close' });
    seen.unknown = await input.callTool('run_program', { purpose: 'A source it never read', code: 'print(1)', sources: ['C99'] }).catch(error => error);
    seen.result = await input.callTool('run_program', { purpose: 'Mean close', code: 'print(data.C1.length)', sources: ['C1'], seconds: 5 });
    return `The app ran a program [${seen.long.citationId}]`; } catch (error) { problem = error; throw error; } } } as ResearchEngine;
const index = new FeedResearchSourceIndex(':memory:');
const service: ResearchService = new ResearchService({ engines: [engine], feedSources: index, marketBars: async asked => ({...asked,...bars(asked.symbol === 'TSLA' ? 1000 : 30)}),
  scope: () => ({ gmail: { granted: false, connected: false, labels: [] }, x: { connected: false } }) } as never);
const ask = (more: object, events: ResearchEvent[]) => service.runFeed({ engine: 'codex', model: 'fixture', surface: 'intel', selectedIds: [], question: 'Measure it', requestKey: crypto.randomUUID(), ...more }, event => {
  events.push(event);
  if (event.type === 'program') { taken = service.programs.take(event.program.id); service.programs.finish(event.program.id, { output: '1000', ms: 12 }); }
}, signal);
try {
  const events: ResearchEvent[] = []; await ask({ programs: true }, events); assert.equal(problem, undefined);
  // 1,000 sessions stay out of the model's text and go to the program whole; a short table is still read as it is.
  assert.equal(seen.long.bars.rows, '2020-01-01,100\n2020-01-02,101\n2020-01-03,102\n2022-09-24,1097\n2022-09-25,1098\n2022-09-26,1099'); assert.match(seen.long.note, /data\.C1 in run_program/);
  assert.equal(seen.short.bars.rows.split('\n').length, 30);
  assert.deepEqual('market' in taken!.data.C1 && taken!.data.C1.market,{
    symbol:'TSLA',currency:'USD',source:'Fixture prices',exchangeTimezone:'UTC',sessionBasis:'local_day',
    basis:'provider_close',from:'2020-01-01',to:'2022-10-01',interval:'1d',capturedAt:Date.parse('2026-12-26')
  });
  const table = taken!.data.C1 as { columns: string[]; rows: string }; assert.deepEqual([table.columns, table.rows.split('\n').length, taken!.seconds], [['date', 'close'], 1000, 5]);
  assert.match(String(seen.unknown?.message ?? JSON.stringify(seen.unknown)), /C99 is not a source/);
  assert.equal(seen.result.output, '1000'); assert.match(seen.result.note, /The app ran this program/);
  const step = events.filter(event => event.type === 'trace').map(event => event.trace).filter(trace => trace.tool === 'run_program' && trace.program).at(-1)!;
  assert.deepEqual([step.state, step.summary, step.program], ['completed', 'Ran a program: Mean close', { code: 'print(data.C1.length)', output: '1000', ms: 12 }]);
  // A run without a window (a schedule) is not offered programs, and cannot call one.
  await ask({}, []); assert.ok(!seen.tools.includes('run_program')); assert.ok(seen.refused, 'an unoffered program is refused');
} finally { await service.dispose(); index.close(); }
console.log('Programs of an answer: one window, one take, named sources only, whole receipt, no window means no program.');
