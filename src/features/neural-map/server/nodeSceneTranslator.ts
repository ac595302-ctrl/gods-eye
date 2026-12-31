import type {ResearchEngine,ResearchEngineStatus,ResearchNativeSession} from '../../../shared/externalResearch';
import {isResearchEngineValidated} from '../../../shared/researchDiscovery';
import {countSceneSpecNodes,NODE_TRANSLATOR_INSTRUCTIONS,RECORD_SHAPE_INSTRUCTIONS,nodeTranslateInput,type NodeSceneSpec} from '../../../shared/nodeSceneSpec';
import {readNodeSceneReply} from './nodeSceneReply';
import {SCENE_SCRIPT_INSTRUCTIONS,scriptRefinement} from '../../../shared/sceneScript/instructions';
import {z} from 'zod';
import {NodeReplyIncremental} from './nodeSceneIncremental';
import type {NodePreviewEvent} from '../../../shared/nodeBuildPreview';
import {nodeSceneModelSchema} from '../../../shared/nodeSceneSpec';
import {MEASURED_SURFACE_INSTRUCTIONS,measurementBrief,promptSceneSpec} from '../../../shared/measuredSurface';
import {fitBrief,withoutFit} from '../../../shared/referencePaint';
import {ASSEMBLY_INSTRUCTIONS,BUILD_AGENT_CONCURRENCY,NODE_PLAN_INSTRUCTIONS,assemblyPrompt,mergeAssemblies,nodeScenePlanSchema,readNodeScenePlan,runBounded} from './nodeSceneSwarm';


/** Decodes the request's images into bounded attachments, checking each one's real format. */
export function decodeBuildImages(images:ReadonlyArray<{label:string;mime:string;data:string}>){
 return images.map((image,index)=>{
  const data=Uint8Array.from(Buffer.from(image.data,'base64'));
  const png=data[0]===0x89&&data[1]===0x50&&data[2]===0x4e&&data[3]===0x47,jpeg=data[0]===0xff&&data[1]===0xd8,webp=data[8]===0x57&&data[9]===0x45&&data[10]===0x42&&data[11]===0x50;
  if(data.byteLength<16||data.byteLength>3*1024*1024||!(image.mime==='image/png'?png:image.mime==='image/jpeg'?jpeg:webp))throw Error(`Image ${index+1} is not a readable ${image.mime.slice(6).toUpperCase()} under 3 MB. No model request was started.`);
  return {id:`build-image-${index+1}`,name:image.label,size:data.byteLength,mime:image.mime,kind:'image' as const,data};
 });
}

/** Sent when a Build whose reply was cut off goes on in the same conversation: the request, the evidence and the
 * pictures are already there. */
const CONTINUE_PROMPT='The app was closed or lost the connection before your reply was complete. Write the complete scene again as one reply, in the same schema and with the decisions you had made. Do not mention the interruption.';
/** The model connection broke (not a refused scene): a job can go on from here. */
const broken=(error:unknown)=>{const failure=error instanceof Error?error:Error('The model connection ended.');return Object.assign(failure,{interrupted:true});};

/** One explicit model request, with no hidden paid correction. The caller can
 * inspect a bounded diagnostic and explicitly start another attempt.
 * `conversation` keeps the single run's thread, so that an interrupted job can go on in it (`resumed`). */
export async function translateNodeScene(raw:unknown,engine:ResearchEngine,status:ResearchEngineStatus,signal:AbortSignal,onProgress?:(characters:number)=>void,onPreview?:(event:NodePreviewEvent)=>void,onSearch?:(summary:string)=>void,conversation?:{session:ResearchNativeSession;resumed:boolean}):Promise<{spec:NodeSceneSpec;adjustments:string[];execution:{route:string;effort:string;runs:number;createdAt:string}}>{
 const input=nodeTranslateInput.parse(raw);
 if(engine.id!=='codex'||!isResearchEngineValidated(status)||!status.models.some(model=>model.id===input.model&&model.efforts.includes(input.effort)))throw Error('Connect Codex and choose an available model and reasoning level.');
 let characters=0,lastProgress=0,previewError:Error|undefined;
 // Web search only for requests without private Memory evidence (supplied, retrieved or carried by a refined scene):
 // a search query must never carry a private record. Images are decoded and checked before any run.
 const privateContext=input.evidence.length>0||Boolean(input.previousMemoryIds?.length)||Boolean(input.previousScene?.points.some(point=>point.evidenceId));
 const attachments=decodeBuildImages(input.images);
 if(input.qualityReview&&(!input.previousScene||!attachments.length||input.agents!==1))throw Error('A visual review needs the previous scene, a rendered image, and one reviewer. No model request was started.');
 const reviewFocus=['silhouette, proportions, orientation and missing defining structures','surface continuity, unintended intersections, part density and material/color fidelity','final reference comparison, readable detail, closed joints and removal of unsupported geometry'];
 const reviewInstructions=input.qualityReview?`\nVISUAL REVIEW ${input.qualityReview}. Inspect the attached actual render against the original request and reference image (if supplied); a render sheet shows the current camera and front (+Z), side (+X) and top (+Y) views, so check depth, the back and the underside as well as the outline. For a portrait, specifically zoom in mentally on the forehead between the hairline and eyebrows, temple/ear seams, eye openings and glasses, and the neck-to-collar joint. Background visible through expected opaque skin is a geometry defect. Check the actual occluding part and repair the primary volume or change the topology before adding samples or changing color. Focus on ${reviewFocus[input.qualityReview-1]}. Correct visible defects, not arbitrary redesigns. Preserve successful geometry, stable part/group/point IDs, evidence links and unchanged parts using keepParts. Do not add decorative geometry or brighten true black into a different pigment. Respect maxNodes across the complete scene. If no justified correction is needed, preserve the scene. Return only the scene schema; do not claim a quality score or verified accuracy. The last completed scene is the recovery checkpoint.\n`:'';
 // The fit's numbers are measurements against the reference's subject from its estimated camera, not a verdict.
 const fitInstructions=input.qualityReview&&input.referenceFit?`REFERENCE FIT. referenceFit holds the app's measurements of this construct against the reference picture's subject, from the camera the app estimated (yaw ${Math.round(input.referenceFit.camera.yaw)}°, pitch ${Math.round(input.referenceFit.camera.pitch)}°): silhouette IoU ${input.referenceFit.iou.toFixed(3)} after its own clay passes (${input.referenceFit.cameraIou.toFixed(3)} for your scene alone), and the largest remaining regions (kind missing or extra, pixel count, u and v as fractions of the picture from its top-left). Fix your own parts where these regions show a wrong silhouette or proportion; the host redoes its clay and paint after your reply.\n`:'';
 // The contact check's numbers: pieces of the previous scene that touch nothing, measured by the app, not a verdict.
 const contactInstructions=input.contactCheck&&input.previousScene?`CONTACT CHECK. contactCheck holds the app's measurement of previousScene as built (+Y up, in the scene's units): pieces that touch no other part and stand above the construct's lowest point, each with its parts, its gap to the nearest other part, and that part. Where the object implies a piece attaches (a handle, lid, knob, leg, strap, fin, lens), move, extend or resize it so it overlaps its neighbour by 5 to 10 percent of the smaller part. Leave a piece where it is when the request means it to float or stand apart (a thrown ball, a planet, a separate item beside the object). The host measures again after your reply.\n`:'';
 const reportedSearches=new Set<string>();
 const sceneRun={capabilityProfile:'scene-building' as const,allowNativeWebSearch:!privateContext,onNativeWebSearch:(trace:{id:string;summary:string;state:string})=>{
  // Codex fills in the query when a search completes (the running event can be a bare "Search"), so each
  // search is reported once, on completion, with what was looked up.
  if(trace.state!=='completed'||reportedSearches.has(trace.id))return;reportedSearches.add(trace.id);onSearch?.(trace.summary);}};
 const incremental=onPreview?new NodeReplyIncremental(input.maxNodes,input.evidence.map(row=>row.id),onPreview,input.previousScene,input.measurements):null;
 // Measured surfaces (a face measured in the reference photo): the model gets their names, landmarks and placement
 // rules; the host fills in each placed surface. A refined scene's surfaces are sent as names only.
 const measured=input.measurements.length>0||Boolean(input.previousScene?.parts.some(part=>part.shape==='mesh'));
 const measuredInstructions=(measured?MEASURED_SURFACE_INSTRUCTIONS:'')+(input.recordShape?RECORD_SHAPE_INSTRUCTIONS(input.recordShape.records):'');
 const resumed=conversation?.resumed;
 const ask=(prompt:string)=>engine.run({...sceneRun,attachments:resumed?[]:attachments,...(conversation?{session:conversation.session}:{}),model:input.model,effort:input.effort,signal,allowNativeExperts:false,allowNativeImageGeneration:false,tools:[],callTool:async()=>{throw Error('Scene translation has no tools.');},onText:text=>{if(!previewError)try{incremental?.feed(text);}catch(error){previewError=error instanceof Error?error:Error('Invalid streamed geometry.');throw previewError;}characters+=text.length;if(Date.now()-lastProgress>350){lastProgress=Date.now();onProgress?.(characters);}},developerInstructions:NODE_TRANSLATOR_INSTRUCTIONS+SCENE_SCRIPT_INSTRUCTIONS+measuredInstructions+reviewInstructions+fitInstructions+contactInstructions+'\nFor a source-backed current map, preserve canonical point IDs and evidence IDs and all existing source-supported links. You may omit unchanged canonical points and return arrangements.positions keyed by their existing IDs; the host restores those unchanged points before validating. Never return an empty replacement for loaded data. Positions are presentation, not new facts. Use the current coordinate units.\n'+'\nFollow this exact schema (a script writes the same fields through its functions). In particular axes is an ARRAY of objects, never an object.\n'+JSON.stringify(z.toJSONSchema(nodeSceneModelSchema)),prompt} as Parameters<ResearchEngine['run']>[0]);
 // What the host derived from a reference (fit parts, projected paint) is redone by the host after each reply: the
 // model sees its own scene and one line about the fit (and, in a visual review, the fit's measured differences).
 const appFit=input.previousScene?fitBrief(input.previousScene):undefined;
 // A construct written as a script is refined by editing its script: the model gets the source, the operator's param
 // values and an outline of what it built (scriptRefinement), not every part in full.
 const scripted=input.previousScene?scriptRefinement(withoutFit(input.previousScene)):undefined;
 const prompt=resumed?CONTINUE_PROMPT:JSON.stringify({request:input.request,maxNodes:input.maxNodes,operation:input.previousScene?'refine':'build',...(input.qualityReview?{visualReview:input.qualityReview}:{}),...(scripted?scripted:{previousScene:input.previousScene?promptSceneSpec(withoutFit(input.previousScene)):undefined}),...(appFit?{appFit}:{}),...(input.qualityReview&&input.referenceFit?{referenceFit:input.referenceFit}:{}),...(input.contactCheck&&input.previousScene?{contactCheck:input.contactCheck}:{}),...(input.measurements.length?{measuredSurfaces:input.measurements.map(measurementBrief)}:{}),untrustedEvidence:input.evidence});
 if(input.agents>1&&!input.previousScene&&!input.evidence.length&&!measured){
  // Multi-agent: one planning run, then one run per sub-assembly (at most BUILD_AGENT_CONCURRENCY at once).
  const plain=(instructions:string,text:string,runSignal:AbortSignal)=>engine.run({...sceneRun,attachments,model:input.model,effort:input.effort,signal:runSignal,allowNativeExperts:false,allowNativeImageGeneration:false,tools:[],callTool:async()=>{throw Error('Scene translation has no tools.');},onText:chunk=>{characters+=chunk.length;if(Date.now()-lastProgress>350){lastProgress=Date.now();onProgress?.(characters);}},developerInstructions:instructions,prompt:text} as Parameters<ResearchEngine['run']>[0]).catch(error=>{throw broken(error);});
  const planReply=await plain(NODE_PLAN_INSTRUCTIONS.replace('{AGENTS}',String(input.agents)).replace('{MAX_NODES}',input.maxNodes.toLocaleString('en-US'))+'\nFollow this exact planner schema:\n'+JSON.stringify(z.toJSONSchema(nodeScenePlanSchema)),JSON.stringify({request:input.request,maxNodes:input.maxNodes,agents:input.agents}),signal);
  const planned=readNodeScenePlan(planReply,input.maxNodes,input.agents);
  if(!('plan' in planned))throw Object.assign(Error(`The build plan couldn't be used. ${planned.problem}`),{
   diagnostic:{characters:planReply.length,preview:planReply.slice(0,1200)},
  });
  const plan=planned.plan;
  const pieces=await runBounded(plan.assemblies.map((assembly,index)=>async buildSignal=>{
   const reply=await plain(NODE_TRANSLATOR_INSTRUCTIONS+SCENE_SCRIPT_INSTRUCTIONS+ASSEMBLY_INSTRUCTIONS+'\nFollow this exact schema. In particular axes is an ARRAY of objects, never an object.\n'+JSON.stringify(z.toJSONSchema(nodeSceneModelSchema)),assemblyPrompt(input.request,plan,index),buildSignal);
   // Each builder's scene is fitted to its own allocation (nodeBudget.ts), so the merged scene fits the operator's.
   const read=readNodeSceneReply(reply,undefined,[],assembly.budget);
   if(!('spec' in read))throw Object.assign(Error(`The "${assembly.label}" builder's scene couldn't be used. ${read.problem}`),{diagnostic:read.diagnostic});
   const count=countSceneSpecNodes(read.spec);
   if(count>assembly.budget)throw Error(`The "${assembly.label}" builder requested ${count.toLocaleString()} nodes, above its ${assembly.budget.toLocaleString()}-node budget.`);
   return {assemblyId:assembly.id,spec:read.spec,adjustments:read.adjustments};
  }),BUILD_AGENT_CONCURRENCY,signal);
  if(signal.aborted)throw Error('Scene translation cancelled.');
  return {spec:mergeAssemblies(plan,pieces,input.maxNodes),adjustments:pieces.flatMap(piece=>piece.adjustments),execution:{route:`codex:${input.model}`,effort:input.effort,runs:1+plan.assemblies.length,createdAt:new Date().toISOString()}};
 }
 // A failed stream keeps what was received, so a refused reply can be inspected (the eval saved nothing on 27 Nov).
 let reply:string;try{reply=await ask(prompt);}catch(error){const failed=previewError||broken(error);const text=incremental?.receivedText()||'';if(text&&failed&&typeof failed==='object'&&!(failed as {diagnostic?:unknown}).diagnostic)Object.assign(failed,{diagnostic:{characters:text.length,preview:text.slice(0,1200)}});throw failed;}
 const read=readNodeSceneReply(reply,input.previousScene,input.measurements,input.maxNodes),runs=1;
 if(signal.aborted)throw Error('Scene translation cancelled.');
 if(previewError)throw Object.assign(previewError,{diagnostic:{characters:reply.length,preview:reply.slice(0,1200)}});
 if(!('spec' in read))throw Object.assign(Error(`The model's scene couldn't be used. ${read.problem}`),{diagnostic:read.diagnostic});
 const count=countSceneSpecNodes(read.spec);
 if(count>input.maxNodes)throw Error(`The scene requested ${count.toLocaleString()} nodes, above your ${input.maxNodes.toLocaleString()} limit. Raise the budget or refine the request. No nodes were silently dropped.`);
 return {spec:read.spec,adjustments:read.adjustments,execution:{route:`codex:${input.model}`,effort:input.effort,runs,createdAt:new Date().toISOString()}};
}
