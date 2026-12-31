import {completePrefix,parseScript,SceneScriptError,type Node} from './parse';
import {DEFAULT_LIMITS,Evaluator,type Limits} from './evaluate';
import {partArea,SCRIPT_DEFAULT_NODES,SceneBuilder,type Json,type ParamValues,type SceneParam} from './sceneApi';

/** Runs scene scripts: the whole reply (the scene that is kept) and the streamed preview (statements as they arrive).
 * The output is scene data for the same reader and validators as a JSON reply. */

export const SCENE_SCRIPT_LANGUAGE='scene-script';
export type SceneProgram={language:typeof SCENE_SCRIPT_LANGUAGE;version:1;source:string;params:SceneParam[];budget?:number};
export type SceneScriptRun={value:Record<string,unknown>;program:SceneProgram;notes:string[]};

/** The script inside a reply, or null when the reply is a JSON scene. A script may sit in one ``` fence (js,
 * javascript or scene); JSON (a reply starting with {, or a json fence) is not a script. */
export function sceneScriptOf(reply:string):string|null{
 const text=reply.trim();if(!text)return null;
 const fence=/^```([A-Za-z-]*)[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(text);
 if(fence){const language=fence[1].toLowerCase();if(language==='json'||fence[2].trim().startsWith('{'))return null;return fence[2];}
 if(text.startsWith('{'))return null;
 return text;
}
/** Whether the start of a streamed reply decides the format yet ('json', 'script' or undefined while unclear). */
export function replyFormat(start:string):'json'|'script'|undefined{
 const text=start.trimStart();if(!text)return undefined;
 if(text[0]==='{')return 'json';
 if(text.startsWith('```')){const line=/^```([A-Za-z-]*)[^\n]*\n/.exec(text);if(!line)return text.length<40?undefined:'script';if(line[1].toLowerCase()==='json')return 'json';const body=text.slice(line[0].length).trimStart();if(!body)return undefined;return body[0]==='{'?'json':'script';}
 return 'script';
}

/** Runs a complete scene script. `params` override the values of its param() calls (the operator's adjustments). */
/** Host-supplied declarations a script may use without declaring them (SceneBuilder). */
export type ScriptProvided={groups?:ReadonlyArray<Record<string,Json>>;assemblies?:ReadonlyArray<Record<string,Json>>};
export function runSceneScript(source:string,{maxNodes,params={},limits=DEFAULT_LIMITS,provided}:{maxNodes:number;params?:ParamValues;limits?:Limits;provided?:ScriptProvided}):SceneScriptRun|{problem:string;line?:number}{
 try{
  const program=parseScript(source);
  const builder=new SceneBuilder(maxNodes,params,provided);
  const run=new Evaluator(source,builder.globals(),limits);
  run.runProgram(program);
  if(!builder.groups.length)return {problem:'The script declared no group; call group("id", {color, material}) before writing parts.'};
  if(!builder.parts.length&&!builder.points.length&&!builder.strokes.length&&!builder.keepParts.length)return {problem:'The script wrote no parts, points or strokes.'};
  return {value:builder.value(),program:{language:SCENE_SCRIPT_LANGUAGE,version:1,source,params:builder.params,budget:Math.round(maxNodes)},notes:builder.notes};
 }catch(error){
  if(error instanceof SceneScriptError)return {problem:error.message,...(error.line?{line:error.line}:{})};
  if(error instanceof RangeError)return {problem:'The script nested too deeply to run.'};
  throw error;
 }
}

type PreviewItem={type:'header';header:Record<string,unknown>}|{type:'part';part:Record<string,unknown>}|{type:'point';point:Record<string,unknown>};
/** The streamed preview of a script reply: each run of complete top-level statements runs as soon as it has
 * arrived, and the parts it writes are sent with provisional counts (by surface area). Preview problems end the
 * preview, never the build: the complete script is run again from the start for the scene that is kept. */
export class SceneScriptStream{
 private text='';private executed=0;private sentParts=0;private sentPoints=0;private headerSent=false;private area=0;
 private builder:SceneBuilder;private run:Evaluator|null=null;
 stopped:string|undefined;
 constructor(private maxNodes:number,private emit:(item:PreviewItem)=>void,provided?:ScriptProvided){this.builder=new SceneBuilder(maxNodes,{},provided);}
 /** text: the script's source received so far (without a fence). */
 update(text:string){
  if(this.stopped)return;
  this.text=text;
  try{
   const end=completePrefix(this.text,this.executed,(start,stop)=>{try{parseScript(this.text,start,stop);return true;}catch{return false;}});
   if(end<=this.executed)return;
   const program:Node=parseScript(this.text,this.executed,end);
   this.run??=new Evaluator(this.text,this.builder.globals(),DEFAULT_LIMITS);
   this.run.source=this.text;
   this.run.runProgram(program);this.executed=end;
   this.flush();
  }catch(error){
   // Parts written before the problem are complete and checked: they are still shown.
   this.stopped=error instanceof Error?error.message:'The preview stopped.';
   try{this.flush();}catch{/* the preview ends here either way */}
  }
 }
 private flush(){
  const builder=this.builder,total=builder.nodeTotal??Math.min(this.maxNodes,SCRIPT_DEFAULT_NODES);
  if(!this.headerSent){
   if(!builder.groups.length||(!builder.parts.length&&!builder.points.length))return;
   const value=builder.value() as Record<string,unknown>;
   this.emit({type:'header',header:{version:1,title:value.title,summary:value.summary,space:value.space,...(value.units?{units:value.units}:{}),basis:value.basis,groups:builder.groups,...(builder.assemblies.length?{assemblies:builder.assemblies}:{})}});
   this.headerSent=true;
  }
  for(;this.sentParts<builder.parts.length;this.sentParts++){
   const part=builder.parts[this.sentParts];
   let count=part.count as number;
   if(builder.autoCount.has(part.id)){const area=partArea(part);this.area+=area;const copies=((part.repeat as {times?:number}|undefined)?.times??1)*(part.mirror?2:1);count=Math.max(40,Math.min(12_000,Math.round(total*.25*area/Math.max(this.area,1e-9)/copies)));}
   this.emit({type:'part',part:{...part,count}});
  }
  for(;this.sentPoints<builder.points.length;this.sentPoints++)this.emit({type:'point',point:builder.points[this.sentPoints]});
 }
}
