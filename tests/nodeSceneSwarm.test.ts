import assert from 'node:assert/strict';
import { translateNodeScene } from '../src/features/neural-map/server/nodeSceneTranslator';
import { buildSceneFromSpec } from '../src/components/nodeEngine/buildSceneFromSpec';

// Multi-agent Build, qualified with a mocked model transport (no paid run): one plan, one run per
// sub-assembly with bounded concurrency, a merged scene validated whole, and honest failures.
const status: any = { id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', efforts: ['low'] }] };
const plan = { title: 'Desk lamp', summary: 'A lamp built in two pieces.', space: 'object', basis: { kind: 'illustration', note: 'General shape.' },
  groups: [{ id: 'metal', label: 'Metal', material: 'metal' }, { id: 'shade', label: 'Shade' }],
  assemblies: [
    { id: 'base', label: 'Base and arm', brief: 'A round base at y=0 and an arm up to y=40 where the shade attaches.', budget: 2000, region: { center: [0, 20, 0], size: [20, 40, 20] } },
    { id: 'head', label: 'Shade', brief: 'A cone shade hanging from the arm top at y=40.', budget: 1500, region: { center: [0, 40, 10], size: [16, 12, 16] } },
  ] };
const piece = (group: string, count: number, shape = 'cylinder') => ({ version: 1, title: 'Piece', summary: 'One part.', space: 'object', basis: { kind: 'illustration', note: 'Piece.' }, groups: [{ id: group, label: group }],
  parts: [{ id: 'main', label: 'Main', group, shape, size: [6, 6, 6], at: [0, 0, 0], count, details: [] }], points: [], links: [], arrangements: [{ id: 'a', label: 'A', description: 'x', axes: [{ label: 'mm' }], layout: 'as-built' }] });
function engine(replies: (prompt: any, instructions: string) => string, delay = 5) {
  let inFlight = 0; const stats = { calls: 0, peak: 0, prompts: [] as any[] };
  return { stats, engine: { id: 'codex', run: async (input: any) => { stats.calls++; inFlight++; stats.peak = Math.max(stats.peak, inFlight); stats.prompts.push(JSON.parse(input.prompt)); input.onText?.('x'); await new Promise(r => setTimeout(r, delay)); inFlight--; return replies(JSON.parse(input.prompt), input.developerInstructions); } } as any };
}
const base = { model: 'fixture', effort: 'low', request: 'a desk lamp', maxNodes: 5000 };

// 1. Two builders: 3 runs, merged ids prefixed, planner groups kept, builder-only group added.
{
  const { stats, engine: run } = engine(prompt => prompt.operation === 'build-assembly' ? JSON.stringify(prompt.assembly.id === 'base' ? piece('metal', 1800) : piece('glass', 1200, 'cone')) : JSON.stringify(plan));
  const result = await translateNodeScene({ ...base, agents: 2 }, run, status, new AbortController().signal);
  assert.equal(stats.calls, 3); assert.equal(result.execution.runs, 3, 'runs counted honestly');
  assert.deepEqual(result.spec.parts.map(part => part.id), ['base-main', 'head-main']);
  assert.deepEqual(result.spec.groups.map(group => group.id), ['metal', 'shade', 'glass']);
  assert.equal(result.spec.title, 'Desk lamp');
  const builder = stats.prompts.find(prompt => prompt.assembly?.id === 'head');
  assert.equal(builder.maxNodes, 1500); assert.deepEqual(builder.neighbours.map((n: any) => n.id), ['base'], 'each builder knows where the others are');
  assert.equal(buildSceneFromSpec(result.spec).cloud!.part.length, 3000, 'the merged scene builds');
}
// 2. Bounded concurrency: four builders never run more than three at once.
{
  const four = { ...plan, assemblies: [0, 1, 2, 3].map(i => ({ ...plan.assemblies[0], id: 'a' + i, label: 'A' + i, budget: 500 })) };
  const { stats, engine: run } = engine(prompt => prompt.operation === 'build-assembly' ? JSON.stringify(piece('metal', 400)) : JSON.stringify(four), 20);
  const result = await translateNodeScene({ ...base, agents: 4 }, run, status, new AbortController().signal);
  assert.equal(result.execution.runs, 5); assert.ok(stats.peak <= 3, `at most three builders at once (${stats.peak})`);
}
// 3. Honest failures: a bad builder names its sub-assembly; an over-budget or oversized plan is refused before any builder runs.
{
  const { engine: run } = engine(prompt => prompt.operation === 'build-assembly' ? (prompt.assembly.id === 'head' ? 'not json' : JSON.stringify(piece('metal', 100))) : JSON.stringify(plan));
  await assert.rejects(translateNodeScene({ ...base, agents: 2 }, run, status, new AbortController().signal), /"Shade" builder/);
  const greedy = engine(prompt => prompt.operation === 'build-assembly' ? JSON.stringify(piece('metal', 100)) : JSON.stringify({ ...plan, assemblies: plan.assemblies.map(item => ({ ...item, budget: 4000 })) }));
  await assert.rejects(translateNodeScene({ ...base, agents: 2 }, greedy.engine, status, new AbortController().signal), /add up to 8,000 nodes/);
  assert.equal(greedy.stats.calls, 1, 'no builder runs after a refused plan');
  const tooMany = engine(() => JSON.stringify({ ...plan, assemblies: [...plan.assemblies, { ...plan.assemblies[0], id: 'extra' }] }));
  await assert.rejects(translateNodeScene({ ...base, agents: 2 }, tooMany.engine, status, new AbortController().signal), /3 builders; 2 were allowed/);
}
// A rejected assembly cancels its running siblings and never starts the queued fourth builder.
{
 const four={...plan,assemblies:[0,1,2,3].map(index=>({...plan.assemblies[0],id:'assembly-'+index,budget:500}))};
 const started:string[]=[],cancelled:string[]=[];
 const transport={id:'codex',run:async(input:any)=>{
  const prompt=JSON.parse(input.prompt);
  if(!prompt.assembly)return JSON.stringify(four);
  const id=prompt.assembly.id as string;
  started.push(id);
  if(id==='assembly-0')return 'invalid assembly';
  return new Promise<string>((resolve,reject)=>{
   const timeout=setTimeout(()=>resolve(JSON.stringify(piece('metal',100))),20);
   input.signal.addEventListener('abort',()=>{
    clearTimeout(timeout);cancelled.push(id);reject(input.signal.reason);
   },{once:true});
  });
 }} as any;
 await assert.rejects(translateNodeScene({...base,agents:4},transport,status,new AbortController().signal),/builder's scene couldn't be used/);
 assert.deepEqual(cancelled,['assembly-1','assembly-2']);
 assert.deepEqual(started,['assembly-0','assembly-1','assembly-2']);
}
// The host enforces every allocated cap: a builder over its allocation is scaled to fit it and the correction is named
// (nodeBudget.ts); stroke vertices count against the single-scene cap and are never scaled.
{
 const overAllocation=engine(prompt=>prompt.assembly
  ?JSON.stringify(piece('metal',prompt.assembly.id==='base'?2001:100))
  :JSON.stringify(plan));
 const fitted=await translateNodeScene({...base,agents:2},overAllocation.engine,status,new AbortController().signal);
 // 2,001 into 2,000: ⌊2,001 · 2,000 / 2,001⌋ = 2,000.
 assert.deepEqual(fitted.spec.parts.map(part=>part.count).sort((a,b)=>b-a),[2000,100]);
 assert.ok(fitted.adjustments.some(note=>/2,001 → 2,000 nodes\) to fit the 2,000-node budget/.test(note)));
 const strokes=engine(()=>JSON.stringify({...piece('metal',100),strokes:[{
  id:'wire',label:'Wire',group:'metal',path:[[0,0,0],[1,0,0]],details:[],
 }]}));
 await assert.rejects(translateNodeScene({...base,maxNodes:101},strokes.engine,status,new AbortController().signal),/needs at least 102 nodes even with every part at its minimum/);
}
// 4. One agent (the default) keeps the single run; refinements and evidence-backed builds also stay single.
{
  const { stats, engine: run } = engine(() => JSON.stringify(piece('metal', 500)));
  const result = await translateNodeScene(base, run, status, new AbortController().signal);
  assert.equal(stats.calls, 1); assert.equal(result.execution.runs, 1);
}
console.log('nodeSceneSwarm ok');

// Owner's failed watch plan: a valid longer basis must survive plan -> merge,
// without silent clipping or an extra paid repair attempt.
{
 const note='Reference-derived illustration; unmeasured dimensions and hidden surfaces remain estimates. '.repeat(8);
 const {stats,engine:run}=engine(prompt=>prompt.operation==='build-assembly'?JSON.stringify(piece('metal',100)):JSON.stringify({...plan,basis:{kind:'illustration',note}}));
 const result=await translateNodeScene({...base,agents:2},run,status,new AbortController().signal);
 assert.equal(result.spec.basis.note,note.trim());assert.equal(stats.calls,3);
 const bad=engine(()=>JSON.stringify({...plan,basis:{kind:'illustration',note:'x'.repeat(2001)}}));
 await assert.rejects(translateNodeScene({...base,agents:2},bad.engine,status,new AbortController().signal),error=>{
  const rejected=error as Error&{diagnostic?:{preview:string;characters:number}};
  assert.match(rejected.message,/basis.note/);
  assert.equal(rejected.diagnostic?.preview.length,1200);
  assert.ok((rejected.diagnostic?.characters||0)>2001);
  return true;
 });
 assert.equal(bad.stats.calls,1,'out-of-bound prose fails before builders run');
}
// Full procedural expansion at the requested new boundary, no GPU/model work.
{
 const {nodeSceneSpecSchema,nodeTranslateInput}=await import('../src/shared/nodeSceneSpec');
 const {sceneCount,validateNodeScene}=await import('../src/components/nodeEngine/nodeScene');
 const million={...piece('metal',100_000,'box'),parts:Array.from({length:10},(_,i)=>({...piece('metal',100_000,'box').parts[0],id:'part-'+i,at:[i*10,0,0]}))};
 const spec=nodeSceneSpecSchema.parse(million);
 assert.equal(nodeTranslateInput.parse({...base,maxNodes:1_000_000}).maxNodes,1_000_000);
 const scene=buildSceneFromSpec(spec);assert.equal(sceneCount(scene),1_000_000);assert.deepEqual(validateNodeScene(scene),[]);
 assert.equal(nodeSceneSpecSchema.safeParse({...million,parts:million.parts.map((part)=>({...part,repeat:{times:11,move:[0,10,0]}}))}).success,false);
 assert.equal(nodeTranslateInput.safeParse({...base,maxNodes:10_000_001}).success,false);
}
console.log('Long planner note preserved; exact million-node expansion and overflow guards pass.');

// Reference media reaches the planner AND both builders. Review uses one explicit call, with bounded
// structured prior geometry and the render; it cannot start without that visual context.
{
 const image={label:'Synthetic reference',mime:'image/png',data:Buffer.from([0x89,0x50,0x4e,0x47,...Array(20).fill(0)]).toString('base64')};
 const seen:any[]=[];
 const run:any={id:'codex',run:async(input:any)=>{seen.push(input);const prompt=JSON.parse(input.prompt);return JSON.stringify(prompt.operation==='build-assembly'?piece('metal',100):plan);}};
 await translateNodeScene({...base,agents:2,images:[image]},run,status,new AbortController().signal);
 assert.equal(seen.length,3);for(const call of seen)assert.equal(call.attachments[0].name,'Synthetic reference');
 let calls=0;const review:any={id:'codex',run:async(input:any)=>{calls++;assert.match(input.developerInstructions,/VISUAL REVIEW 2/);assert.match(input.developerInstructions,/surface continuity/);assert.equal(JSON.parse(input.prompt).visualReview,2);assert.equal(input.attachments.length,1);return JSON.stringify(piece('metal',100));}};
 const request={...base,qualityReview:2,previousScene:piece('metal',100),images:[image]};
 await translateNodeScene(request,review,status,new AbortController().signal);assert.equal(calls,1);
 await assert.rejects(translateNodeScene({...request,images:[]},review,status,new AbortController().signal),/rendered image/);
 assert.equal(calls,1,'no hidden retry or blind review');
}
console.log('References reach all builders; explicit render-based review guard passes.');

// Ten-million requested ceiling; the default stays conservative. Schema/composition bounds, no GPU stress.
{
 const {nodeSceneSpecSchema,nodeTranslateInput}=await import('../src/shared/nodeSceneSpec');
 const ten={...piece('metal',100_000,'box'),parts:Array.from({length:10},(_,i)=>({...piece('metal',100_000,'box').parts[0],id:'ten-'+i,at:[i*10,0,0],repeat:{times:10,move:[0,10,0]}}))};
 assert.equal(nodeTranslateInput.parse({...base,maxNodes:undefined}).maxNodes,1_000_000);
 assert.equal(nodeTranslateInput.parse({...base,maxNodes:10_000_000}).maxNodes,10_000_000);
 assert.equal(nodeSceneSpecSchema.safeParse(ten).success,true);
 assert.equal(nodeSceneSpecSchema.safeParse({...ten,parts:[...ten.parts,{...ten.parts[0],id:'overflow'}]}).success,false);
}
