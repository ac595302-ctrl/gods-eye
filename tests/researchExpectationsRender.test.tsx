import {registerHooks} from 'node:module';
registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,context);}});
import assert from 'node:assert/strict';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';

// The Intel Search prediction layer as rendered inside a real answer: rows with their results, a
// flag on an unsupported result, Next searches filling the owning chat's composer event (never
// sending), and Watch for opening a Predictions draft.
const dom=new JSDOM('<!doctype html><body><section class="research-panel"><div id="root"></div></section></body>',{url:'http://fixture.test/',pretendToBeVisual:true});
for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,Node:dom.window.Node,Element:dom.window.Element,CustomEvent:dom.window.CustomEvent,IS_REACT_ACT_ENVIRONMENT:true,localStorage:dom.window.localStorage}))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
const [{createRoot},{default:ResearchAnswer},{useAppStore}]=await Promise.all([import('react-dom/client'),import('../src/features/ask-ai/ui/research/ResearchAnswer'),import('../src/store/useAppStore')]);
const block={version:1,expectations:[
 {text:'An official notice exists',kind:'expect',result:'confirmed',citationIds:['C1']},
 {text:'A retraction',kind:'falsifier',result:'contradicted',citationIds:['C9']}],
 next:[{question:'Has the port authority published a date?',why:'Separates a review from a decision'}],
 watch:[{indicator:'The decision is published.',subject:'Donald J. Trump',by:'2026-12-15'}]};
const text='The review was announced [C1].\n\n```godseye-expectations\n'+JSON.stringify(block)+'\n```\n\nClosing line.';
const citations=[{id:'C1',provider:'news',remoteId:'a',title:'Port notice',url:'https://example.test/a'}] as any;
const opened:any[]=[];
const launches:any[]=[];
useAppStore.setState({openWindow:((type:string,title:string,data:unknown)=>{launches.push({type,title,data});return 'w';}) as any});
const container=dom.window.document.getElementById('root')!,root=createRoot(container);
await act(async()=>{root.render(<ResearchAnswer text={text} citations={citations} onOpenCitation={citation=>opened.push(citation.id)}/>);});
const panel=container.querySelector('section[aria-label="Expected and found"]')!;
assert.ok(panel,'the block renders as a panel, not as code');
assert.equal(container.querySelector('pre'),null);
assert.match(container.textContent!,/Closing line\./,'prose after the block still renders');
const rows=[...panel.querySelectorAll('.research-expectations-list li')];
assert.deepEqual(rows.map(row=>row.getAttribute('data-result')),['confirmed','contradicted']);
assert.match(rows[0].textContent!,/Found.*Expected to find.*An official notice exists/);
assert.match(rows[1].textContent!,/No matching source receipt/,'a contradicted result citing an unknown source is flagged');
assert.equal(rows[0].querySelectorAll('.research-inline-citation').length,1);
await act(async()=>{(rows[0].querySelector('.research-inline-citation') as HTMLElement).click();});
assert.deepEqual(opened,['C1']);
// Next search: one event on the owning panel with the question; nothing is sent.
const drafts:string[]=[];
dom.window.document.querySelector('.research-panel')!.addEventListener('godseye:research-draft',(event:any)=>drafts.push(event.detail.question));
await act(async()=>{(panel.querySelector('.research-expectations-next button') as HTMLElement).click();});
assert.deepEqual(drafts,['Has the port authority published a date?']);
// Watch → a Predictions draft.
await act(async()=>{(panel.querySelector('.research-expectations-watch-row button') as HTMLElement).click();});
assert.deepEqual(launches.map(item=>[item.type,item.data]),[['predictions',{draftQuestion:'Will this happen by 2026-12-15: The decision is published?',subjectQuery:'Donald J. Trump',draftHorizon:'2026-12-15'}]]);
// A malformed block degrades to a short note; the answer text stays.
await act(async()=>{root.render(<ResearchAnswer text={'Answer.\n\n```godseye-expectations\n{oops\n```'} citations={citations} onOpenCitation={()=>{}}/>);});
assert.match(container.textContent!,/Answer\..*not valid JSON; the answer above is unchanged/s);
await act(async()=>{root.unmount();});
console.log('Intel expectations render: panel, flags, citations, composer draft event, Predictions draft, malformed block');
process.exit(0);
