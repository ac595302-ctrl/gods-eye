import assert from 'node:assert/strict';
import React from 'react';
import {prerenderToNodeStream} from 'react-dom/static';
// Waits for lazy renderers (the rich answer loads on demand), so the loaded renderer is what is checked.
const renderToStaticMarkup=async(element:React.ReactElement)=>{const {prelude}=await prerenderToNodeStream(element);let html='';for await(const chunk of prelude)html+=chunk;return html;};
import {ResearchTurnView,type ChatTurn} from '../src/features/ask-ai/ui/research/ResearchPanel';
const turn:ChatTurn={id:'presentation',engine:'codex',question:'Show the evidence',answer:'A concise response.\n\n```godseye-scene\nreturn {html:"<p>Evidence</p>",state:{}};\n```',state:'completed',streamedText:'',citations:[],traces:[]};
const scene=await renderToStaticMarkup(<ResearchTurnView turn={turn} richMedia visualPlacement="workspace" onOpenCitation={()=>{}} onShowAnswerVisuals={()=>{}}/>);
assert.match(scene,/A concise response/);assert.doesNotMatch(scene,/Show answer visuals/,'a working scene must not crowd the prose/composer with a redundant library button');
const artifact=await renderToStaticMarkup(<ResearchTurnView turn={{...turn,answer:'A useful page.\n\n```html\n<p></p>\n```'}} richMedia visualPlacement="workspace" onOpenCitation={()=>{}} onShowAnswerVisuals={()=>{}}/>);
assert.match(artifact,/Show answer visuals/,'other images and artifacts retain their explicit workspace control');
const earlier=await renderToStaticMarkup(<ResearchTurnView turn={turn} richMedia visualPlacement="document" activeVisual={false} onOpenCitation={()=>{}} onActivateVisual={()=>{}}/>);
assert.match(earlier,/A concise response/);assert.match(earlier,/Open the drawing/);assert.doesNotMatch(earlier,/<iframe|return \{html|Show answer visuals/,'older visual answers do not retain live frames or expose implementation by default');
console.log('Scene presentation keeps readable prose and ordinary artifact controls without a redundant scene CTA.');

const inline=await renderToStaticMarkup(<ResearchTurnView turn={turn} richMedia visualPlacement="inline" activeVisual={false} onOpenCitation={()=>{}} onActivateVisual={()=>{}}/>);
assert.match(inline,/Open the drawing/);assert.doesNotMatch(inline,/open the expanded workspace|return \{html/,'inline scenes use the same working renderer, not a source-code disclosure');
