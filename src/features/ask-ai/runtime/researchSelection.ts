import type {ResearchEngineStatus,ResearchModel} from '../../../shared/externalResearch';
export type ResearchSelection={version:1;engine:'codex'|'opencode';model:string;effort:string};
/** The saved or handed-over choice, or null when it is not exactly that. Written out by hand: this check stands in every
 * question field, and the validation library is larger than the panel around it. */
export function researchSelection(value:unknown):ResearchSelection|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const {version,engine,model,effort,...others}=value as Record<string,unknown>;
 return version===1&&(engine==='codex'||engine==='opencode')&&typeof model==='string'&&model.length<=200&&typeof effort==='string'&&effort.length<=30&&!Object.keys(others).length?{version,engine,model,effort}:null;
}
/** Owner defaults (4 Dec 2026): a surface with no saved choice starts on the NEWEST catalog model of a family at
 * an effort. Families resolve against the live catalog, so a new release (for example gpt-6.3-terra) takes over
 * without a code change. */
export type ModelFamily='sol'|'terra'|'luna'|'astra';
export interface SurfaceModelDefault{family:ModelFamily;effort:string}
export const SURFACE_MODEL_DEFAULTS:Readonly<Record<string,SurfaceModelDefault>>={
 'Intel Search':{family:'terra',effort:'medium'},
 'World Map':{family:'terra',effort:'medium'},
 'Stock Desk Research:stock':{family:'terra',effort:'medium'},
 'Neural Map':{family:'sol',effort:'medium'},
 'Report Studio':{family:'sol',effort:'medium'},
};
/** A surface that is not listed starts on the everyday model too (26 Dec 2026): the catalog's first model is now its largest one,
 * and a question about the news is not worth that. A saved choice always comes first. */
export const surfaceModelDefault=(workspace:string):SurfaceModelDefault=>SURFACE_MODEL_DEFAULTS[workspace]||{family:'terra',effort:'medium'};
/** Bump when the owner changes SURFACE_MODEL_DEFAULTS: older saved choices on those surfaces stop applying once. */
const SURFACE_DEFAULTS_REVISION='2026-12-04';
export const researchSelectionKey=(workspace:string)=>'gods-eye:research-selection:v1:'+workspace+(SURFACE_MODEL_DEFAULTS[workspace]?'@defaults-'+SURFACE_DEFAULTS_REVISION:'');
const familyVersion=(text:string,family:ModelFamily)=>{const match=new RegExp('^(?:gpt-)?(\\d+(?:\\.\\d+)*)[- ]'+family+'$','i').exec(text.trim());return match?match[1].split('.').map(Number):null;};
const newerVersion=(a:number[],b:number[])=>{for(let i=0;i<Math.max(a.length,b.length);i++){const d=(a[i]||0)-(b[i]||0);if(d)return d>0;}return false;};
/** The newest model of a family by its version number (id first, then display name); null when the catalog has none. */
export function newestFamilyModel(models:readonly ResearchModel[],family:ModelFamily):ResearchModel|null{
 let best:ResearchModel|null=null,bestVersion:number[]=[];
 for(const model of models){const version=familyVersion(model.id,family)||familyVersion(model.name,family);if(version&&(!best||newerVersion(version,bestVersion))){best=model;bestVersion=version;}}
 return best;
}
export function readResearchSelection(storage:Pick<Storage,'getItem'>,workspace:string):ResearchSelection|null{try{const raw=storage.getItem(researchSelectionKey(workspace));if(!raw||raw.length>1000)return null;return researchSelection(JSON.parse(raw));}catch{return null;}}
export function saveResearchSelection(storage:Pick<Storage,'setItem'|'getItem'>,workspace:string,selection:ResearchSelection){const checked=researchSelection(selection);if(!checked)throw Error('This model choice cannot be saved.');const value=JSON.stringify(checked);storage.setItem(researchSelectionKey(workspace),value);if(storage.getItem(researchSelectionKey(workspace))!==value)throw Error('Research selection save could not be confirmed.');}
/** The same choice can be shown in two open places (the Ask panel and a feature's own question field): each announces a
 * saved choice, and both read it again. */
const SELECTION_EVENT='gods-eye:research-selection';
export const announceResearchSelection=(workspace:string)=>window.dispatchEvent(new CustomEvent(SELECTION_EVENT,{detail:workspace}));
export function onResearchSelection(workspace:string,listener:()=>void){const heard=(event:Event)=>{if((event as CustomEvent).detail===workspace)listener();};window.addEventListener(SELECTION_EVENT,heard);return()=>window.removeEventListener(SELECTION_EVENT,heard);}
/** Choosing the model already in use keeps the effort on screen; another model starts on its own default. */
export const effortAfterModelPick=(picked:string,shown:{model?:string;effort?:string},stored:string)=>picked===shown.model?stored||shown.effort||'':'';
/** An explicit unavailable model/effort remains unavailable; discovery never substitutes it. */
export function resolveResearchSelection(engine:ResearchEngineStatus|null|undefined,modelId:string,effortId:string,surfaceDefault?:SurfaceModelDefault):{model:ResearchModel|null;effort:string|undefined;unavailable:boolean}{
 const models=engine?.models||[],preferred=!modelId&&surfaceDefault?newestFamilyModel(models,surfaceDefault.family):null;
 const model=(modelId?models.find(item=>item.id===modelId):preferred||models[0])||null;
 const unavailable=!!modelId&&!model||!!effortId&&(!model||!model.efforts.includes(effortId));
 const surfaceEffort=!effortId&&preferred&&model===preferred&&model.efforts.includes(surfaceDefault!.effort)?surfaceDefault!.effort:undefined;
 const effort=effortId?(model?.efforts.includes(effortId)?effortId:undefined):surfaceEffort||(model?.defaultEffort&&model.efforts.includes(model.defaultEffort)?model.defaultEffort:model?.efforts[0]);
 return {model,effort,unavailable};
}
/** The reasoning level every model control shows, in its closed button and on its slider: the chosen one, or what the model
 * starts with. `at` is its stop on the slider, or -1 for a chosen level this model does not offer: the slider then stands
 * at no level instead of naming one that was not chosen. */
export function shownEffort(model:Pick<ResearchModel,'efforts'|'defaultEffort'>|null|undefined,chosen?:string):{level:string;at:number}{
 const levels=model?.efforts||[],level=chosen||(model?.defaultEffort&&levels.includes(model.defaultEffort)?model.defaultEffort:levels[0])||'';
 return {level,at:levels.indexOf(level)};
}
