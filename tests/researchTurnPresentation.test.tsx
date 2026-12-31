import React from 'react';import assert from 'node:assert/strict';import {renderToStaticMarkup} from 'react-dom/server';import {ResearchTurnView,type ChatTurn} from '../src/features/ask-ai/ui/research/ResearchPanel';import {normalizeSourceCitationLinks} from '../src/features/ask-ai/runtime/citationLinks';
const raw='A retained finding [Source](C1).';const turn:ChatTurn={id:'presentation',engine:'codex',question:'News overview',answer:normalizeSourceCitationLinks(raw),streamedText:'',state:'completed',traces:[],citations:[{id:'C1',remoteId:'source',provider:'news',title:'Recorded source'}],messages:[{id:'update',kind:'assistant',phase:'commentary',state:'completed',text:'I am inspecting coverage.'},{id:'final',kind:'assistant',phase:'final_answer',state:'completed',text:raw}]};
const before=JSON.stringify(turn),html=renderToStaticMarkup(<ResearchTurnView turn={turn} richMedia={false} onOpenCitation={()=>{}}/>);
assert.equal(html.split('A retained finding').length-1,1,'Citation formatting alone must not produce two final answers');assert.match(html,/Research updates/);assert.doesNotMatch(html,/I am inspecting coverage/,'Closed updates are not drawn');assert.equal(JSON.stringify(turn),before,'Original message/answer bytes and receipts remain untouched');
const failed=renderToStaticMarkup(<ResearchTurnView turn={{...turn,state:'failed',answer:'',error:'Stopped at its deadline'}} richMedia={false} onOpenCitation={()=>{}}/>);assert.match(failed,/Partial output/);assert.doesNotMatch(failed,/research-commentary-history/);
// Opened, the updates are all there (26 Dec 2026: a closed part draws its inside when it is opened).
const {JSDOM}=await import('jsdom'),dom=new JSDOM('<!doctype html><body><div id="root"></div></body>',{url:'http://localhost/',pretendToBeVisual:true});
for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
const {createRoot}=await import('react-dom/client'),host=dom.window.document.getElementById('root')!,view=createRoot(host);
await React.act(async()=>{view.render(<ResearchTurnView turn={turn} richMedia={false} onOpenCitation={()=>{}}/>);});
const updates=host.querySelector<HTMLDetailsElement>('.research-commentary-history')!;assert.ok(updates&&!updates.textContent?.includes('I am inspecting coverage'));
await React.act(async()=>{updates.open=true;updates.dispatchEvent(new dom.window.Event('toggle'));});
assert.ok(updates.textContent?.includes('I am inspecting coverage'),'Opened updates show what the model said while it worked');
await React.act(async()=>{view.unmount();});dom.window.close();
console.log('Completed Feed updates remain inspectable, canonical final answer displays once, failed partials remain visible, and saved bytes are unchanged.');
