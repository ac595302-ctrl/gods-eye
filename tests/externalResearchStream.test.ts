import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Writable } from 'node:stream';
import { createResearchClient } from '../src/features/ask-ai/ui/research/researchClient';
import { researchStreamWriter } from '../src/features/ask-ai/server/research/streamWriter';
import type { ResearchEvent, ResearchRunRequest } from '../src/shared/externalResearch';

const request: ResearchRunRequest & { selectedIds: string[] } = { requestKey: 'synthetic-stream-01', engine: 'codex', model: 'fixture', question: 'Long answer', selectedIds: [], scope: { providers: [], dateFrom: '2026-09-30', dateTo: '2026-09-30', allowExternalProcessing: true } };
const completed = (answer = 'Complete'): ResearchEvent => ({ type: 'completed', runId: 'fixture', state: 'completed', answer });
const line = (event: unknown) => JSON.stringify(event) + '\r\n';
function fixture(body: string, split = 127, limits: { maxAnswerChars?: number } = {}) {
  let cancelled = false, offset = 0;
  const bytes = new TextEncoder().encode(body);
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.slice(offset, offset + split)); offset += split;
    },
    cancel() { cancelled = true; },
  });
  const client = createResearchClient((async () => new Response(stream)) as typeof fetch, limits);
  return { client, cancelled: () => cancelled };
}

for (const surface of ['run', 'runFeed'] as const) test(`${surface}: thousands of token fragments preserve answer and terminal order`, async () => {
  const text = 'Geografía 🌍 ';
  const body = line({ type: 'started', runId: 'fixture' }) + line({ type: 'future-compatible-event' })
    + Array.from({ length: 3000 }, () => line({ type: 'delta', text })).join('')
    + line(completed(text.repeat(3000))) + line({ type: 'delta', text: 'must not appear'.repeat(1000) });
  const source = fixture(body, 71), events: ResearchEvent[] = [];
  await source.client[surface](request, new AbortController().signal, event => events.push(event));
  assert.equal(events.filter(event => event.type === 'delta').map(event => event.text).join(''), text.repeat(3000));
  assert.equal(events.at(-1)?.type, 'completed');
  assert.equal(source.cancelled(), true, 'terminal event cancels unread transport');
});

test('stream safety budgets still reject control/unknown/empty floods, excessive text and malformed transport', async () => {
  const cases = [
    [line({ type: 'started', runId: 'fixture' }).repeat(513), /control-event limit/],
    [line({ type: 'unknown' }).repeat(513), /control-event limit/],
    [line({ type: 'delta', text: '' }).repeat(513), /control-event limit/],
    [line({ type: 'delta', text: 'x'.repeat(60001) }).repeat(2), /answer exceeded/],
    [line(completed('x'.repeat(120001))), /answer exceeded/],
    ['{malformed}\n', /malformed JSON/],
    ['x'.repeat(320 * 1024), /event exceeded/],
    [' '.repeat(4 * 1024 * 1024 + 1) + '\n', /stream exceeded its size limit/],
  ] as const;
  for (const [body, error] of cases) {
    const source = fixture(body + line(completed()), body.length, /stream exceeded/.test(String(error)) ? {} : { maxAnswerChars: 120_000 });
    await assert.rejects(source.client.run(request, new AbortController().signal, () => {}), error);
    assert.equal(source.cancelled(), true, 'failed parsing must cancel the upstream stream');
  }
});

test('an answer of a million characters arrives whole: there is no limit on its length', async () => {
  const text = 'A long report about a harbour. '.repeat(34_000), body = line({ type: 'started', runId: 'fixture' }) + text.match(/[^]{1,40}/g)!.map(part => line({ type: 'message_delta', id: 'final', kind: 'assistant', text: part })).join('')
    + line({ type: 'message', message: { id: 'final', kind: 'assistant', text, state: 'completed', phase: 'final_answer' } }) + line(completed(text));
  const events: ResearchEvent[] = [], source = fixture(body, 65_536), started = performance.now();
  await source.client.run(request, new AbortController().signal, event => events.push(event));
  const last = events.at(-1)!; assert.ok(last.type === 'completed' && last.answer === text); assert.ok(performance.now() - started < 10_000);
});

test('Intel item deltas preserve multiple messages without counting tokens as control events', async () => {
  const body = line({ type: 'message', message: { id: 'update', kind: 'assistant', text: 'Checking scope.', state: 'completed', phase: 'commentary' } })
    + Array.from({ length: 3000 }, () => line({ type: 'message_delta', id: 'final', kind: 'assistant', text: 'x' })).join('')
    + line({ type: 'message', message: { id: 'final', kind: 'assistant', text: 'x'.repeat(3000), state: 'completed', phase: 'final_answer' } })
    + line(completed('x'.repeat(3000)));
  const source = fixture(body, 71), events: ResearchEvent[] = [];
  await source.client.runFeed!(request, new AbortController().signal, event => events.push(event));
  assert.equal(events.filter(event => event.type === 'message_delta').length, 3000);
  assert.equal(events.filter(event => event.type === 'message').length, 2);
  assert.equal(events.at(-1)?.type, 'completed');
});

test('abort releases a pending stream read without replaying a run', async () => {
  let calls = 0, cancelled = false;
  const client = createResearchClient((async () => { calls++; return new Response(new ReadableStream({ cancel() { cancelled = true; } })); }) as typeof fetch);
  const controller = new AbortController();
  const run = client.run(request, controller.signal, () => {});
  const rejected = assert.rejects(run, /abort/i);
  await new Promise(resolve => setTimeout(resolve, 5)); controller.abort(); await rejected;
  assert.equal(calls, 1); assert.equal(cancelled, true);
});

test('server queues normal backpressure without cancelling and flushes events in order', async () => {
  const chunks: string[] = [];
  const output = new Writable({ highWaterMark: 16, write(chunk, _encoding, callback) {
    chunks.push(String(chunk)); setTimeout(callback, 1);
  } });
  const controller = new AbortController(), writer = researchStreamWriter(output, controller);
  try {
    for (let i = 0; i < 1000; i++) writer.write({ type: 'delta', text: `${i},` });
    writer.write(completed('x'.repeat(1_000_000))); await writer.flush();
    assert.equal(controller.signal.aborted, false);
    const events = chunks.join('').trim().split('\n').map(value => JSON.parse(value));
    assert.equal(events.length, 1001); assert.equal(events[999].text, '999,'); assert.equal(events[1000].answer.length, 1_000_000);
  } finally { writer.dispose(); output.destroy(); }
});

test('server still aborts a stalled oversized consumer and disconnect releases flush', async () => {
  const output = new Writable({ highWaterMark: 1, write() { /* deliberately never drains */ } });
  const controller = new AbortController(), writer = researchStreamWriter(output, controller);
  try {
    for (let i = 0; i < 130; i++) writer.write({ type: 'delta', text: 'x'.repeat(32768) });
    await writer.flush(); assert.equal(controller.signal.aborted, true);
  } finally { writer.dispose(); output.destroy(); }
  const disconnected = new Writable({ highWaterMark: 1, write() {} });
  const owner = new AbortController(), stream = researchStreamWriter(disconnected, owner);
  try { stream.write(completed()); const flushed = stream.flush(); disconnected.destroy(); await flushed; assert.equal(owner.signal.aborted, true); }
  finally { stream.dispose(); }
});

for (const surface of ['run', 'runFeed'] as const) test(`${surface}: large source and activity collections use bytes instead of the control-event cap`, async () => {
  const receipts = Array.from({ length: 1200 }, (_, at) => line({ type: 'citation', citation: { id: `W${at}`, provider: 'news', remoteId: `synthetic-${at}`, title: `Source ${at}`, url: `https://example.test/${at}` } }) + line({ type: 'trace', trace: { id: `T${at}`, tool: 'codex_web_search', summary: `Read ${at}`, state: 'completed' } })).join('');
  const source = fixture(line({ type: 'started', runId: 'fixture' }) + receipts + line(completed()), 8192);
  const events: ResearchEvent[] = [];
  await source.client[surface]!(request, new AbortController().signal, event => events.push(event));
  assert.equal(events.filter(event => event.type === 'citation').length, 1200);
  assert.equal(events.filter(event => event.type === 'trace').length, 1200);
  assert.equal(events.at(-1)?.type, 'completed');
});

test('queued expert activity is preserved by the actual stream parser',async()=>{
  const source=fixture(line({type:'agent',agent:{id:'D3',name:'Queued verifier',task:'Await an execution slot',state:'queued',summary:'Not yet executed'}})+line(completed()));const events:ResearchEvent[]=[];
  await source.client.runFeed!(request,new AbortController().signal,event=>events.push(event));const queued=events.find(event=>event.type==='agent');assert.equal(queued?.type==='agent'?queued.agent.state:undefined,'queued');
});


test('host activity is typed, scoped to the started run, and cannot invent a phase',async()=>{
 const id='e1ba7abc-6b30-48c8-95c8-3b7a2a43b942';const progress={type:'progress',progress:{runId:id,phase:'reading',elapsedMs:25000,limitMs:600000,lastActivity:'Read indexed article',quietMs:0}};
 const seen:ResearchEvent[]=[];await fixture(line({type:'started',runId:id})+line(progress)+line(completed())).client.run(request,new AbortController().signal,e=>seen.push(e));assert.equal(seen[1].type,'progress');
 await assert.rejects(fixture(line({type:'started',runId:id})+line({...progress,progress:{...progress.progress,phase:'thinking-secret'}})+line(completed())).client.run(request,new AbortController().signal,()=>{}));
 await assert.rejects(fixture(line({type:'started',runId:'other'})+line(progress)+line(completed())).client.run(request,new AbortController().signal,()=>{}),/current research run/);
});

for (const surface of ['run','runFeed'] as const) test(surface + ': stream citations keep paired editions and isolate mailbox identity', async () => {
  const valid = { articleId: 'wire:123', revisionId: 'r-1.5' };
  const owner = 'a'.repeat(64);
  const examples = [
    { provider: 'news', newsReference: valid, mailboxKey: owner },
    { provider: 'news', newsReference: { articleId: 'wire:123' } },
    { provider: 'news', newsReference: { ...valid, revisionId: '../other' } },
    { provider: 'gmail', newsReference: valid, mailboxKey: owner },
    { provider: 'gmail', mailboxKey: 'bad' },
  ];
  const frames = examples.map((fields, index) => line({ type: 'citation',
    citation: { id: 'C' + (index + 1), remoteId: 'source-' + index, title: 'Evidence', ...fields },
  })).join('');
  const source = fixture(line({ type: 'started', runId: 'fixture' }) + frames + line(completed()), 9);
  const events: ResearchEvent[] = [];
  await source.client[surface](request, new AbortController().signal, event => events.push(event));
  const citations = events.flatMap(event => event.type === 'citation' ? [event.citation] : []);
  assert.deepEqual(citations.map(item => item.newsReference), [valid, undefined, undefined, undefined, undefined]);
  assert.deepEqual(citations.map(item => item.mailboxKey), [undefined, undefined, undefined, owner, undefined]);
});
