import assert from 'node:assert/strict';
import { test } from 'node:test';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import ResearchAnswer from '../src/features/ask-ai/ui/research/ResearchAnswer';
import ResearchSourceMedia from '../src/features/ask-ai/ui/research/ResearchSourceMedia';
import type { ResearchCitation } from '../src/shared/externalResearch';
import type { ResearchView } from '../src/shared/researchView';

const citations: ResearchCitation[] = Array.from({ length: 5 }, (_, index) => ({ id: `C${index+1}`, provider: 'news', remoteId: `story-${index}`, title: `Retained story ${index}`, image: `https://example.com/${index}.jpg` }));
const view: ResearchView = { version: 1, surface: 'feed', capturedAt: 1, note: '', truncated: false, nodes: [], edges: [], points: [], stories: citations.map(c => ({ id: c.remoteId, citationId: c.id, title: c.title, publisher: 'Public publisher', date: '', excerpt: '', hasImage: true, coverage: c.id==='C2'?'indexed_article_excerpt':'publisher_page_excerpt' })) };
const render = (text: string, automaticVisuals=true, sourceMedia: ResearchView|undefined=view) => renderToStaticMarkup(<ResearchAnswer text={text} citations={citations} sourceMedia={sourceMedia} automaticVisuals={automaticVisuals} onOpenCitation={()=>{}} />);

test('completed Feed media stays beside exact cited prose with read provenance, opt-in and bounded duplication', () => {
  const dom = new JSDOM(render('Read story [C1].\n\nRetrieved only [C2].\n\nRepeat [C1].\n\nOther reads [C3] [C4] [C5].'));
  assert.equal(dom.window.document.querySelectorAll('figure').length, 3);
  assert.match(dom.window.document.querySelector('.research-illustrated-paragraph')!.textContent!, /Read story/);
  assert.doesNotMatch(dom.window.document.querySelectorAll('figure')[1].textContent!, /Retained story 1/);
  assert.equal((render('Story [C1].', false).match(/<figure/g)||[]).length, 0);
  assert.equal((render('Story [C1].', true, {...view,surface:'map'}).match(/<figure/g)||[]).length, 0);
  const authored=new JSDOM(render('Story [C1].\n\n```godseye-scene\nreturn {html:"<img data-scene-media=\"C1\">",state:{}};\n```'));
  assert.equal(authored.window.document.querySelectorAll('.research-context-media').length, 0, 'authored scene media keeps its own composition');authored.window.close();
  const privateImage = {...citations[0], image:'http://127.0.0.1/private'};
  assert.doesNotMatch(renderToStaticMarkup(<ResearchAnswer text="Story [C1]." citations={[privateImage]} sourceMedia={view} onOpenCitation={()=>{}} />), /<figure/);
  dom.window.close();
});

test('unavailable publisher media collapses its complete figure without deleting prose or source access', async () => {
  const dom=new JSDOM('<body><div id="root"></div></body>',{url:'http://localhost/'});
  const keys=['window','document','HTMLElement','IS_REACT_ACT_ENVIRONMENT'] as const,previous=new Map(keys.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  const {createRoot}=await import('react-dom/client'),container=dom.window.document.getElementById('root')!,root=createRoot(container),opened:string[]=[];
  try{
    await act(async()=>root.render(<><p>Retained explanation</p><ResearchSourceMedia citation={citations[0]} image={citations[0].image!} publisher="Public publisher" onOpen={c=>opened.push(c.id)} /><button>Original source</button></>));
    const image=container.querySelector('img')!;assert.match(image.src,/\/api\/connectors\/research\/image\?url=/);assert.equal(image.getAttribute('decoding'),'async');
    await act(async()=>container.querySelector('figcaption button')!.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true})));assert.deepEqual(opened,['C1']);
    await act(async()=>image.dispatchEvent(new dom.window.Event('error')));assert.equal(container.querySelector('figure'),null);assert.match(container.textContent!,/Retained explanation/);assert.match(container.textContent!,/Original source/);
  }finally{await act(async()=>root.unmount());dom.window.close();for(const [key,descriptor]of previous){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);}}
});
