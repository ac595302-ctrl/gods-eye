import {registerHooks} from 'node:module';
registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,context);}});
import assert from 'node:assert/strict';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';
import type {ToolResult} from '../src/features/tactical-tools/contracts/investigate';
import type {ToolRun} from '../src/features/tactical-tools/ui/investigate/session';
import type {SearchHistoryEntry} from '../src/features/unified-memory/searchHistory/searchHistory';

// Tactical Tools look-ups, 21 Dec 2026: the answer comes first, long tables fold, a failure says what to do next, the
// field keeps its value, a value for another tool opens that tool, and recent look-ups are one press away.
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'http://localhost/',pretendToBeVisual:true});
for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,localStorage:dom.window.localStorage,sessionStorage:dom.window.sessionStorage,HTMLElement:dom.window.HTMLElement,Node:dom.window.Node,CustomEvent:dom.window.CustomEvent,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
const at='2026-12-21T10:00:00.000Z';
const base=(tool:ToolResult['tool'],subject:string,title:string,summary:string,change:Partial<ToolResult<any>>={}):ToolResult<any>=>({tool,subject,title,summary,retrievedAt:at,sections:[],sources:[],failed:[],entities:[],links:[],extra:null,...change});
const long=base('domain','example.com','example.com','example.com: registered 1995-08-14; at least 60 names on its certificates.',{
 sections:[{id:'names',title:'Names on certificates',table:{columns:['Name','First issued'],rows:Array.from({length:60},(_,index)=>({cells:[`host-${index}.example.com`,'2026-01-01']}))}},
  {id:'registration',title:'Registration',facts:[{label:'State',value:'On hold, so it does not work',warn:true}]}],extra:{scans:[],archive:{years:[]}}});
const posts:Array<{path:string;body:any}>=[];
let reply:(path:string,body:any)=>Response|Promise<Response>=()=>new Response(JSON.stringify(long),{status:200});
Object.defineProperty(globalThis,'fetch',{configurable:true,writable:true,value:async(url:string,init?:RequestInit)=>{
 const path=String(url);
 if(!path.startsWith('/api/tools/'))return new Response('{}',{status:404});
 const body=init?.body?JSON.parse(String(init.body)):null;posts.push({path:path.replace('/api/tools/',''),body});
 return reply(path,body);
}});

const {answerLine,emptyAdvice,sectionOrder,startsClosed,worthChecking}=await import('../src/features/tactical-tools/ui/investigate/answer');
// The answer does not begin with the name that stands above it.
assert.equal(answerLine(long),'Registered 1995-08-14; at least 60 names on its certificates.');
assert.equal(answerLine(base('company','X','Acme Corp','Acme Corp (US): owned by Parent Corp.')),'Owned by Parent Corp.');
assert.equal(answerLine(base('company','Acme','Acme','1 registered company named like “Acme”.')),'1 registered company named like “Acme”.');
assert.equal(answerLine(base('host','8.8.8.8','8.8.8.8','8.8.8.8, held by Example Net: 2 open services.',{extra:{ip:'8.8.8.8'}})),'Held by Example Net: 2 open services.');
assert.deepEqual(worthChecking(long),['State: on hold, so it does not work']);
assert.deepEqual(worthChecking(base('domain','a','a','a',{sections:[{id:'mail',title:'',facts:[{label:'Forged mail',value:'Is still delivered',warn:true}]}]})),['Forged mail is still delivered']);
assert.deepEqual(worthChecking(base('host','a','a','a',{sections:[{id:'ports',title:'Open services',table:{columns:['Port','Usual service'],rows:[{cells:['23','Telnet'],warn:true},{cells:['443','Web']},{cells:['3389','Remote desktop'],warn:true}]}}]})),['Telnet and Remote desktop are open to the internet']);
// What answers the question is above; a table that a drawing repeats starts closed.
assert.deepEqual(sectionOrder(long).first.map(section=>section.id),['registration']);
assert.deepEqual(sectionOrder(long).rest.map(section=>section.id),['names']);
assert.equal(startsClosed('mail',{id:'path',title:'',table:{columns:[],rows:[{cells:['1']}]}}),true);
assert.match(emptyAdvice(base('history','example.org/a/b','t','No copy.',{extra:{captures:[]}}))||'',/front page/);
assert.equal(emptyAdvice(long),undefined);

const {recentLookups}=await import('../src/features/tactical-tools/ui/investigate/session');
const run=(id:string,tool:ToolRun['tool'],subject:string,startedAt:number):ToolRun=>({id,tool,subject,state:'done',found:[],startedAt});
const entry=(query:string,kind:string|undefined,lastAt:number,related:SearchHistoryEntry['related']=[]):SearchHistoryEntry=>({key:`${query} (${kind})`,query,kind,related,count:1,firstAt:lastAt,lastAt} as unknown as SearchHistoryEntry);
const recent=recentLookups([run('a','domain','Example.com',50)],[entry('example.com','domain',50),entry('8.8.8.8','host',90,[{id:'wmobj_1',label:'8.8.8.8'}]),entry('old','unknown',99),entry('plain',undefined,99)]);
assert.deepEqual(recent.map(item=>[item.tool,item.subject,item.runId,item.savedId]),[['host','8.8.8.8',undefined,'wmobj_1'],['domain','Example.com','a',undefined]],'newest first, one row for a subject, only this feature’s tools');
assert.equal(recentLookups([],[entry('8.8.8.8','host',90)],'domain').length,0);

const [{createRoot},{default:Investigate},{lookUp},tools]=await Promise.all([import('react-dom/client'),import('../src/features/tactical-tools/ui/investigate/Investigate'),import('../src/features/tactical-tools/ui/investigate/session'),import('../src/features/tactical-tools/ui/investigate/tools')]);
const host=dom.window.document.getElementById('root')!,root=createRoot(host);
let pane:any='domain';
const show=()=>act(async()=>root.render(<Investigate pane={pane} onPane={next=>{pane=next;}} strip/>));
const settle=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
const button=(text:string|RegExp)=>[...host.querySelectorAll('button')].find(item=>typeof text==='string'?item.textContent===text:text.test(item.textContent||''));
const field=()=>host.querySelector('.inv-ask input:not([type=checkbox]),.inv-ask textarea') as HTMLInputElement;
const type=async(value:string)=>act(async()=>{const element=field();Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element),'value')!.set!.call(element,value);element.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});
const press=async(item:Element|undefined)=>{assert.ok(item);await act(async()=>(item as HTMLElement).click());await settle();};

// A look-up that began on the Overview: its value is in the field, the answer is above the long table, which is folded.
await act(async()=>lookUp('domain','example.com',{visit:false}));await show();await settle();
assert.equal(field().value,'example.com','the field keeps the value that was looked up');
assert.equal(host.querySelector('.inv-answer')!.textContent,'Registered 14 Aug 1995; at least 60 names on its certificates.');
assert.match(host.querySelector('.inv-worth')!.textContent!,/State: on hold/);
assert.equal(host.querySelectorAll('tbody tr').length,8);
await press(button('Show all 60'));assert.equal(host.querySelectorAll('tbody tr').length,60);
// The same look-up from elsewhere asks nothing again; the button of the tool does.
await act(async()=>lookUp('domain','EXAMPLE.com',{visit:false}));assert.equal(posts.length,1);
await press(button('Look up again'));assert.equal(posts.length,2);

// One press fills the example; nothing is sent.
pane='wallet';await show();await press(button(/^Try 1A1z/));
assert.equal(field().value,tools.INVESTIGATE_TOOLS.find(item=>item.id==='wallet')!.example);assert.equal(posts.length,2);
// A value for another tool opens that tool with the value filled in, and waits for one press.
await type('person@example.com');await press(button('Look up'));
assert.notEqual(pane,'wallet');await show();
assert.ok(field().value,'the value came along');assert.equal(posts.length,2,'nothing is sent by the move');
assert.match(host.querySelector('.inv-ask [role=status]')!.textContent!,/\S/);

// Each refusal says what to do next.
for(const [status,error,next] of [[429,'The source is limiting requests. Wait a minute, then try again.','Try again'],[503,'No source could be reached. This computer looks offline: connect it, then try again.','Try again'],[502,'The archive did not answer.','Open it at the source']] as const){
 reply=()=>new Response(JSON.stringify({error}),{status});
 pane='history';await show();await type(`example.com/${status}`);await press(button('Look up'));
 assert.equal(host.querySelector('[role=alert]')!.textContent,error);
 assert.ok(button('Try again'));
 assert.equal([...host.querySelectorAll('.inv-trouble a')].some(link=>link.textContent==='Open it at the source'),status!==503,`${status} ${next}`);
}
// A request with no answer at all is not shown in the browser's words.
reply=()=>{throw new TypeError('Failed to fetch');};
await press(button('Try again'));
assert.equal(host.querySelector('[role=alert]')!.textContent,'This look-up did not finish. Try it again.');
await act(async()=>root.unmount());

// The kind of search is part of what is remembered: one name looked up as a company and as a user name is two entries.
const history=await import('../src/features/unified-memory/searchHistory/searchHistory');
history.recordSearch('tactical-tools','Acme',undefined,1000,'company');history.recordSearch('tactical-tools','Acme',undefined,2000,'username');
const entries=history.searchHistoryEntries('tactical-tools').filter(item=>item.query==='Acme');
assert.deepEqual(entries.map(item=>item.kind).sort(),['company','username']);
console.log('tacticalToolsAnswers ok');
process.exit(0);
