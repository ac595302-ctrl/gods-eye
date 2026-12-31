import {sportsReviewRowSchema,sportsSectionTitle} from '../../../shared/sportsReview';
import {z} from 'zod';
import type {DeskTraceEvidence,DeskTraceProvenance,DeskTraceProjection,StockTraceResult} from '../../../shared/deskTrace';
import type {DeskTraceLaunch} from '../../../shared/deskTraceLaunch';
import type {SportsGraphDisplay} from '../../../shared/sportsGraphSelection';
import type {WorldMemoryNode,WorldMemoryEdge} from '../../../types/worldMemory';

const text=(limit:number)=>z.string().max(limit);
const rev=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const id=z.string().regex(/^wmobj_[a-f0-9]{24}$/);
const sourceId=z.string().min(1).max(300);
const status=z.enum(['draft','verified']);
const review=z.enum(['unreviewed','verified']);
const timestamp=z.string().max(48).refine(value=>Number.isFinite(Date.parse(value)));
const count=z.number().int().nonnegative().max(2_000);
const detail=z.object({label:text(600),value:text(600),detail:text(600).optional()}).strict();
const evidence=z.discriminatedUnion('state',[
  z.object({state:z.literal('series'),label:text(200),unit:text(24).nullable(),source:text(200),from:rev,to:rev,total:rev,
    points:z.array(z.object({time:rev,value:z.number().finite()}).strict()).min(1).max(64),sampling:text(200)}).strict(),
  z.object({state:z.literal('timeline'),label:text(200),events:z.array(z.object({at:timestamp,label:text(600),detail:text(200).optional()}).strict()).max(4)}).strict(),
  z.object({state:z.literal('metrics'),label:text(200),rows:z.array(detail).max(8)}).strict(),
  z.object({state:z.literal('unsupported'),label:text(200)}).strict(),
  z.object({state:z.literal('unretained'),label:text(200)}).strict(),
]);
const node=z.object({id,nodeKey:text(200),sourceId,label:text(240),kind:z.enum(['evidence','entity']),weight:z.number().finite(),
  metadata:z.object({canonicalObjectId:id,objectType:z.enum(['market_workspace_snapshot','market_instrument']),graphRevision:rev,
    reviewStatus:review,epistemicClass:text(100),graphSeed:z.literal(true),recordType:z.enum(['evidence','entity']),sourceCount:z.literal(1),
    deskTraceRestricted:z.literal(true)}).strict()}).strict();
const edge=z.object({id:text(180),sourceId,sourceNodeKey:text(200),targetNodeKey:text(200),relation:z.literal('mentions'),weight:z.number().finite(),
  metadata:z.object({canonicalRelationId:text(180),relationRevision:rev,direction:z.literal('directed'),status,
    epistemicStatus:z.literal('observed'),validationStatus:z.literal('valid'),basis:z.literal('explicit_snapshot_membership'),
    label:text(120),deskTraceRestricted:z.literal(true)}).strict()}).strict();
const stockProjection=z.object({proofDigest:z.string().regex(/^[a-f0-9]{64}$/),expiresAt:rev,nodes:z.array(node).min(2).max(34),
  edges:z.array(edge).min(1).max(33),provenance:z.object({originLabel:z.literal('Stock Desk'),title:text(240),
    observationTime:timestamp.nullable(),evidence,additionalEvidence:z.array(evidence).max(2).optional(),scope:text(200),
    exportPolicy:z.literal('restricted'),sourceCount:z.number().int().min(1).max(2),recordCount:count,relationshipCount:count}).strict()}).strict();
const sportsRow=sportsReviewRowSchema;
const sportsPanel=z.object({slot:z.string().regex(/^(event|summary|profile|statistics|schedule(?:-\d{4})?)$/),
  sourceId,checkedAt:timestamp,rows:z.array(sportsRow).max(320),omitted:rev,coverage:text(600).optional()}).strict();
const sportsDisplay=z.object({teamsAvailable:z.literal(true).optional(),objectId:id,name:text(240),kind:z.enum(['match','team']),revision:rev,rootSourceId:sourceId,
  rootCheckedAt:timestamp,rootReviewStatus:review,exportPolicy:z.enum(['allowed','restricted','prohibited']),
  expiresAt:rev,panels:z.array(sportsPanel).min(1).max(2)}).strict();

export type ScopedTraceGraph={teamsAvailable?:true;teamDigest?:string;nodes:WorldMemoryNode[];edges:WorldMemoryEdge[];provenance:DeskTraceProvenance;expiresAt:number};
export type ScopedTraceResponse={state:'ready';graph:ScopedTraceGraph}|{state:'access'|'stale'|'unavailable'};
const unavailable:ScopedTraceResponse={state:'unavailable'};
const deadline=(value:number,now:number)=>value>now&&value<=now+65_000;

/** Verify client presentation shape, exact root/source/endpoint correspondence
 * and lease. The receiving route remains the authority for all membership. */
export function scopedTraceResponse(launch:DeskTraceLaunch,raw:unknown,now=Date.now()):ScopedTraceResponse {
  if(launch.kind==='stock'){
    const response=raw as Partial<StockTraceResult>|null;
    if(response?.ok!==true) {
      const reason=(response as {reason?:string}|null)?.reason;
      return {state:reason==='access'?'access':reason==='stale'?'stale':'unavailable'};
    }
    const checked=stockProjection.safeParse(response.projection);
    if(!checked.success)return unavailable;
    const p=checked.data as DeskTraceProjection,request=launch.request;
    const pins=[request.workspace,...(request.chart?[request.chart.edition]:[])];
    const roots=new Map(pins.map(pin=>[pin.snapshotId,pin]));
    const nodes=new Map(p.nodes.map(n=>[n.nodeKey,n]));
    if(p.proofDigest!==request.proofDigest||!deadline(p.expiresAt,now)||nodes.size!==p.nodes.length||
      new Set(p.edges.map(e=>e.id)).size!==p.edges.length||p.provenance.recordCount!==p.nodes.length||
      p.provenance.relationshipCount!==p.edges.length||p.provenance.sourceCount!==pins.length)return unavailable;
    if(!pins.every(pin=>p.nodes.some(n=>n.id===pin.snapshotId&&n.sourceId===pin.sourceId&&n.metadata.graphRevision===pin.snapshotRevision&&n.kind==='evidence')))
      return unavailable;
    for(const n of p.nodes){
      const root=roots.get(n.id);
      if(n.nodeKey!=='object:'+n.id||n.metadata.canonicalObjectId!==n.id||n.kind!==n.metadata.recordType||
        !pins.some(pin=>pin.sourceId===n.sourceId)||(root?n.kind!=='evidence'||n.metadata.objectType!=='market_workspace_snapshot'
          :n.kind!=='entity'||n.metadata.objectType!=='market_instrument'))return unavailable;
    }
    const instruments=p.nodes.filter(n=>n.kind==='entity');
    if(new Set(instruments.map(n=>n.label)).size!==instruments.length||
      instruments.some(n=>!/^[A-Z0-9.^=-]{1,24}$/.test(n.label)))return unavailable;
    const extra=p.provenance.additionalEvidence;
    if(extra&&(extra.length!==2||!['metrics','unretained'].includes(extra[0].state)||
      !['timeline','unretained'].includes(extra[1].state)))return unavailable;
    const linked=new Set<string>(),pairs=new Set<string>(),focusRoots=new Set<string>(),memberSource=new Set<string>();
    for(const e of p.edges){
      const a=nodes.get(e.sourceNodeKey),b=nodes.get(e.targetNodeKey);
      if(!a||!b||!roots.has(a.id)||b.kind!=='entity'||e.sourceId!==a.sourceId||e.id!==e.metadata.canonicalRelationId)return unavailable;
      const pair=a.id+'|'+b.id;
      if(pairs.has(pair)||(request.chart&&a.id===request.chart.edition.snapshotId&&b.label!==request.focusSymbol))return unavailable;
      pairs.add(pair);
      if(b.label===request.focusSymbol)focusRoots.add(a.id);
      if(b.sourceId===a.sourceId)memberSource.add(b.id);
      linked.add(a.nodeKey);linked.add(b.nodeKey);
    }
    if(linked.size!==nodes.size||focusRoots.size!==roots.size||memberSource.size!==instruments.length)return unavailable;
    if(request.chart){
      const h=p.provenance.evidence,w=request.chart.window;
      if(h.state!=='series'||h.from!==w.from||h.to!==w.to||h.total<h.points.length||h.total>5000||
        h.points.some((point,index)=>point.time<w.from||point.time>w.to||index>0&&point.time<=h.points[index-1].time))return unavailable;
    }else if(p.provenance.evidence.state!=='unsupported')return unavailable;
    return {state:'ready',graph:{...p,provenance:{...p.provenance,sourceRefs:pins.map(pin=>pin.sourceId)}}};
  }
  const request=launch.request,checked=sportsDisplay.safeParse(raw);
  if(!checked.success)return unavailable;
  const p:SportsGraphDisplay=checked.data;
  const claims=request.sections.filter(s=>s.slot!=='listing'),listing=request.sections.find(s=>s.slot==='listing')!;
  if(p.objectId!==request.objectId||p.revision!==request.revision||p.kind!==(request.key.startsWith('sports-match:')?'match':'team')
    ||p.rootSourceId!==listing.sourceId||p.rootCheckedAt!==listing.checkedAt||!deadline(p.expiresAt,now)
    ||p.panels.length!==claims.length||new Set(p.panels.map(panel=>panel.slot)).size!==claims.length
    ||!claims.every(c=>p.panels.some(panel=>panel.slot===c.slot&&panel.sourceId===c.sourceId&&panel.checkedAt===c.checkedAt)))return unavailable;
  const sections:DeskTraceEvidence[]=p.panels.map(panel=>({state:'table',label:sportsSectionTitle(panel.slot),sportsPanel:panel,
    source:'ESPN',observedAt:panel.checkedAt,rows:panel.rows,omitted:panel.omitted,coverage:panel.coverage,
    comparison:panel.slot==='event'?'score':undefined,resultStrip:panel.slot.startsWith('schedule')}));
  if(p.kind==='match'&&!p.panels.some(panel=>panel.slot==='summary'))sections.push({state:'unretained',label:'The game summary or scoring timeline was not retained in this selection.'});
  const graph:ScopedTraceGraph={...(p.kind==='match'&&p.teamsAvailable?{teamsAvailable:true as const}:{}),nodes:[{id:p.objectId,nodeKey:'object:'+p.objectId,sourceId:p.rootSourceId,label:p.name,
    kind:p.kind==='match'?'event':'entity',weight:.5,metadata:{canonicalObjectId:p.objectId,graphRevision:p.revision,
      objectType:p.kind==='match'?'sports_match':'organization',recordType:p.kind==='match'?'event':'entity',
      reviewStatus:p.rootReviewStatus,graphSeed:true,deskTraceRestricted:true,sourceCount:1}}],
    edges:[],expiresAt:p.expiresAt,provenance:{originLabel:'Sports Desk',title:p.name,scope:p.kind==='match'?'Selected game':'Selected team section',
      observationTime:p.rootCheckedAt,exportPolicy:p.exportPolicy,sourceCount:request.sections.length,recordCount:1,relationshipCount:0,
      evidence:sections[0],additionalEvidence:sections.slice(1),sourceRefs:request.sections.map(section=>section.sourceId)}};
  return {state:'ready',graph};
}

/** Scoped events may identify new editions. A Stock source ID alone cannot
 * prove a head update left the selected root unchanged. Object-scoped owner
 * invalidations can avoid the conservative fallback. */
export function traceInvalidationRelevant(launch:DeskTraceLaunch,detail:any,sourceIds:readonly string[]|undefined,known:ReadonlySet<string>,expanded=false){
  if(detail?.kind==='policy')return true;
  if(Array.isArray(detail?.recordIds)&&detail.recordIds.length&&!sourceIds&&known.size)
    return detail.recordIds.some((id:unknown)=>typeof id==='string'&&known.has(id));
  if(!sourceIds)return true;
  if(launch.kind==='stock')return sourceIds.some(id=>id.startsWith('market-'));
  return sourceIds.some(id=>{
    if(!id.startsWith('sports-desk:v2:'))return false;
    const owner=id.split(':')[2];
    return owner===launch.request.objectId||(expanded&&(known.size<3||known.has(owner)));
  });
}
