import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { ResearchAttachments } from '../src/features/ask-ai/server/research/attachments';
import { gmailMailboxKey } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailConnection';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';

const snapshot = { accountId:'reader@example.test', generation:'123', scopes:['https://mail.google.com/'] };
const A = gmailMailboxKey(snapshot, 'on1')!;
const B = gmailMailboxKey({ ...snapshot, generation:'124' }, 'on1')!;
assert.notEqual(A, B);
assert.notEqual(A, gmailMailboxKey(snapshot, 'on2'));
assert.equal(gmailMailboxKey(snapshot, null), undefined);
assert.equal(gmailMailboxKey({ ...snapshot, scopes: [] }, 'on1'), undefined);
const original = { id: 'message-01', threadId: 'thread-01', labelIds: ['INBOX'], subject: 'Bounded', bodyText: 'Personal text',
  receivedAt: '2021-03-02T04:00:00Z', readRevision: 'a'.repeat(64), mailboxKey: A, bodyHtml: '',
  attachments: [{ partId:'0.1', filename:'review.txt', mimeType:'text/plain', size:7 }] };
const selected = { mailboxKey:A, messageId:original.id, threadId:original.threadId, revision:original.readRevision };
let grant = true, key: string | undefined = A, message = original, change = '', providerReads = 0, parts = 0, engineCalls = 0;
let prompt = '', attachmentText: string | undefined, partId = '';
const files = new ResearchAttachments();
const engine: ResearchEngine = { id:'codex',
  status:async () => ({ id:'codex', installed:true, authenticated:true, models:[{id:'fixture', name:'Fixture', efforts:[]}] }),
  login:async () => ({ status:'completed' }), dispose:async () => {},
  run:async input => {
    engineCalls++; prompt = input.prompt;
    assert.equal(input.tools.some(tool => tool.name === 'research_search'), false);
    const file = input.attachments?.at(-1);
    attachmentText = file?.text; partId = file?.id || '';
    if (change === 'engine') key = B;
    return 'An answer [C1].';
  },
};
const service = new ResearchService({ engines:[engine], attachments: files,
  scope: () => ({gmail:{granted:grant,labelIds:[]},x:{granted:false}}), policyBinding: () => key || 'off',
  invoke: async () => { throw Error('No mailbox search authorized'); },
  mailbox: { key: () => key, revision: () => 'saved',
    read:async id => { providerReads++; assert.equal(id, original.id); if (change === 'message') key = B; return message; },
    part:async (id, part, signal, expected) => {
      parts++; assert.equal(expected,A); assert.equal(id,original.id); assert.equal(part,'0.1'); assert.equal(signal.aborted,false);
      if (change === 'part') key = undefined;
      return { filename:'review.txt', mimeType:'text/plain', bytes:Buffer.from('receipt') };
    },
  },
});
async function run(ref: unknown, operator = true, extra = {}) {
  const events: ResearchEvent[] = [];
  await service.run({ requestKey:crypto.randomUUID(), question:'Describe the selected item.', model:'fixture', engine:'codex',
    scope:{providers:[],dateFrom:'2026-12-28',dateTo:'2026-12-28',allowExternalProcessing:true},
    gmailSelection:ref, ...extra }, event => events.push(event), new AbortController().signal, undefined, operator);
  const end = events.at(-1); assert.ok(end?.type === 'completed');
  return { end, citations:events.flatMap(event => event.type === 'citation' ? [event.citation] : []) };
}
try {
  await assert.rejects(run(selected,false),/Gmail/);
  await assert.rejects(run({...selected,bytes:'raw'}),/Invalid/);
  await assert.rejects(run({...selected,mailboxKey:B}),/Gmail/);
  await assert.rejects(run(undefined,true,{attachedContext:{label:'Gmail · Old',text:'private'}}),/Gmail/);
  grant = false; await assert.rejects(run(selected),/Gmail/); grant = true;
  assert.equal(providerReads,0);
  const first = await run(selected);
  assert.equal(first.end.state,'completed'); assert.match(prompt,/Personal text/); assert.equal(first.citations[0].mailboxKey,A);
  assert.equal(service.mailboxForHistory([first]), A);
  assert.throws(()=>service.mailboxForHistory([{citations:[{...first.citations[0],mailboxKey:undefined}]}]),/Gmail/);
  message = {...original,bodyText:'',bodyHtml:'<p>Visible</p><script>untrustedCode()</script><p style="display: none">hidden words</p>'};
  assert.equal((await run(selected)).end.state,'completed'); assert.match(prompt,/Visible/); assert.doesNotMatch(prompt,/untrustedCode|hidden words/);
  message = original;
  const attachment = {...selected,partId:'0.1'};
  assert.equal((await run(attachment)).end.state,'completed'); assert.equal(attachmentText,'receipt');
  assert.doesNotMatch(prompt,/Personal text/); assert.ok(partId); assert.throws(()=>files.resolve([partId]),/expired/);
  assert.equal(files.original(partId), null);
  assert.equal((await run({...attachment,partId:'1.9'})).end.state,'failed');
  assert.equal((await run({...selected,threadId:'other'})).end.state,'failed');
  message = {...original,readRevision:'b'.repeat(64)};
  assert.equal((await run(selected)).end.state,'failed');
  message = original; change = 'message';
  assert.equal((await run(attachment)).end.state,'failed'); assert.equal(parts,1);
  assert.throws(()=>service.mailboxForHistory([first]),/Gmail/);
  await assert.rejects(run(undefined,true,{historyMailboxKey:A}),/Gmail/);
  key = A; change = 'part';
  assert.equal((await run(attachment)).end.state,'failed'); assert.equal(engineCalls,3);
  key = A; change = 'engine';
  const rejected = await run(selected);
  assert.equal(rejected.end.state,'failed'); assert.equal(rejected.end.answer,'');
  console.log('Gmail selection: bounded reviewed reads, HTML, MIME bytes, stale grants, saved history and late replies passed.');
} finally { await service.dispose(); }
