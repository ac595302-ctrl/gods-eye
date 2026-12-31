import assert from 'node:assert/strict';
import {completePrefix,parseScript,tokenize} from '../src/shared/sceneScript/parse';
import {Builtin,Evaluator,DEFAULT_LIMITS,newObject,type Value} from '../src/shared/sceneScript/evaluate';
import {replyFormat,runSceneScript,sceneScriptOf,SceneScriptStream} from '../src/shared/sceneScript/runSceneScript';
import {helpers,partArea,partBounds} from '../src/shared/sceneScript/sceneApi';
import {nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

/** Evaluates a script and returns the value of its global `result`. */
function evaluate(source:string,limits=DEFAULT_LIMITS):Value{
 const captured:{value?:Value}={};
 const globals={...helpers(1),keep:new Builtin('keep',([value]:Value[])=>{captured.value=value;return undefined;})};
 const run=new Evaluator(source,globals,limits);run.runProgram(parseScript(source));return captured.value;
}
const fails=(source:string,pattern:RegExp,limits=DEFAULT_LIMITS)=>assert.throws(()=>evaluate(source,limits),(error:Error)=>{assert.match(error.message,pattern,source);return true;});

// --- The language: the everyday JavaScript a model writes.
assert.equal(evaluate('keep(1 + 2 * 3 ** 2)'),19);
assert.equal(evaluate('keep(2 ** 3 ** 2)'),512,'** is right-associative');
assert.equal(evaluate('keep((1 - 2) - 3)'),-4);
assert.equal(evaluate('const a = [1,2,3].map(x => x * 2).filter(x => x > 2).reduce((s, x) => s + x, 0); keep(a)'),10);
assert.deepEqual(evaluate('const out = []; for (let i = 0; i < 4; i++) { if (i === 2) continue; out.push(i) } keep(out)'),[0,1,3]);
assert.deepEqual(evaluate('let n = 0, out = []; while (true) { n++; if (n > 3) break; out.push(n) } keep(out)'),[1,2,3]);
assert.deepEqual(evaluate('function f(a, b = 10, ...rest) { return [a, b, rest.length] } keep(f(1, undefined, 3, 4))'),[1,10,2]);
assert.deepEqual(evaluate('const [x, , z = 9] = [1, 2]; const {p, q: {r}, ...others} = {p: 1, q: {r: 2}, s: 3, t: 4}; keep([x, z, p, r, Object.keys(others)])'),[1,9,1,2,['s','t']]);
assert.equal(evaluate('const name = "wing"; keep(`left-${name}-${1 + 1}`)'),'left-wing-2');
assert.equal(evaluate('keep(fact(5)); function fact(n) { return n <= 1 ? 1 : n * fact(n - 1) }'),120,'function declarations are hoisted');
assert.deepEqual(evaluate('const fs = []; for (let i = 0; i < 3; i++) fs.push(() => i); keep(fs.map(f => f()))'),[0,1,2],'each loop iteration has its own let');
assert.deepEqual(evaluate('const o = {a: 1, b() { return 2 }, ["c" + 1]: 3}; o.d = 4; keep([o.a, o.b(), o.c1, o.d, o.missing])'),[1,2,3,4,undefined]);
assert.deepEqual(evaluate('const a = Array.from({length: 3}, (_, i) => i * i); keep([...a, ...[9]])'),[0,1,4,9]);
assert.equal(evaluate('let s = 0; for (const [i, v] of [[0, 5], [1, 6]].entries()) s += v[1] * i; keep(s)'),6);
assert.equal(evaluate('const t = {a: {b: null}}; keep(t.a?.b?.c ?? "none")'),'none');
assert.equal(evaluate('let x = 5; x += 2; x *= 3; x -= 1; keep(x)'),20);
assert.equal(evaluate('keep(typeof undefinedName === "undefined" && typeof keep === "function")'),true);
assert.equal(evaluate('keep((0.1).toFixed(3) + "|" + [1, [2, 3]].flat().join("-"))'),'0.100|1-2-3');
assert.equal(evaluate('keep(Number.isInteger(4) && !Number.isInteger(4.5) && Number("2.5") === 2.5)'),true);
assert.equal(evaluate('const x = 1\nconst y = x\n  + 2\nkeep(y)'),3,'a line starting with an operator continues the statement');
assert.equal(evaluate('let i = 0\ni++\nkeep(i)'),1);
assert.equal(evaluate('keep(Math.round(Math.hypot(3, 4) * Math.cos(0)))'),5);
assert.deepEqual(evaluate('const r = [3, 1, 2].sort((a, b) => a - b); keep(r)'),[1,2,3]);
assert.equal(evaluate('keep("a,b".split(",").length + "abc".slice(-2).length)'),4);

// --- Errors carry the line and say what is wrong.
fails('const a = 1\na = 2',/Line 2: a is a const/);
fails('const x = 1;\n\nkeep(y)',/Line 3: y is not defined/);
fails('keep(1)\nconst z = z + 1',/Line 2: z is used before its declaration/);
fails('const a = [1]\na.foo()',/Arrays have no “foo”/);
fails('const o = {}\no.f()',/o\.f is not a function/);
fails('keep(1',/Expected “\)”|not closed/);
fails('var a = 1',/Use const or let/);
fails('const s = "abc',/string is not closed|runs past/);

// --- The sandbox: nothing reaches the host.
fails('keep(this)',/“this” is not available/);
fails('keep(new Function("return 1"))',/“new” is not available/);
fails('const o = {}; keep(o.constructor)',/“constructor” is not available/);
fails('const o = {}; keep(o["__proto__"])',/“__proto__” is not available/);
fails('const a = []; keep(a.constructor)',/“constructor” is not available/);
fails('keep("".constructor)',/“constructor” is not available/);
fails('keep((() => 1).constructor)',/“constructor” is not available/);
fails('keep(globalThis)',/globalThis is not defined/);
fails('keep(process)',/process is not defined/);
fails('keep(require)',/require is not defined/);
fails('const o = {}; o.__proto__ = {polluted: true}',/“__proto__” cannot be used/);
fails('const o = {["__proto__"]: 1}',/“__proto__” cannot be used/);
fails('Object.fromEntries([["__proto__", 1]])',/“__proto__” cannot be used/);
fails('keep(Math.constructor)',/“constructor” is not available/);
fails('keep(/abc/)',/Regular expressions are not available/);
fails('import x from "fs"',/“import” is not available/);
fails('keep(eval("1"))',/“eval” is not available/);
fails('const o = {constructor: 1, a: 2}',/“constructor” cannot be used/);
assert.equal(({} as Record<string,unknown>).polluted,undefined,'the host prototype is untouched');
// Bounds: endless loops, deep recursion and huge arrays stop with a readable error.
fails('while (true) {}',/step limit/,{...DEFAULT_LIMITS,steps:200_000});
fails('function f() { return f() } f()',/levels deep/);
fails('const a = []; for (let i = 0; i < 1e9; i++) a.push(i)',/longer than|step limit/,{...DEFAULT_LIMITS,arrayLength:1000});
fails('Array.from({length: 1e9})',/Array\.from\(\{length\}\) needs a length/);
fails('"ab".repeat(1e9)',/too long/);
fails('const a = [1]; a[5] = 2',/leaves a hole/);

// --- Tokens, fences and streamed boundaries.
assert.equal(tokenize('a ?.5 : 1').map(t=>t.value).join(' '),'a ? 0.5 : 1 ','?. before a digit stays a conditional');
assert.equal(sceneScriptOf('{"version":1}'),null);
assert.equal(sceneScriptOf('```json\n{"version":1}\n```'),null);
assert.equal(sceneScriptOf('```js\nscene({})\n```'),'scene({})');
assert.equal(sceneScriptOf('scene({title: "x"})'),'scene({title: "x"})');
assert.equal(replyFormat('  {"version"'),'json');assert.equal(replyFormat('```json\n'),'json');assert.equal(replyFormat('```js\nsc'),'script');
assert.equal(replyFormat('scene('),'script');assert.equal(replyFormat('```'),undefined);
const parses=(source:string)=>(start:number,end:number)=>{try{parseScript(source,start,end);return true;}catch{return false;}};
const prefix=(source:string)=>source.slice(0,completePrefix(source,0,parses(source)));
assert.equal(prefix('const a = 1\nconst b = foo()\n  .bar()\nconst z'),'const a = 1\nconst b = foo()\n  .bar()\n','a chain on the next line is not cut');
assert.equal(prefix('if (a) x()\nelse y()\nz()'),'if (a) x()\nelse y()\n','else stays with its if');
assert.equal(prefix('for (let i = 0; i < 2; i++)\n  box(i)\nq()'),'for (let i = 0; i < 2; i++)\n  box(i)\n','a loop header is not cut from its body');
assert.equal(prefix('const s = `a ${ {b: 1}.b }`\nx()'),'const s = `a ${ {b: 1}.b }`\n');
assert.equal(prefix('box("a", {\n size: [1, 1, 1]\n'),'','an open call is not complete');
assert.equal(prefix('a(); b('),'a();');
assert.equal(prefix('const a = 1\nconst'),'','an unfinished word at the end waits (it may be a longer name)');

// --- Scene scripts: a realistic object, as a model writes it.
const aircraft=`
// Top-down recreation study: a delta-wing aircraft parked on concrete (illustration).
scene({title: "Delta-wing aircraft on concrete", summary: "A parked delta-wing aircraft seen from above, with its apron.", space: "object", units: "m",
  basis: "Illustration from one top-down reference photo; proportions are estimated, not measured."})
const span = param("wingspan", 14.7, {min: 10, max: 20, step: 0.1, unit: "m"})
const length = param("length", 21.9, {min: 15, max: 25, step: 0.1, unit: "m"})
const gear = param("gear-down", true)
group("skin", {color: "#8fa6bd", material: "matte", wear: 0.2})
group("dark", {color: "#2f3a46", material: "metal"})
group("glass", {color: "#3c5a73", material: "glass"})
group("ground", {color: "#9a9890", material: "matte", grime: 0.4})
assembly("jet", {at: [0, 1.4, 0]})
plane("apron", {group: "ground", size: [40, 0.1, 40], at: [0, -0.05, 0]})
within("jet", () => {
  const stations = linspace(-length / 2, length / 2, 9)
  loft("fuselage", {group: "skin", capped: true, sections: stations.map((z, i) => {
    const t = i / (stations.length - 1), w = 0.4 + 1.4 * Math.sin(Math.PI * Math.min(1, t * 1.3))
    return ring([0, 0, z], w, w * 0.8, {axis: "z"})
  })})
  const half = [[0, 4], [span / 2, -6], [span / 2, -7.5], [1.2, -7], [0, -5]]
  extrude("wing", {group: "skin", outline: mirrored(half), thickness: 0.3})
  for (const side of [-1, 1]) {
    extrude(\`fin-\${side < 0 ? "left" : "right"}\`, {group: "skin", outline: [[0, -6], [0, -10], [0.15, -10], [0.15, -6.5]], thickness: 3.6, rotate: [0, 0, 90 + side * 15], at: [side * 2.1, 1.6, 0]})
    if (gear) cylinder(\`wheel-\${side < 0 ? "left" : "right"}\`, {group: "dark", size: [0.9, 0.3, 0.9], rotate: [0, 0, 90], at: [side * 1.8, -1.0, -1.5], count: 300})
  }
  capsule("canopy", {group: "glass", size: [0.9, 2.6, 0.9], rotate: [90, 0, 0], at: [0, 0.75, length / 2 - 4]})
  const engines = range(2).map(i => cylinder(\`nozzle-\${i + 1}\`, {group: "dark", size: [1.1, 1.4, 1.1], rotate: [90, 0, 0], at: [(i - 0.5) * 1.6, 0, -length / 2]}))
  console.log("engines", engines.length)
})
`;
const ran=runSceneScript(aircraft,{maxNodes:1_000_000});
assert.ok(!('problem' in ran),'problem' in ran?ran.problem:'');
if(!('problem' in ran)){
 const parsed=nodeSceneSpecSchema.safeParse({...ran.value,program:ran.program});
 assert.ok(parsed.success,parsed.success?'':JSON.stringify(parsed.error.issues.slice(0,3)));
 const spec=parsed.data!;
 assert.deepEqual(spec.parts.map(part=>part.id),['apron','fuselage','wing','fin-left','wheel-left','fin-right','wheel-right','canopy','nozzle-1','nozzle-2']);
 assert.equal(spec.parts.find(part=>part.id==='wing')!.size[1],0.3,'thickness becomes the extrude height');
 assert.equal(spec.parts.find(part=>part.id==='wheel-left')!.count,300,'an explicit count is kept');
 assert.ok(spec.parts.filter(part=>part.assembly==='jet').length===9&&!spec.parts.find(part=>part.id==='apron')!.assembly,'within() places its parts in the assembly');
 assert.equal(spec.parts.find(part=>part.id==='fuselage')!.label,'Fuselage','labels come from ids');
 const total=spec.parts.reduce((sum,part)=>sum+part.count*(part.repeat?.times??1)*(part.mirror?2:1),0);
 assert.ok(total>70_000&&total<=82_000,`auto counts fill the default 80,000-node budget (${total})`);
 const apron=spec.parts.find(part=>part.id==='apron')!,canopy=spec.parts.find(part=>part.id==='canopy')!;
 assert.ok(apron.count/partArea(apron as never)<canopy.count/partArea(canopy as never)*1.01+1e-9&&apron.count>canopy.count,'counts follow surface area');
 assert.deepEqual(ran.program.params.map(p=>[p.id,p.value]),[['wingspan',14.7],['length',21.9],['gear-down',true]]);
 assert.deepEqual(ran.notes,['engines 2']);
 assert.equal(spec.arrangements[0].layout,'as-built','a default as-built arrangement');
 // The operator's adjustments re-run the same script: no model call.
 const narrow=runSceneScript(aircraft,{maxNodes:1_000_000,params:{wingspan:11,'gear-down':false,length:99}});
 assert.ok(!('problem' in narrow));
 if(!('problem' in narrow)){
  const parts=(narrow.value.parts as Array<{id:string;outline?:number[][]}>);
  assert.equal(Math.max(...parts.find(part=>part.id==='wing')!.outline!.map(p=>p[0])),5.5,'the wing follows the adjusted span');
  assert.ok(!parts.some(part=>part.id.startsWith('wheel')),'a false toggle removes the gear');
  assert.equal(narrow.program.params.find(p=>p.id==='length')!.value,25,'an override is held inside its range');
 }
 // Deterministic: the same script and values build the same scene.
 assert.deepEqual(runSceneScript(aircraft,{maxNodes:1_000_000}),ran);
}
// Script mistakes are reported with their line, in words a model can act on.
const problem=(source:string)=>{const r=runSceneScript(source,{maxNodes:100_000});assert.ok('problem' in r,source);return 'problem' in r?r.problem:'';};
assert.match(problem('group("a", {color: "#ffffff"})\nbox("b", {group: "a", radius: 2, size: [1,1,1]})'),/Line 2: box "b" has no setting "radius"/);
assert.match(problem('group("a", {})\ngroup("c", {})\nsphere("s", {size: [1,1,1]})'),/Line 3: sphere "s" needs a group/);
assert.match(problem('group("a", {})\nbox("b", {group: "a", size: [1,1]})'),/Line 2: box "b": size/);
assert.match(problem('group("a", {})\nbox("b", {group: "a", size: [1,1,1]})\nbox("b", {group: "a", size: [1,1,1]})'),/Line 3: The id "b" is used twice/);
assert.match(problem('group("a", {material: "rubber"})'),/material must be one of/);
assert.match(problem('box("b", {size: [1,1,1]})'),/declare one with group/);
assert.match(problem('group("a", {})\nloft("l", {group: "a"})'),/needs sections/);
assert.match(problem('group("a", {})\nconst w = param("w", 30, {min: 1, max: 10})'),/outside its range/);
assert.match(problem('group("a", {})\nbox("b", {group: "a", size: [1,1,1], assembly: "car"})'),/assembly "car", which is not declared/);
assert.match(problem('group("a", {})'),/wrote no parts/);
// Bounds of a part, for placing one part against another.
assert.deepEqual(partBounds({id:'b',shape:'box',size:[2,4,6],at:[1,1,1]} as never),{min:[0,-1,-2],max:[2,3,4]});
const turned=partBounds({id:'b',shape:'box',size:[2,4,6],at:[0,0,0],rotate:[0,90,0]} as never);
assert.ok(Math.abs(turned.max[0]-3)<1e-9&&Math.abs(turned.max[2]-1)<1e-9,'rotation turns the bounds');
const placed=runSceneScript('group("a", {})\nbox("body", {group: "a", size: [2, 1, 2]})\nconst top = bounds("body").max[1]\nsphere("knob", {group: "a", size: [0.5, 0.5, 0.5], at: [0, top + 0.2, 0]})',{maxNodes:100_000});
assert.ok(!('problem' in placed)&&Math.abs(((placed as unknown as {value:{parts:Array<{at:number[]}>}}).value.parts[1].at[1])-0.7)<1e-9,'bounds() places one part on another');

// --- The streamed preview sends parts as statements complete, and never stops the build.
{
 const events:Array<{type:string;id?:string;count?:number}>=[];
 const stream=new SceneScriptStream(1_000_000,item=>events.push({type:item.type,...(item.type==='part'?{id:String(item.part.id),count:Number(item.part.count)}:{})}));
 const pieces=['scene({title: "T", summary: "S", basis: "b"})\ngroup("a", {color: "#88aacc"})\n','box("one", {group: "a", size: [1, 1, 1]})\nbox("two", {group: "a",',' size: [2, 2, 2]})\n','const n = 3\nfor (let i = 0; i < n; i++)\n','  sphere(`s${i}`, {group: "a", size: [1, 1, 1]})\n','box("six", {group: "a", size: [1, 1, 1]})\n'];
 let text='';const seen:number[]=[];
 for(const piece of pieces){text+=piece;stream.update(text);seen.push(events.filter(e=>e.type==='part').length);}
 // A statement runs once the next line has started with something that cannot continue it; a for header waits
 // for its body. The last statement waits for more text (the complete reply runs it).
 assert.deepEqual(seen,[0,1,1,2,2,5],'parts arrive as their statements complete');
 assert.equal(events[0].type,'header');
 assert.ok(events.filter(e=>e.type==='part').every(e=>e.count!>=40&&e.count!<=12_000),'provisional counts stay bounded');
 assert.equal(stream.stopped,undefined);
 stream.update(text+'broken()\nend()\n');
 assert.equal(events.filter(e=>e.type==='part').length,6);
 assert.match(stream.stopped||'',/Line 9: broken is not defined/,'a preview problem stops the preview only, with its line');
 stream.update(text+'broken()\nend()\nbox("seven", {group: "a", size: [1, 1, 1]})\nz()');
 assert.equal(events.filter(e=>e.type==='part').length,6,'a stopped preview stays stopped');
}
// A reply that is an object literal script is not mistaken for JSON, and keep() records a kept part.
const kept=runSceneScript('group("a", {})\nkeep("ring-band", {offset: [0, 0, 1]})\nbox("x", {group: "a", size: [1,1,1]})',{maxNodes:100_000});
assert.ok(!('problem' in kept)&&JSON.stringify((kept as unknown as {value:{keepParts:unknown}}).value.keepParts)==='[{"id":"ring-band","offset":[0,0,1]}]');
void newObject;

// The example in the model's instructions runs in the app as written (an example that fails would teach mistakes).
{
 const {SCENE_SCRIPT_INSTRUCTIONS,scriptRefinement}=await import('../src/shared/sceneScript/instructions');
 const example=/```js\n([\s\S]*?)\n```/.exec(SCENE_SCRIPT_INSTRUCTIONS)![1];
 const result=runSceneScript(example,{maxNodes:1_000_000});
 assert.ok(!('problem' in result),'problem' in result?result.problem:'');
 if(!('problem' in result)){
  const spec=nodeSceneSpecSchema.parse({...result.value,program:result.program});
  assert.deepEqual(spec.parts.map(part=>part.id),['base','pillar','arm','shade','bulb']);
  const refinement=scriptRefinement(spec)!;
  assert.equal(refinement.previousScript,example);
  assert.deepEqual(refinement.previousParams,{reach:380,'head-tilt':35});
  assert.equal(refinement.previousSceneOutline.parts.length,5);
 }
}

// The operator's adjustment: the same script run again with new values, checked like a reply, with no model call.
{
 const {rerunSceneProgram}=await import('../src/shared/sceneScript/rerunSceneProgram');
 const first=runSceneScript(aircraft,{maxNodes:1_000_000});assert.ok(!('problem' in first));
 if(!('problem' in first)){
  const spec=nodeSceneSpecSchema.parse({...first.value,program:first.program});
  const wider=rerunSceneProgram(spec,{wingspan:18.5,length:21.9,'gear-down':true});
  assert.ok('spec' in wider,'problem' in wider?wider.problem:'');
  if('spec' in wider){
   assert.equal(Math.max(...wider.spec.parts.find(part=>part.id==='wing')!.outline!.map(p=>p[0])),9.25);
   assert.equal(wider.spec.program!.params.find(p=>p.id==='wingspan')!.value,18.5);
   assert.equal(wider.spec.program!.params.find(p=>p.id==='wingspan')!.initial,14.7,'the model’s value is kept for Reset');
   assert.equal(wider.spec.program!.source,spec.program!.source);
  }
  // A fit measured on the old shape is not carried onto the new one, and the operator is told.
  const fittedSpec={...spec,parts:[...spec.parts,{...spec.parts[0],id:'app-fit-1'}]};
  const refit=rerunSceneProgram(fittedSpec as typeof spec,{wingspan:12});
  assert.ok('spec' in refit&&!refit.spec.parts.some(part=>part.id.startsWith('app-fit-'))&&refit.notes.some(note=>/fit to the reference picture/.test(note)));
  // A script that cannot run with the values says why, and nothing changes.
  const boom=nodeSceneSpecSchema.parse({...first.value,program:{...first.program,source:first.program.source.replace('const engines','if (span > 19) missingThing()\n  const engines')}});
  const failed=rerunSceneProgram(boom,{wingspan:19.5});
  assert.ok('problem' in failed&&/could not run with these values\. Line \d+: missingThing is not defined/.test(failed.problem));
  assert.ok('problem' in rerunSceneProgram({...spec,program:undefined},{}),'a construct without a script has nothing to adjust');
 }
}
console.log('scene script language, sandbox, scene functions, streamed preview and adjustment: all checks passed');

// Host additions survive an adjustment: a measured person's skin group and assembly are usable by the script without
// declaring them, and the host's bust part (not written by the script) stays when a value changes.
{
 const {rerunSceneProgram}=await import('../src/shared/sceneScript/rerunSceneProgram');
 const source=`group("cloth", {color: "#334455"})
const reach = param("reach", 30, {min: 10, max: 60})
box("table", {size: [80, 4, 50], at: [0, 70, reach]})
capsule("arm", {group: "skin-1", size: [6, 30, 6], at: [20, 110, 0], assembly: "person-1"})`;
 const provided={groups:[{id:'skin-1',label:'Skin, person 1',material:'skin'}],assemblies:[{id:'person-1',label:'Person 1',at:[0,0,0]}]};
 const first=runSceneScript(source,{maxNodes:20000,provided});
 assert.ok(!('problem' in first),'problem' in first?first.problem:'');
 assert.ok('problem' in runSceneScript(source,{maxNodes:20000}),'without the host declarations the group is unknown');
 if(!('problem' in first)){
  const bust={id:'measured-head-1',label:'Measured head, person 1',group:'skin-1',assembly:'person-1',shape:'box' as const,size:[20,25,20],at:[0,140,0],count:3000,details:[] as [string,string][]};
  const spec=nodeSceneSpecSchema.parse({...first.value,parts:[...(first.value.parts as object[]),bust],program:first.program});
  const moved=rerunSceneProgram(spec,{reach:55});
  assert.ok('spec' in moved,'problem' in moved?moved.problem:'');
  if('spec' in moved){
   assert.deepEqual(moved.spec.parts.map(part=>part.id),['table','arm','measured-head-1'],'the host part stays, once');
   assert.equal(moved.spec.parts.find(part=>part.id==='measured-head-1')!.count,3000);
   assert.equal(moved.spec.parts.find(part=>part.id==='table')!.at[2],55);
   assert.deepEqual(moved.spec.groups.map(group=>group.id).sort(),['cloth','skin-1']);
   assert.deepEqual(moved.spec.assemblies!.map(item=>item.id),['person-1']);
  }
 }
 // A script may also declare a host group itself, to set its own colour: it replaces the host's, with no error.
 const declared=runSceneScript(`group("skin-1", {color: "#c08060", material: "skin"})\nbox("hand", {size: [1, 1, 1]})`,{maxNodes:1000,provided});
 assert.ok(!('problem' in declared)&&(declared.value.groups as Array<{id:string;color?:string}>).filter(group=>group.id==='skin-1').length===1);
 // A part with no group joins the script's only own group, never a host group.
 const lone=runSceneScript(`group("wood", {})\nbox("plank", {size: [1, 1, 1]})`,{maxNodes:1000,provided});
 assert.ok(!('problem' in lone)&&(lone.value.parts as Array<{group:string}>)[0].group==='wood');
}
// An adjustment keeps the construct's size: the budget the script first ran with is stored and reused.
{
 const {rerunSceneProgram}=await import('../src/shared/sceneScript/rerunSceneProgram');
 const {countSceneSpecNodes}=await import('../src/shared/nodeSceneSpec');
 const small=runSceneScript(`group("g", {})\nconst n = param("n", 3, {min: 1, max: 8, step: 1})\nfor (let i = 0; i < n; i++) box(\`b\${i}\`, {size: [1, 1, 1], at: [i * 2, 0, 0]})`,{maxNodes:20000});
 assert.ok(!('problem' in small));
 if(!('problem' in small)){
  const spec=nodeSceneSpecSchema.parse({...small.value,program:small.program});
  assert.equal(spec.program!.budget,20000);
  const before=countSceneSpecNodes(spec);assert.ok(before<=20000&&before>19000,String(before));
  let current=spec;
  for(const n of [6,2,8,3]){const next=rerunSceneProgram(current,{n});assert.ok('spec' in next);if('spec' in next)current=next.spec;}
  const after=countSceneSpecNodes(current);
  assert.ok(after<=20000&&after>19000,`the size stays within the operator's budget after four adjustments: ${after}`);
  assert.equal(current.program!.budget,20000);assert.equal(current.parts.length,3);
 }
}
console.log('host declarations, host additions and kept size: checked');
