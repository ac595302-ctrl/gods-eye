/** Explicit native verification of a retained public artifact's missing source; no profile import. */
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';
import {createCodexResearchEngine} from '../src/features/ask-ai/server/research/codexEngine';
import {parseResearchVisual,researchVisualSources} from '../src/shared/researchVisual';
import {splitAnswerVisuals} from '../src/features/ask-ai/runtime/answerVisuals';
import {studioReportSchema,publicationReportTitle} from '../src/features/report-studio/contracts/report';
import type {ResearchCitation,ResearchTrace} from '../src/shared/externalResearch';
if(!process.argv.includes('--native'))throw Error('Explicit --native required.');
const files=(await fs.readdir('output/ask-ai-repair/native')).filter(name=>/^report-public-max-attempt-\d+\.json$/.test(name)).sort();
const capture=JSON.parse(await fs.readFile('output/ask-ai-repair/native/'+files.at(-1),'utf8'));
const terminal=[...capture.events].reverse().find(event=>event.type==='completed');assert.equal(terminal?.state,'completed');
const citations:ResearchCitation[]=capture.events.filter(event=>event.type==='citation').map(event=>event.citation),view=parseResearchVisual(splitAnswerVisuals(terminal.answer).visuals[0].content);
const missing=[...new Set(view.items.flatMap(item=>researchVisualSources(item,citations).missing))];
assert.deepEqual(missing,['https://oig.justice.gov/sites/default/files/reports/23-085.pdf']);
const root=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-public-source-check-')),engine=createCodexResearchEngine({tempRoot:root,runTimeoutMs:120000}),owner=new AbortController(),timer=setTimeout(()=>owner.abort(),125000),traces:ResearchTrace[]=[],receipts:ResearchCitation[]=[];
try{
 const status=await engine.status(owner.signal);if(!status.authenticated||!status.models.some(model=>model.id==='gpt-6-luna'&&model.efforts.includes('max')))throw Error('Existing Luna/max unavailable. No fallback.');
 const answer=await engine.run({model:'gpt-6-luna',effort:'max',signal:owner.signal,tools:[],allowNativeExperts:false,runTimeoutMs:120000,callTool:async()=>{throw Error('No private tools.');},onText:()=>{},onNativeWebSearch:trace=>traces.push(trace),onNativeWebCitation:receipt=>receipts.push(receipt),developerInstructions:'Public source verification only. Inspect the specified public PDF through native web open. No files, shell, private sources, plugins, images or delegation. Return JSON only: {"inspected":boolean,"title":string,"coversEpsteinCustody":boolean}. False if the page cannot be inspected; never infer successful access from a search hit.',prompt:'Inspect https://oig.justice.gov/sites/default/files/reports/23-085.pdf. Identify the observed report title and whether it covers the Bureau of Prisons custody and death of Jeffrey Epstein. This verifies an existing public report source, not a new biography.'});
 await fs.writeFile('output/ask-ai-repair/native/report-public-pdf-verification.json',JSON.stringify({label:'Actual Luna/max public source verification after the completed six-minute report',answer,traces,receipts}));
 const plain=answer.trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,'');const verified=JSON.parse(plain);assert.equal(verified.inspected,true);assert.equal(verified.coversEpsteinCustody,true);
 const observed=receipts.find(receipt=>receipt.url===missing[0]);assert.ok(observed,'exact source identity must have a native operation receipt');
 citations.push({...observed,id:'W:public-source-verification:1',title:typeof verified.title==='string'?verified.title.slice(0,240):observed.title});
 assert.ok(view.items.every(item=>researchVisualSources(item,citations).missing.length===0));
 const report=studioReportSchema.parse({version:1,id:crypto.randomUUID(),title:publicationReportTitle(terminal.answer,'Native public report'),question:'Create a report on Epstein.',answer:terminal.answer,citations,agents:[],createdAt:Date.now(),updatedAt:Date.now()});
 await fs.writeFile('artifacts/refinement-oct12-report/native-public-max-report.json',JSON.stringify(report));
 await fs.writeFile('output/ask-ai-repair/native/report-public-max-qualified-with-source-verification.json',JSON.stringify({label:'Completed real Luna/max public report plus separate actual native verification of one missing PDF receipt; original prose/visual unchanged',capture,sourceVerification:{answer,traces,receipts}}));
 console.log(JSON.stringify({reportElapsedMs:capture.elapsedMs,sources:citations.length,visual:'strict schema and observed-source binding passed',sourceVerification:'actual Luna/max public page inspection',originalAnswerUnchanged:true}));
}finally{clearTimeout(timer);owner.abort();await engine.dispose();await fs.rm(root,{recursive:true,force:true});}
