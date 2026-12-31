import {rnaScene} from './translators/rnaScene';
import {buildSceneFromSpec,type PartSampleCache} from './buildSceneFromSpec';
import {clothScene} from './translators/simulationScene';
import {meshScene} from './translators/objectScene';
import {seededRandom} from './nodeScene';
import type {BackgroundJob} from './buildInBackground';
import {packNodeScene,unpackNodeScene,type LocalSceneRecipe} from '../../shared/nodeSceneSnapshot';
import {decodeSpecTextures} from './meshTextures';

const samples:PartSampleCache=new Map(),previewRandom=seededRandom(20261101);

/** Heavy scene building happens here so the app stays responsive while it runs. */
self.onmessage=async(event:MessageEvent<{id:number;job:BackgroundJob|{kind:'pack';scene:import('./nodeScene').NodeScene;recipe:LocalSceneRecipe}}>)=>{
 const {id,job}=event.data;
 try{
  // Measured surfaces and projection paint colour their dots from a texture, decoded here first (once per texture).
  const textureOf=job.kind==='spec'&&(job.spec.parts.some(part=>part.shape==='mesh'&&part.mesh?.texture)||job.spec.paint)?await decodeSpecTextures(job.spec):undefined;
  if(job.kind==='pack'){(self as unknown as Worker).postMessage({id,snapshot:packNodeScene(job.scene,job.recipe)});return;}
  const scene=job.kind==='snapshot'?unpackNodeScene(job.snapshot):job.kind==='spec'?buildSceneFromSpec(job.spec,{evidenceIds:new Set(job.evidenceIds||[]),model:job.model,sourceCoordinates:job.sourceCoordinates,sampleCache:job.cacheSamples?samples:undefined,sampleRandom:job.cacheSamples&&job.sourceCoordinates?previewRandom:undefined,textureOf,checkContact:job.checkContact}):job.kind==='cloth'?clothScene():job.kind==='rna'?rnaScene(job.recipe.sequence,job.recipe.name,job.recipe.structure):meshScene(job.mesh,job.name);
  const buffers=new Set<ArrayBuffer>();
  if(scene){if(scene.cloud){buffers.add(scene.cloud.part.buffer as ArrayBuffer);if(scene.cloud.tints)buffers.add(scene.cloud.tints.buffer as ArrayBuffer);}if(scene.links)buffers.add(scene.links.buffer as ArrayBuffer);for(const view of scene.formations)for(const value of [view.positions,view.normals,view.links,view.linkWeights,view.hidden,view.shape])if(value)buffers.add(value.buffer as ArrayBuffer);}
  (self as unknown as Worker).postMessage({id,scene},[...buffers]);
 }catch(reason){(self as unknown as Worker).postMessage({id,error:reason instanceof Error?reason.message:'That scene could not be built.'});}
};
