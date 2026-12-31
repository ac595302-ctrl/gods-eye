import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { IntelRuntimeStore } from '../intelRuntimeStore';
import { canonicalObjectId } from '../identity/canonicalObjectId';
import { sourcePolicyExpiry } from '../../adapter/sourcePolicy';
import { worldMemoryPolicyRevision } from '../../../../features/unified-memory/runtime/worldMemoryEngine';
import { stockChartWindow, stockSymbol, stockTraceRequest, type StockEditionPin, type StockTraceRequest, type StockTraceResult,
  type DeskTraceEvidence } from '../../../../shared/deskTrace';
import type { WorldMemoryEdge, WorldMemoryNode, WorldMemoryPolicyEnvelope } from '../../../../types/worldMemory';

type Db = Database.Database;
type Failure = Extract<StockTraceResult,{ok:false}>['reason'];
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const data = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
const text = (value: unknown, max = 160) => typeof value === 'string' ? value.slice(0,max) : '';
class StockTraceRefusal extends Error { constructor(public readonly reason: Failure) { super(reason); } }
function requireTrace(value: unknown, reason: Failure = 'stale'): asserts value {
  if (!value) throw new StockTraceRefusal(reason);
}

function resolveEdition(db: Db, store: IntelRuntimeStore, pin: StockEditionPin) {
  const source = store.marketSource(pin.sourceId);
  requireTrace(source, 'access');
  const m = source.metadata, delivery = data(m.worldMemoryDelivery), policy = m.policyEnvelope as WorldMemoryPolicyEnvelope;
  requireTrace(source.id === pin.sourceId && source.scopeKey === 'stock-desk' && !source.projectId && !source.datasetId
    && source.originClass === 'app_snapshot' && delivery.producerId === 'stock-workspace-intake'
    && policy?.approvedBy === 'server_policy_v1' && policy.version === 1 && policy.exportPolicy === 'restricted'
    && policy.allowedApplications.includes('stock-desk') && policy.allowedApplications.includes('neural-map'), 'access');
  const life = db.prepare(`SELECT state,generation,content_revision,policy_revision FROM intel_world_memory_source_lifecycle WHERE source_id=?`)
    .get(source.id) as {state:string;generation:number;content_revision:string;policy_revision:string}|undefined;
  requireTrace(life?.state === 'live' && life.generation === pin.sourceGeneration && delivery.generation === pin.sourceGeneration
    && life.content_revision === pin.sourceVersion && source.contentHash === pin.sourceVersion && delivery.contentRevision === pin.sourceVersion
    && life.policy_revision === pin.policyRevision && delivery.policyRevision === pin.policyRevision
    && worldMemoryPolicyRevision({sourceApp:source.sourceApp,scopeKey:source.scopeKey,sensitivity:source.sensitivity,
      policy,createdAt:policy.approvedAt}) === pin.policyRevision, 'access');

  const snapshot = store.getWorldMemoryObjectIdentity(pin.snapshotId);
  requireTrace(snapshot?.id === pin.snapshotId && snapshot.revision === pin.snapshotRevision
    && snapshot.kind === 'evidence' && snapshot.subtype === 'market_workspace_snapshot'
    && snapshot.canonicalKey.startsWith('market-workspace:') && canonicalObjectId(snapshot.canonicalKey) === snapshot.id
    && snapshot.sensitivity === 'internal' && !snapshot.projectId && !snapshot.datasetId
    && snapshot.quarantineStatus === 'clear' && ['verified','unreviewed'].includes(snapshot.reviewStatus)
    && snapshot.metadata.marketHeadSourceId === source.id && snapshot.metadata.marketHeadRevision === source.contentHash
    && snapshot.identifiers.marketSnapshotHash === m.snapshotHash);
  const symbols = Array.isArray(m.symbols) ? m.symbols : [];
  requireTrace(symbols.length > 0 && symbols.length <= 32 && new Set(symbols).size === symbols.length
    && symbols.every(symbol => stockSymbol.safeParse(symbol).success));
  const payload = data(m.payload);
  requireTrace(typeof m.marketTitle === 'string' && typeof m.view === 'string' && Object.keys(payload).length
    && hash({title:m.marketTitle,view:m.view,symbols,snapshot:payload}) === m.snapshotHash);

  // Bound each receipt by its selected source and exact owner; never use the
  // union of historical memberships on either endpoint.
  const objectBinding = db.prepare(`SELECT 1 FROM intel_world_memory_object_sources os
    JOIN intel_world_memory_staging_batches b ON b.id=CASE WHEN json_valid(os.provenance_json)
      THEN json_extract(os.provenance_json,'$.promotionBatchId') END
    WHERE os.source_id=? AND os.object_id=? AND os.role='promoted_from'
      AND os.extraction_method='stock-workspace-project' AND b.status='completed'
      AND b.producer_id='stock-workspace-project'
      AND json_extract(os.provenance_json,'$.producerId')='stock-workspace-project' LIMIT 1`);
  requireTrace(objectBinding.get(source.id,snapshot.id));
  const links = db.prepare(`SELECT r.id,r.revision,r.source_object_id source,r.target_object_id target,
      r.direction,r.status,r.validation_status validation,r.epistemic_status epistemic,
      CASE WHEN b.status='completed' AND b.producer_id='stock-workspace-project'
        AND json_extract(rs.provenance_json,'$.basis')='explicit_snapshot_membership' THEN 1 ELSE 0 END AS receipt
    FROM intel_world_memory_relation_sources rs
    CROSS JOIN intel_world_memory_relations r ON r.id=rs.relation_id
    LEFT JOIN intel_world_memory_staging_batches b ON b.id=CASE WHEN json_valid(rs.provenance_json)
      THEN json_extract(rs.provenance_json,'$.promotionBatchId') END
    WHERE rs.source_id=? AND r.source_object_id=? AND r.relation_type='mentions'
      AND r.deleted_at IS NULL AND r.quarantine_status='clear' LIMIT 34`)
    .all(source.id,snapshot.id) as {id:string;revision:number;source:string;target:string;direction:string;status:string;
      validation:string;epistemic:string;receipt:number}[];
  requireTrace(links.length === symbols.length);
  const graphNodes: WorldMemoryNode[] = [];
  const graphEdges: WorldMemoryEdge[] = [];
  const node = (object: NonNullable<ReturnType<IntelRuntimeStore['getWorldMemoryObjectIdentity']>>, label:string) => ({
    id:object.id,nodeKey:'object:'+object.id,sourceId:source.id,label,kind:object.kind,weight:0.5,
    metadata:{ canonicalObjectId:object.id,objectType:object.subtype,graphRevision:object.revision,
      reviewStatus:object.reviewStatus,epistemicClass:object.epistemicClass,graphSeed:true,recordType:object.kind,sourceCount:1,
      deskTraceRestricted:true },
  } satisfies WorldMemoryNode);
  graphNodes.push(node(snapshot,text(m.marketTitle,240)));
  for (const symbol of symbols as string[]) {
    const key='market-symbol:stock-desk:'+symbol, objectId=canonicalObjectId(key);
    const object = store.getWorldMemoryObjectIdentity(objectId);
    requireTrace(object?.id===objectId && object.canonicalKey===key && object.kind==='entity' && object.subtype==='market_instrument'
      && object.metadata.symbol===symbol && object.sensitivity==='internal' && !object.projectId && !object.datasetId
      && object.quarantineStatus==='clear' && ['unreviewed','verified'].includes(object.reviewStatus)
      && objectBinding.get(source.id,object.id));
    const held=links.filter(link=>link.target===object.id);
    requireTrace(held.length===1);
    const link=held[0];
    requireTrace(link.receipt===1 && link.source===snapshot.id && link.direction==='directed'
      && ['draft','verified'].includes(link.status) && link.validation==='valid' && link.epistemic==='observed');
    graphNodes.push(node(object,symbol));
    graphEdges.push({id:link.id,sourceId:source.id,sourceNodeKey:'object:'+snapshot.id,targetNodeKey:'object:'+object.id,
      relation:'mentions',weight:0.5,metadata:{canonicalRelationId:link.id,relationRevision:link.revision,direction:'directed',
        status:link.status,epistemicStatus:link.epistemic,validationStatus:link.validation,
        basis:'explicit_snapshot_membership',label:'Included in retained view',deskTraceRestricted:true}});
  }
  const namespace=m.payloadNamespace;
  const retained = typeof namespace==='string' && ['market-packet','large-market-packet'].includes(namespace)
    ? db.prepare('SELECT sha256,byte_size AS bytes FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?')
      .get(source.id,namespace) as {sha256:string;bytes:number}|undefined : undefined;
  return {graphNodes,graphEdges,payload,symbols: symbols as string[],source,retained,expiry:sourcePolicyExpiry(policy)};
}

function selectedChart(input: StockTraceRequest, workspace: ReturnType<typeof resolveEdition>, chart: ReturnType<typeof resolveEdition>):DeskTraceEvidence {
  const requested = input.chart!.window, payload=chart.payload;
  requireTrace(chart.retained?.sha256 && Number.isSafeInteger(chart.retained.bytes) && chart.retained.bytes>0,'unretained');
  const window=stockChartWindow.safeParse(payload.chartWindow);
  requireTrace(window.success && JSON.stringify(window.data)===JSON.stringify(requested)
    && chart.symbols.length===1 && chart.symbols[0]===input.focusSymbol && payload.endpoint==='/chart'
    && payload.basis==='retained_provider_response' && typeof payload.marketPacketId==='string'
    && chart.source.id==='market-source:'+payload.marketPacketId, 'unretained');
  const original=data(workspace.payload.chart), observed=data(original.observed), bounds=data(original.requested), last=data(original.last);
  // A correction to a middle bar, its volume or attribution can leave
  // both endpoints intact. Require a complete edition binding.
  const selection=original.edition;
  if(selection){
    const a=input.chart!.edition;
    requireTrace(selection.sourceId===a.sourceId&&selection.snapshotId===a.snapshotId&&
      selection.snapshotRevision===a.snapshotRevision&&selection.sourceVersion===a.sourceVersion&&
      selection.sourceGeneration===a.sourceGeneration&&selection.policyRevision===a.policyRevision);
  }else requireTrace(typeof original.receiptSource==='string'&&original.receiptSource===chart.source.id,'stale');
  requireTrace(original.symbol===input.focusSymbol && Date.parse(bounds.from)===requested.from*1000
    && Date.parse(bounds.to)===requested.to*1000 && original.bars===(requested.resolution==='D'?'daily':'five-minute'), 'stale');
  const provider=data(payload.chartProvider), view=data(payload.marketView);
  const rows=Array.isArray(view.history)?view.history:[];
  const count=view.observationCount;
  requireTrace(rows.length>0 && rows.length<=64 && Number.isSafeInteger(count) && count>=rows.length && count===observed.count,'unretained');
  const points=rows.map(value=>({time:value.time,value:value.close}));
  requireTrace(points.every((point,index)=>Number.isSafeInteger(point.time) && point.time>=requested.from && point.time<=requested.to
    && Number.isFinite(point.value) && (index===0 || point.time>points[index-1].time)),'unretained');
  requireTrace(Date.parse(observed.from)===points[0].time*1000 && Date.parse(observed.to)===points.at(-1)!.time*1000
    && Date.parse(last.timestamp)===points.at(-1)!.time*1000 && last.close===points.at(-1)!.value,'stale');
  return {state:'series',label:requested.resolution==='D'?'Retained daily price history':'Retained five-minute price history',
    unit:text(provider.currency)||null,source:text(provider.source)||'Provider unavailable',
    from:requested.from,to:requested.to,total:count,points,
    sampling:rows.length===count?'All retained observations':rows.length+' actual observations sampled from '+count+' bars'};
}

function workspaceEvidence(payload:Record<string,any>, symbol:string):DeskTraceEvidence[] {
  const evidence:DeskTraceEvidence[]=[];
  const quote=data(payload.quote);
  if((quote.symbol===symbol || (!quote.symbol && (payload.focus===symbol || payload.symbol===symbol))) && Number.isFinite(quote.c)) {
    const quality=quote.stale===true?'Stale':quote.delayed===true?'Delayed':text(quote.sourceQuality)||'Quality unavailable';
    const time=Number.isSafeInteger(quote.marketTimestamp)&&quote.marketTimestamp>0&&quote.marketTimestamp<=8.64e15
      ? new Date(quote.marketTimestamp).toISOString() : 'Time unavailable';
    const provider=text(quote.attribution||quote.provider||quote.source)||'Provider unavailable';
    const rows=[{label:'Reported price',value:String(quote.c)+(quote.currency?' '+text(quote.currency,24):''),detail:provider+' · '+quality+' · '+time}];
    if(Number.isFinite(quote.dp))rows.push({label:'Reported day change',value:String(quote.dp)+'%',detail:'Provider-reported change'});
    evidence.push({state:'metrics',label:'Retained quote',rows});
  }else evidence.push({state:'unretained',label:'No exact quote for the selected symbol was retained in this view.'});
  const headlines=Array.isArray(payload.headlines)?payload.headlines:[];
  const events=headlines.slice(0,4).flatMap(value=>{
    const headline=data(value), at=Date.parse(headline.published);
    return Number.isFinite(at)&&typeof headline.title==='string'&&headline.title.trim()
      ? [{at:new Date(at).toISOString(),label:text(headline.title,600),detail:text(headline.source)}]:[];
  });
  if(events.length)evidence.push({state:'timeline',label:'Headlines recorded in this view',events});
  else evidence.push({state:'unretained',label:'No dated headline timeline was retained in this view.'});
  return evidence;
}

/** Called inside the existing bounded graph-read worker. No provider, model,
 * original bytes or generic graph expansion is involved. */
export function inspectStockTrace(db:Db, store:IntelRuntimeStore, raw:unknown, now=Date.now()):StockTraceResult {
  try {
    const input=stockTraceRequest.parse(raw);
    return store.withWorldMemoryReadSnapshot(()=>{
      const workspace=resolveEdition(db,store,input.workspace);
      requireTrace(workspace.symbols.includes(input.focusSymbol),'invalid');
      if(workspace.source.metadata.view==='terminal')requireTrace(workspace.payload.focus===input.focusSymbol,'stale');
      const chart=input.chart?resolveEdition(db,store,input.chart.edition):undefined;
      const evidence:DeskTraceEvidence=chart?selectedChart(input,workspace,chart):
        {state:'unsupported',label:'This selection contains the retained workspace only. No price series was selected.'};
      const additionalEvidence=workspaceEvidence(workspace.payload,input.focusSymbol);
      const editions=chart?[workspace,chart]:[workspace];
      const nodes=new Map<string,WorldMemoryNode>(), edges=new Map<string,WorldMemoryEdge>();
      for(const edition of editions) {
        for(const next of edition.graphNodes) {
          const previous=nodes.get(next.id);
          requireTrace(!previous || previous.metadata?.graphRevision===next.metadata?.graphRevision);
          nodes.set(next.id,previous||next);
        }
        for(const edge of edition.graphEdges) {
          requireTrace(!edges.has(edge.id));
          edges.set(edge.id,edge);
        }
      }
      const expiresAt=Math.min(now+60_000,...editions.map(edition=>edition.expiry?Date.parse(edition.expiry):Infinity));
      requireTrace(expiresAt>now,'access');
      const observed=workspace.source.metadata.marketOrder;
      const display={nodes:[...nodes.values()],edges:[...edges.values()],
        provenance:{originLabel:'Stock Desk',title:text(workspace.source.metadata.marketTitle,240),
          observationTime:typeof observed==='number'&&Number.isFinite(observed)&&observed>0?new Date(observed).toISOString():null,
          evidence,additionalEvidence,scope:input.focusSymbol+' · '+(chart?'saved workspace and exact chart':'saved workspace'),
          exportPolicy:'restricted',sourceCount:editions.length,recordCount:nodes.size,relationshipCount:edges.size}} satisfies Omit<import('../../../../shared/deskTrace').DeskTraceProjection,'proofDigest'|'expiresAt'>;
      const pinDigest=hash([input.kind,input.purpose,input.origin,input.destination,input.focusSymbol,input.workspace,input.chart||null,
        display,editions.map(edition=>[edition.expiry,edition.retained])]);
      requireTrace(input.stage==='prepare'||pinDigest===input.proofDigest,'stale');
      return {ok:true,projection:{proofDigest:pinDigest,expiresAt,...display}};
    });
  } catch(error) {
    return {ok:false,reason:error instanceof StockTraceRefusal?error.reason:
      (error as {statusCode?:number}).statusCode===410?'access':'unavailable'};
  }
}
