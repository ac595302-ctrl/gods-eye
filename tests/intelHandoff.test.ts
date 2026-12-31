import assert from 'node:assert/strict';
import { intelHandoff, intelGraphLaunch } from '../src/features/intel-search/ui/intelHandoff';
import { INTEL_SEARCH_PENDING_CONTEXT_KEY, writeIntelPendingContext, readIntelPendingContext } from '../src/features/intel-search/runtime/execution/intelPendingContext';

const values = new Map<string,string>();
Object.defineProperty(globalThis,'localStorage',{ configurable:true,value:{ getItem:(key:string) => values.get(key) || null, setItem:(key:string,value:string) => values.set(key,value), removeItem:(key:string) => values.delete(key) } });
assert.equal(intelHandoff(undefined),null);
// A graph launch cannot become draft text, even when an earlier bridge
// packet is waiting or the singleton holds a legacy picture or prompt.
values.set(INTEL_SEARCH_PENDING_CONTEXT_KEY, JSON.stringify({ createdAt: Date.now(), prompt: 'Pending' }));
const display = { graphConsumer: 'intel-search', graphTicket: 'opaque' };
assert.deepEqual(intelGraphLaunch(display), { ticket: 'opaque' });
assert.equal(intelGraphLaunch({ ...display, graphConsumer: 'sheet' })?.ticket, undefined);
assert.equal(intelGraphLaunch({ question: 'An ordinary question' }), null);
for (const envelope of [display, { graphTicket: 'opaque' }, { graphConsumer: 'intel-search' }, { ...display, graphConsumer: 'sheet' }]) {
  assert.equal(intelHandoff({ ...envelope, prompt: 'Stale', question: 'Restored', selectedIds: ['record'] }), null);
  assert.equal(intelHandoff(envelope), null);
}
assert.equal(intelHandoff(undefined)?.question, 'Pending');
values.clear();
const plain = intelHandoff({ question:'Explain this article',context:{ label:'Publisher story',text:'Explicit excerpt' } });
assert.equal(plain?.question,'Explain this article', 'ordinary launches without a session must not crash');
assert.equal(plain?.text,'Explicit excerpt');
const choice = { version: 1 as const, engine: 'codex' as const, model: 'qualified-fixture', effort: 'high' };
assert.deepEqual(intelHandoff({question:'Check this source',selection:choice})?.selection, choice, 'carry the explicit model and effort into the research draft');
assert.equal(intelHandoff({question:'Check this source',selection:{...choice,engine:'unknown'}})?.selection, undefined);
assert.equal(intelHandoff({question:'Check this source',selection:{...choice,model:'x'.repeat(201)}})?.selection, undefined);
const prompt = 'Investigate this supplied market packet\n\n' + 'Full packet\n'.repeat(6000);
const full = intelHandoff({ prompt,title:'Market context',sessionId:'fresh',createdAt:Date.now() });
assert.equal(await full?.file?.text(),prompt, 'preserve the entire explicit packet rather than silently slicing at 60k');
assert.equal(full?.question,'Investigate this supplied market packet');
values.set(INTEL_SEARCH_PENDING_CONTEXT_KEY,JSON.stringify({ sessionId:'owned',createdAt:Date.now(),prompt:'Owned context',title:'Owned' }));
assert.equal(intelHandoff({ sessionId:'owned' })?.question,'Owned context');
assert.equal(intelHandoff({ sessionId:'another' }),null,'never import a different handoff');
values.set(INTEL_SEARCH_PENDING_CONTEXT_KEY,JSON.stringify({ sessionId:'owned',createdAt:Date.now()-60*60_000,prompt:'Stale context' }));
assert.equal(intelHandoff({ sessionId:'owned' }),null,'never restore an expired handoff into a newly opened chat');
// A question about a mail arrives as the person wrote it, not as the instruction text around it.
const { readerQuestionPrompt } = await import('../src/features/article-reader/runtime/readerIntelService');
const mail = readerQuestionPrompt({ question:'  When is the\n\ndeadline? ',readerKind:'gmail',sourceSnapshot:{ title:'Contract',source:'Gmail',byline:'A. Sender',content:'The deadline is 14 January.' } });
const asked = intelHandoff({ prompt:mail,title:'Contract',sessionId:'mail',createdAt:Date.now() });
assert.equal(asked?.question,'When is the deadline?');
assert.match(await asked!.file!.text(),/From: A\. Sender[\s\S]*The deadline is 14 January\./,'the message goes with the question');
const privateInput = {source:'Gmail Reader',sessionId:'old-reader',prompt:mail,createdAt:Date.now()};
values.set(INTEL_SEARCH_PENDING_CONTEXT_KEY,JSON.stringify(privateInput));
assert.equal(readIntelPendingContext(),null);
assert.equal(values.has(INTEL_SEARCH_PENDING_CONTEXT_KEY),false,'retire raw Reader messages left by older builds');
assert.equal(writeIntelPendingContext(privateInput),false);
assert.equal(intelHandoff(privateInput),null,'never submit raw Gmail excerpts as unbound files');
assert.equal(intelHandoff({...privateInput,source:undefined,gmailIdentity:{}}),null);
assert.equal(writeIntelPendingContext({...privateInput,source:'Article Reader',prompt:'A public article'}),true);
console.log('Intel reviewable handoffs preserve full packets, bind sessions, expire stale context and do not submit a turn.');
