import {NodePreviewValidator,type NodePreviewEvent} from '../../../shared/nodeBuildPreview';
import type {NodeSceneSpec} from '../../../shared/nodeSceneSpec';
import {offsetPart} from './nodeSceneReply';
import {repairSceneSdfParts} from '../../../shared/sdfTree';
import {placeMeasuredPeople,resolveMeasuredParts,type BuildMeasurement} from '../../../shared/measuredSurface';
import {replyFormat,SceneScriptStream} from '../../../shared/sceneScript/runSceneScript';
/** Single-pass bounded scanner. Only complete top-level metadata and complete
 * array objects are parsed. The complete reply still requires the final validator. */
export class NodeSceneIncremental{
 private text='';private at=0;private mode:'root'|'key'|'colon'|'value'|'after'|'done'='root';
 private quoted=false;private escaped=false;private depth=0;private start=0;private itemStart=-1;private key='';
 private fields:Record<string,unknown>={};private keys=new Set<string>();private queued:NodePreviewEvent[]=[];private sent=false;
 private validator:NodePreviewValidator;
 /** base: the scene being refined. Its groups count as declared, and parts the reply keeps (keepParts) are
  * previewed from it as soon as the list arrives. */
 constructor(private limit:number,private evidenceIds:string[],private emit:(event:NodePreviewEvent)=>void,private base?:NodeSceneSpec,private measurements:readonly BuildMeasurement[]=[]){this.validator=new NodePreviewValidator(limit);}
 /** Header fields that may follow the required six; the header waits for them until the first item or later key. */
 private static OPTIONAL_HEADER=['units','assemblies'];
 private deliver(event:NodePreviewEvent){const checked=this.validator.accept(event);if(checked)this.emit(checked);}
 private header(ready=false){
  if(this.sent||!['version','title','summary','space','basis','groups'].every(key=>Object.hasOwn(this.fields,key)))return;
  // Assemblies usually follow groups: wait for them (or the first part or later field) so parts placed in an
  // assembly preview where they belong.
  if(!ready&&!Object.hasOwn(this.fields,'assemblies'))return;
  const declared=Array.isArray(this.fields.groups)?this.fields.groups as Array<{id?:string}>:[];
  let groups=this.base?[...declared,...this.base.groups.filter(group=>!declared.some(item=>item&&item.id===group.id))].slice(0,16):declared;
  const assemblies=[...(Array.isArray(this.fields.assemblies)?this.fields.assemblies:[]),...(this.base?.assemblies||[]).filter(item=>!(Array.isArray(this.fields.assemblies)?this.fields.assemblies as Array<{id?:string}>:[]).some(own=>own&&own.id===item.id))];
  // Measured people: the host's assemblies, skin groups and heads come first.
  const placed=this.measurements.length?placeMeasuredPeople({groups,assemblies,parts:[]},this.measurements,this.limit):null;
  if(placed){groups=placed.groups as typeof groups;}
  const header={...this.fields,groups,...((placed?placed.assemblies:assemblies).length?{assemblies:placed?placed.assemblies:assemblies}:{})};
  this.deliver({type:'preview-start',header:header as any,evidenceIds:this.evidenceIds});this.sent=true;
  for(const part of (placed?.parts as unknown[])||[]){this.partIds.add(String((part as {id:string}).id));this.deliver({type:'preview-part',part} as NodePreviewEvent);}
  for(const item of this.queued)this.deliver(item);this.queued=[];
 }
 private kept(value:unknown){
  if(!this.base||!Array.isArray(value))return;const previous=new Map(this.base.parts.map(part=>[part.id,part]));
  for(const entry of value){const id=typeof entry==='string'?entry:(entry as {id?:string})?.id,offset=(entry as {offset?:number[]})?.offset,part=id?previous.get(id):undefined;
   if(part){this.key='parts';this.item(Array.isArray(offset)&&offset.length===3?offsetPart(part,offset):part);}}
  this.key='keepParts';
 }
 private partIds=new Set<string>();
 private fieldsComplete(){return ['version','title','summary','space','basis','groups'].every(key=>Object.hasOwn(this.fields,key));}
 private item(value:unknown){
  // A part both kept and rewritten previews once; the final scene takes the rewrite.
  if(this.key==='parts'&&value&&typeof value==='object'){const id=String((value as {id?:unknown}).id);if(this.partIds.has(id))return;this.partIds.add(id);}
  // The host places measured heads itself: a mesh part the model wrote for an offered measurement is dropped.
  if(this.key==='parts'&&value&&typeof value==='object'&&(value as {shape?:unknown}).shape==='mesh'&&this.measurements.some(item=>item.id===(value as {measured?:unknown}).measured))return;
  if(!this.sent&&this.fieldsComplete())this.header(true);
  // A placed measured surface previews with its real surface; one that names an unknown measurement is refused.
  if(this.key==='parts'&&value&&typeof value==='object'&&(value as {shape?:unknown}).shape==='mesh'){const resolved=resolveMeasuredParts([value],this.measurements,this.base);if('problem' in resolved)throw Error(resolved.problem);value=(resolved.parts as unknown[])[0];}
  // The final reader corrects the same out-of-range shape values, so the preview must not stop the run on them.
  if(this.key==='parts'&&value&&typeof value==='object'&&(value as {shape?:unknown}).shape==='sdf')value=(repairSceneSdfParts([value]).parts as unknown[])[0];
  const event={type:this.key==='parts'?'preview-part':'preview-point',[this.key==='parts'?'part':'point']:value} as NodePreviewEvent;if(this.sent)this.deliver(event);else{if(this.queued.length>=2400)throw Error('Build preview item limit exceeded.');this.queued.push(event);}}
 /** The reply text received so far, for a diagnostic when the stream fails. */
 receivedText(){return this.text;}
 feed(chunk:string){
  if(this.text.length+chunk.length>1500000)throw Error('Build response exceeds the scene text budget.');this.text+=chunk;
  for(;this.at<this.text.length;this.at++){
   const c=this.text[this.at];
   if(this.mode==='done')continue;
   if(this.mode==='root'){if(c==='{')this.mode='key';continue;}
   if(this.mode==='key'){if(/\s/.test(c))continue;if(c==='}'){this.mode='done';continue;}if(c!=='"')throw Error('Expected a scene field name.');this.start=this.at;this.quoted=true;this.escaped=false;this.mode='colon';continue;}
   if(this.mode==='colon'){
    if(this.quoted){if(this.escaped)this.escaped=false;else if(c==='\\')this.escaped=true;else if(c==='"'){this.quoted=false;this.key=JSON.parse(this.text.slice(this.start,this.at+1));if(this.keys.has(this.key))throw Error('Duplicate scene field.');this.keys.add(this.key);
     // A field after the header's own (parts, points, keepParts...): the header cannot change any more.
     if(!this.sent&&!['version','title','summary','space','basis','groups',...NodeSceneIncremental.OPTIONAL_HEADER].includes(this.key)&&this.fieldsComplete())this.header(true);}continue;}
    if(/\s/.test(c))continue;if(c!==':')throw Error('Expected a scene field value.');this.start=this.at+1;this.depth=0;this.itemStart=-1;this.mode='value';continue;
   }
   if(this.mode==='after'){if(/\s/.test(c))continue;if(c===',')this.mode='key';else if(c==='}')this.mode='done';else throw Error('Expected next scene field.');continue;}
   if(this.quoted){if(this.escaped)this.escaped=false;else if(c==='\\')this.escaped=true;else if(c==='"')this.quoted=false;continue;}
   if(c==='"'){this.quoted=true;continue;}
   if(c==='['||c==='{'){
    if((this.key==='parts'||this.key==='points')&&this.depth===1&&c==='{')this.itemStart=this.at;
    this.depth++;continue;
   }
   if(this.depth>0&&(c===']'||c==='}')){
    this.depth--;
    if(this.itemStart>=0&&this.depth===1&&c==='}'){this.item(JSON.parse(this.text.slice(this.itemStart,this.at+1)));this.itemStart=-1;}
    if(this.depth>0)continue;
    if(['version','title','summary','space','basis','groups',...NodeSceneIncremental.OPTIONAL_HEADER].includes(this.key)){this.fields[this.key]=JSON.parse(this.text.slice(this.start,this.at+1));this.header();}
    else if(this.key==='keepParts')this.kept(JSON.parse(this.text.slice(this.start,this.at+1)));
    this.mode='after';continue;
   }else if(this.depth>0)continue;
   if(c===','||c==='}'||c===']'){
    const end=c===','||c==='}'?this.at:this.at+1;
    if(['version','title','summary','space','basis','groups',...NodeSceneIncremental.OPTIONAL_HEADER].includes(this.key)){this.fields[this.key]=JSON.parse(this.text.slice(this.start,end));this.header();}
    this.mode=c===','?'key':c==='}'?'done':'after';
   }
  }
 }
}

/** The streamed preview of a reply in either form: a JSON scene (NodeSceneIncremental) or a scene script
 * (SceneScriptStream), decided by how the reply starts. A script's preview problems end its preview only; the
 * complete reply is read and checked again from the start (nodeSceneReply.ts). */
export class NodeReplyIncremental{
 private text='';private format:'json'|'script'|undefined;private json?:NodeSceneIncremental;private script?:SceneScriptStream;private validator:NodePreviewValidator;
 /** Why a script's live preview stopped early (the build itself continues). */
 previewStopped:string|undefined;
 constructor(private limit:number,private evidenceIds:string[],private emit:(event:NodePreviewEvent)=>void,private base?:NodeSceneSpec,private measurements:readonly BuildMeasurement[]=[]){this.validator=new NodePreviewValidator(limit);}
 receivedText(){return this.text;}
 feed(chunk:string){
  if(this.text.length+chunk.length>1500000)throw Error('Build response exceeds the scene text budget.');
  this.text+=chunk;
  this.format??=replyFormat(this.text);
  if(this.format==='json'){if(!this.json){this.json=new NodeSceneIncremental(this.limit,this.evidenceIds,this.emit,this.base,this.measurements);this.json.feed(this.text);}else this.json.feed(chunk);return;}
  if(this.format!=='script')return;
  const placed=this.measurements.length?placeMeasuredPeople({groups:[],assemblies:[],parts:[]},this.measurements,this.limit):null;
  this.script??=new SceneScriptStream(this.limit,item=>{
   const event=(item.type==='header'?{type:'preview-start',header:item.header,evidenceIds:this.evidenceIds}:item.type==='part'?{type:'preview-part',part:item.part}:{type:'preview-point',point:item.point}) as NodePreviewEvent;
   const checked=this.validator.accept(event);if(checked)this.emit(checked);
   if(item.type==='header')for(const part of (placed?.parts as unknown[])||[]){const head=this.validator.accept({type:'preview-part',part} as NodePreviewEvent);if(head)this.emit(head);}
  },placed?{groups:placed.groups as never,assemblies:placed.assemblies as never}:undefined);
  const start=this.text.trimStart(),body=start.startsWith('```')?start.slice(start.indexOf('\n')+1):start;
  if(start.startsWith('```')&&!start.includes('\n'))return;
  this.script.update(body);
  this.previewStopped=this.script.stopped;
 }
}
