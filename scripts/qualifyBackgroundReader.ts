/** Explicit four-call synthetic pilot. No provider pages, operator evidence or
 * Memory admissions. Ordinary tests never run this live harness. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
if (!process.argv.includes('--live')) throw Error('This pilot spends four native model calls. Pass --live explicitly.');
const output=process.argv[process.argv.indexOf('--output')+1];
if(!output||!path.isAbsolute(output))throw Error('Choose an absolute --output JSON path.');
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-reader-pilot-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORKSPACE_DB:path.join(root,'workspace.sqlite')});
const [{createCodexResearchEngine},{summarizeReader}]=await Promise.all([import('../src/features/ask-ai/server/research/codexEngine'),import('../src/features/article-reader/server/readerSummary')]);
const engine=createCodexResearchEngine();
const filler='The source describes the inspection schedule, access arrangements and the remaining repair work. It does not supply any external identity identifiers or financial forecasts. The reported statements have not been independently verified by this exercise. ';
const fixtures=[
  {id:'generic-person',text:'Mira Solano chairs the Harbor Council in Port Amity. On October 1, 2026, Mira Solano said the eastern pier would reopen after an inspection. The Harbor Council published the inspection schedule. '+filler.repeat(3),people:['Mira Solano'],organizations:['Harbor Council']},
  {id:'namesakes',text:'Daniel Hart is the founder of Cedar Tools. His son, Daniel Hart Jr., manages a separate company called Larch Studio. Alex Smith, a baker in Northbridge, supplied bread for the opening ceremony. Another Alex Smith, a local teacher, attended as a guest. None of the people provided a global identity number. '+filler.repeat(3),people:['Daniel Hart','Daniel Hart Jr.','Alex Smith'],organizations:['Cedar Tools','Larch Studio']},
];
const onlyFixture=process.argv.includes('--fixture')?process.argv[process.argv.indexOf('--fixture')+1]:null;
if(onlyFixture&&!fixtures.some(item=>item.id===onlyFixture))throw Error('Unknown synthetic fixture.');
const rows:unknown[]=[];
try {
  const status=await engine.status();
  const model=status.models.find(item=>item.id==='gpt-6-luna');
  if(!status.authenticated||!model||!['low','medium'].every(effort=>model.efforts.includes(effort)))throw Error('The native account must expose GPT-6 Luna low and medium. No fallback is allowed.');
  for(const effort of ['low','medium'])for(const fixture of fixtures.filter(item=>!onlyFixture||item.id===onlyFixture)){
    const result=await summarizeReader({model:'gpt-6-luna',effort,title:'Synthetic qualification: '+fixture.id,url:'https://example.com/synthetic/'+fixture.id,publisher:'Synthetic fixture — not reporting',publishedAt:'2026-10-01',content:fixture.text},engine,status,AbortSignal.timeout(180000),{background:true});
    const entities=result.knowledge.entities;
    const observed=entities.map(item=>({name:item.name,type:item.type,role:item.role,verifiedEvidence:item.evidenceIds.length,id:item.id}));
    const expected=[...fixture.people.map(name=>({name,type:'person'})),...fixture.organizations.map(name=>({name,type:'organization'}))];
    rows.push({effort,fixture:fixture.id,execution:result.execution,expected,observed,
      expectedRecall:expected.filter(gold=>observed.some(item=>item.type===gold.type&&item.name===gold.name)).length/expected.length,
      unsupportedNames:observed.filter(item=>!fixture.text.includes(item.name)),
      ...(fixture.id==='namesakes'?{distinctSameNamedPeople:observed.filter(item=>item.type==='person'&&item.name==='Alex Smith').length===2}:{}),
      note:'Exact-name fixture recall only; this is not a corpus-wide quality or identity-merging score.'});
    await writeFile(output,JSON.stringify({schema:'reader-luna-pilot/v1',synthetic:true,calls:rows.length,rows},null,2),{mode:0o600});
    console.log(JSON.stringify({effort,fixture:fixture.id,elapsedMs:result.execution.elapsedMs,inputCharacters:result.execution.inputCharacters,outputCharacters:result.execution.outputCharacters,usage:result.execution.usage||'native usage unavailable'}));
  }
} finally { await engine.dispose();await rm(root,{recursive:true,force:true}); }
