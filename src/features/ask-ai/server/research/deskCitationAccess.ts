import {createHash,randomUUID} from 'node:crypto';
import type {ResearchCitation,ResearchEvent} from '../../../../shared/externalResearch';
import type {NeuralResearchScope} from '../../../../shared/neuralResearch';
import {recordTextRevision} from '../../../../platform/memory/server/recordTextRevision';
import type {MemoryModelAudience} from '../../../../platform/memory/server/worldMemoryReadPolicySql';
import type {NeuralResearchSources} from './neuralSources';
import type {ResearchMemoryRetention} from './researchMemory';

type RecordView=Parameters<typeof recordTextRevision>[0]&{revision:number};
type Pane='memory'|'neural';
type Entry={audience:MemoryModelAudience;id:string;revision:number;text:string;scope:string;
  citationId:string;receipt:string;session:string;expiresAt:number;limit:number};
const hash=(fields:unknown)=>createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const scopeOf=(s:NeuralResearchScope)=>hash([s.objectIds??null,s.sourceIds??null,s.provenance??null]);
const lifetimeMs=5*60_000;
const paneFor=(app:MemoryModelAudience):Pane=>app==='neural-map'?'neural':'memory';

/** Only the exact Desk citation sent by publishMemory can get a sidecar.
 * Nothing in the chat, model inputs, evidence store or diagnostic traces is a bearer credential. */
export class DeskCitationAccess {
  private readonly held=new Map<string,Entry>();
  private published=new WeakMap<ResearchCitation,string>();
  private closed=false;
  constructor(private readonly now=Date.now){}
  clear(){this.closed=true;this.held.clear();this.published=new WeakMap();}
  publish(citation:ResearchCitation,record:RecordView,receipt:string,audience:MemoryModelAudience,
          scope:string,session:string,preview:boolean){
    if(this.closed||!receipt||citation.provider!=='memory'||citation.remoteId!==record.id||
        !['global-feed','stock-desk','neural-map'].includes(audience))return;
    const now=this.now();
    for(const [key,item] of this.held){
      if(item.expiresAt>now&&this.held.size<256)break;
      this.held.delete(key);
    }
    const key=randomUUID();
    this.held.set(key,{audience,id:record.id,citationId:citation.id,revision:record.revision,
      text:recordTextRevision(record),receipt,scope,session:hash(session),expiresAt:now+lifetimeMs,limit:preview?320:2500});
    this.published.set(citation,key);
  }
  // Hash the effective scope only once for a run. Cluster labels never grant access.
  scope(scope:NeuralResearchScope){return scopeOf(scope);}
  frame(event:ResearchEvent){
    if(event.type!=='citation')return event;
    const key=this.published.get(event.citation);
    if(!key)return event;
    this.published.delete(event.citation);
    const item=this.held.get(key);
    return item&&item.expiresAt>this.now()?{...event,deskAccess:{key,expiresAt:item.expiresAt}}:event;
  }
  read(input:{id:string;scope:NeuralResearchScope;deskAccess:{key:string;citationId:string}},
       pane:Pane|undefined,session:string,sources:NeuralResearchSources,retention:ResearchMemoryRetention){
    const {key,citationId}=input.deskAccess;
    const entry=this.held.get(key);
    if(!entry||entry.expiresAt<=this.now()||pane!==paneFor(entry.audience)||entry.citationId!==citationId||
       entry.session!==hash(session)||entry.id!==input.id||entry.scope!==scopeOf(input.scope))return null;
    // One ID, current source scope, no search expansion or linked records.
    try {
      const current=sources.forAudience(entry.audience).candidates([entry.id],input.scope);
      const record=current?.objects[0];
      if(!current||!record||record.id!==entry.id||record.revision!==entry.revision||
         recordTextRevision(record)!==entry.text||retention.currentDeskReceipt(entry.id,entry.revision)!==entry.receipt||
         entry.expiresAt<=this.now()){this.held.delete(key);return null;}
      const description=record.description||'',end=Math.min(description.length,entry.limit);
      return {object:{id:record.id,displayLabel:record.displayLabel,description:description.slice(0,entry.limit),
          reviewStatus:record.reviewStatus,epistemicClass:record.epistemicClass,sourceUrl:undefined},
        peers:[],graphRevision:current.graphRevision,truncated:description.length>entry.limit,
        deskExcerpt:true as const,expiresAt:entry.expiresAt,textPage:{offset:0,end,total:end,nextOffset:null,revision:entry.text}};
    }catch{
      this.held.delete(key);
      return null;
    }
  }
}
