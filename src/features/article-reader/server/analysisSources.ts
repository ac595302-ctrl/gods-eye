import { WORLD_MEMORY_RELATION_ONTOLOGY, normalizeWorldMemoryRelationType } from '../../unified-memory/runtime/worldMemoryRelationOntology';
import {readerMentionGeography} from './readerGeography';
import type Database from 'better-sqlite3';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import { stagingBatchResult, STAGING_RESULT_COLUMNS, type StagingBatchRow } from '../../../platform/memory/server/storage/stagingBatchPayloads';
import { coldJson } from '../../../platform/memory/server/storage/coldJson';
import { findAnchoredEntity, normalizeEntityAlias } from '../../../platform/memory/server/identity/entityIdentity';
import { findOrganizationByContext, ORGANIZATION_CONTEXT_BASIS } from '../../../platform/memory/server/identity/organizationIdentity';
import type { ReaderSummary, ReaderSummaryInput } from './readerSummary';
import { readerAnalysisHash } from './analysisStore';
import {liveReaderNewsSource,liveReaderObject} from './readerOwner';
import { NEWS_ACTOR_POLICY, type ActorMention } from '../../global-feed/server/canonical/newsActorMentions';
import type { WorldMemoryPromotionBatchRequest } from '../../../types/worldMemory';

export interface ReaderAnalysisSource {
  projectionId: string; revisionId: string; sourceId: string; articleObjectId: string;
  title: string; url: string; publisher: string; publishedAt?: string; content: string;
}
/** Cheap discovery only; hydrate/revalidate exactly one source at dispatch. */
export function readerAnalysisCandidates(db:Database.Database,selection:import('../../../shared/backgroundReader').BackgroundReaderSettings) {
  const clauses=["p.status='projected'","p.review_status!='rejected'",'a.current_revision_id=r.id',"s.deleted_at IS NULL","s.quarantine_status='clear'","s.sensitivity='public'","json_extract(s.metadata_json,'$.policyEnvelope.modelProcessing')='allowed'", "EXISTS(SELECT 1 FROM json_each(s.metadata_json,'$.policyEnvelope.allowedApplications') app WHERE app.value IN ('global-feed','article-reader'))"];
  const args:unknown[]=[];
  // The window's projections first, from the (status, updated_at) index: a projection is written after its revision, so
  // every revision created in the window has a projection updated in it. Before 7 Dec the scan read every projected
  // revision's row (its created_at is stored after the article text) across the whole history.
  const since=new Date(Date.now()-(selection.maxAgeHours||168)*3600000).toISOString();
  clauses.push('p.updated_at>=?','r.created_at>=?');args.push(since,since);
  if(selection.publishers?.length){clauses.push('lower(r.publisher) IN ('+selection.publishers.map(()=>'?').join(',')+')');args.push(...selection.publishers.map(value=>value.toLowerCase()));}
  if(selection.topics?.length){clauses.push("lower(coalesce(json_extract(cold_text(r.metadata_json),'$.category'),(SELECT st.topic FROM intel_news_story_members sm JOIN intel_news_stories st ON st.id=sm.story_id WHERE sm.article_id=a.id LIMIT 1),'')) IN ("+selection.topics.map(()=>'?').join(',')+')');args.push(...selection.topics.map(value=>value.toLowerCase()));}
  for(const word of (selection.keywords||'').toLowerCase().split(/\s+/).filter(Boolean).slice(0,12)){clauses.push("instr(lower(r.title||' '||r.summary||' '||r.content),?)>0");args.push(word);}
  const direction=selection.priority==='oldest'?'ASC':'DESC';
  // A declared bounded discovery window. Rank within it by publisher so a busy
  // syndicator cannot monopolize every slot; no inferred relevance score.
  // Pinned order: the window's projections from their index, then one row of each other table per projection.
  return db.prepare(`WITH candidates AS (SELECT p.id projectionId,r.id revisionId,r.title,r.publisher,r.created_at
    FROM intel_news_memory_projections p INDEXED BY idx_news_projections_status_order
    CROSS JOIN intel_news_article_revisions r ON r.id=p.revision_id CROSS JOIN intel_news_articles a ON a.id=r.article_id
    CROSS JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id WHERE ${clauses.join(' AND ')}
    ORDER BY r.created_at ${direction},p.id LIMIT 2000),ranked AS (SELECT *,row_number() OVER(PARTITION BY lower(publisher) ORDER BY created_at ${direction},projectionId) publisherRank FROM candidates)
    SELECT projectionId,revisionId,title,publisher FROM ranked ORDER BY ${selection.priority==='balanced'?'publisherRank,':''}created_at ${direction},projectionId LIMIT 2000`).all(...args) as Array<Pick<ReaderAnalysisSource,'projectionId'|'revisionId'|'title'|'publisher'>>;
}
/** Only current, admitted public News revisions; never mailbox/private bodies.
 * Recheck this before dispatch, commit and every cached read. */
export function readerAnalysisSources(db: Database.Database, memory: IntelRuntimeStore, input: { projectionId?: string; revisionId?: string; url?: string; limit?: number } = {}): ReaderAnalysisSource[] {
  // Exact references begin with their own indexed key. The planner's projected-status scan can
  // otherwise read thousands of unrelated source policy rows, holding a Reader or another view behind it.
  const from = input.projectionId
    ? `intel_news_memory_projections p CROSS JOIN intel_news_article_revisions r ON r.id=p.revision_id
      CROSS JOIN intel_news_articles a ON a.id=r.article_id CROSS JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id`
    : input.revisionId
    ? `intel_news_article_revisions r CROSS JOIN intel_news_memory_projections p ON p.revision_id=r.id
      CROSS JOIN intel_news_articles a ON a.id=r.article_id CROSS JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id`
    : input.url
    ? `intel_news_articles a INDEXED BY idx_news_articles_url CROSS JOIN intel_news_article_revisions r ON r.id=a.current_revision_id
      CROSS JOIN intel_news_memory_projections p ON p.revision_id=r.id CROSS JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id`
    : `intel_news_memory_projections p JOIN intel_news_article_revisions r ON r.id=p.revision_id
      JOIN intel_news_articles a ON a.id=r.article_id JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id`;
  const rows = db.prepare(`SELECT p.id,r.id revision_id,a.id article_id,p.world_memory_source_id source_id,p.promotion_batch_id,r.title,r.content,r.publisher,r.published_at,a.normalized_url
    FROM ${from}
    WHERE p.status='projected' AND p.review_status='approved' AND a.current_revision_id=r.id
      AND s.deleted_at IS NULL AND s.quarantine_status='clear' AND s.sensitivity='public'
      ${input.projectionId ? 'AND p.id=?' : ''} ${input.revisionId ? 'AND r.id=?' : ''} ${input.url ? 'AND a.normalized_url=?' : ''}
    ORDER BY r.created_at DESC,p.id DESC LIMIT ?`).all(...(input.projectionId ? [input.projectionId] : []), ...(input.revisionId ? [input.revisionId] : []), ...(input.url ? [input.url] : []), Math.min(100, Math.max(1, input.limit || 1))) as any[];
  return rows.flatMap(row => {
    const source = memory.getWorldMemorySourceById(row.source_id);
    if(!liveReaderNewsSource(source,{articleId:row.article_id,revisionId:row.revision_id},'model')||source?.metadata.canonicalProjectionId!==row.id)return [];
    const batch = db.prepare(`SELECT ${STAGING_RESULT_COLUMNS} FROM intel_world_memory_staging_batches WHERE id=? AND status='completed'`).get(row.promotion_batch_id) as StagingBatchRow | undefined;
    const promotedId = JSON.parse(stagingBatchResult(db, batch) || '{}').objects?.find((item: any) => item.clientRef === 'article')?.object?.id;
    // A merged legacy per-revision record resolves to the article's one record (F-095).
    const article = promotedId && memory.getWorldMemoryObjectIdentity(promotedId);
    if (!article || !liveReaderObject(article)) return [];
    return [{ projectionId: row.id, revisionId: row.revision_id, sourceId: row.source_id, articleObjectId: article.id,
      title: row.title, url: row.normalized_url, publisher: row.publisher, publishedAt: row.published_at || undefined, content: row.content || '' }];
  });
}

/** The News actor resolver's decision for this exact article revision. Reader reuses a
 * canonical person/organisation only where that deterministic, context-qualified resolver
 * (or the operator's review of it) already linked the same name in the same revision, and
 * nothing in the article left that name for review. It never widens identity authority:
 * no surname rule, no similarity, no model-proposed anchor. */
function newsActorIdentity(db: Database.Database, memory: IntelRuntimeStore, source: ReaderAnalysisSource) {
  const row = db.prepare('SELECT revision_id,result_json FROM intel_news_actor_projections WHERE projection_id=? AND policy=?').get(source.projectionId, NEWS_ACTOR_POLICY) as { revision_id: string; result_json: string } | undefined;
  const nothing = { find: () => null, undecided: () => false };
  if (!row || row.revision_id !== source.revisionId) return nothing;
  let result: { mentions?: ActorMention[]; links?: { objectId: string }[] };
  try { result = JSON.parse(coldJson(db).text(row.result_json) ?? ''); } catch { return nothing; }
  const mentions = Array.isArray(result.mentions) ? result.mentions : [];
  const unresolved = new Set(mentions.filter(mention => mention.status !== 'resolved').map(mention => normalizeEntityAlias(mention.rawText)));
  const linked = (result.links || []).flatMap(link => {
    const object = memory.getWorldMemoryObjectIdentity(link.objectId);
    return object && !object.deletedAt && object.kind === 'entity' && object.reviewStatus !== 'rejected' && object.quarantineStatus === 'clear' && ['public', 'internal'].includes(object.sensitivity) ? [object] : [];
  });
  // An organization that this article left for review, or that a person rejected here, is never identified by another
  // route. (Most organization names are also held as possible names of a person; that says nothing about the organization.)
  const undecided = (name: string) => mentions.some(mention => mention.subtype !== 'person' && mention.status !== 'resolved' && normalizeEntityAlias(mention.rawText) === normalizeEntityAlias(name));
  const find = (name: string, type: string) => {
    const surface = normalizeEntityAlias(name);
    if (!surface || unresolved.has(surface)) return null;
    const labels = new Set(mentions.filter(mention => mention.status === 'resolved' && (normalizeEntityAlias(mention.rawText) === surface || normalizeEntityAlias(mention.label) === surface)).map(mention => normalizeEntityAlias(mention.label)));
    if (labels.size !== 1) return null;
    const [label] = labels;
    const compatible = (subtype?: string | null) => type === 'person' ? subtype === 'person' : type === 'organization' && (subtype === 'organization' || subtype === 'company');
    const matches = linked.filter(object => compatible(object.subtype) && [object.displayLabel, ...(object.aliases || [])].some(value => normalizeEntityAlias(String(value)) === label));
    return matches.length === 1 ? { id: matches[0].id, display_label: matches[0].displayLabel } : null;
  };
  return { find, undecided };
}

/** Reuses existing identity/promotion owners. Model names are source-scoped
 * mentions; global coalescing needs an existing approved alias, a strong ID
 * literally present in the publisher text, or, for an organization, the same name
 * with the same names around it in both publications (organizationIdentity.ts).
 * No model-invented identity anchors. */
export function projectReaderEntities(db: Database.Database, memory: IntelRuntimeStore, source: ReaderAnalysisSource, input: ReaderSummaryInput, summary: ReaderSummary) {
  const current = readerAnalysisSources(db, memory, { projectionId: source.projectionId })[0];
  if (!current || current.revisionId !== source.revisionId) throw Error('The article revision is no longer eligible.');
  const origin = memory.getWorldMemorySourceById(source.sourceId)!;
  const evidence = new Map(summary.knowledge.evidence.filter(item => item.verified).map(item => [item.id, item]));
  const seen = new Set<string>();
  const newsActor = newsActorIdentity(db, memory, source);
  const repeated = (name:string,type:string) => summary.knowledge.entities.filter(item=>normalizeEntityAlias(item.name)===normalizeEntityAlias(name)&&item.type===type).length>1;
  const entities = summary.knowledge.entities.flatMap(entity => {
    if (!['person', 'organization', 'location', 'asset', 'product'].includes(entity.type)) return [];
    const quotes = entity.evidenceIds.map(id => evidence.get(id)).filter(item => item && item.quote.toLocaleLowerCase().includes(entity.name.toLocaleLowerCase()));
    if (!quotes.length || !input.content.toLocaleLowerCase().includes(entity.name.toLocaleLowerCase())) return [];
    const ambiguousName = repeated(entity.name,entity.type);
    const key = entity.type + ':' + normalizeEntityAlias(entity.name)+(ambiguousName?':context:'+entity.id:'');
    if (seen.has(key)) return []; seen.add(key);
    const identifiers = Object.fromEntries(Object.entries(entity.identifiers).filter(([, value]) => quotes.some(quote=>quote!.quote.includes(value))));
    const object = { kind: 'entity' as const, subtype: entity.type, displayLabel: entity.name, identifiers, projectId: origin.projectId, datasetId: origin.datasetId };
    const matching = ambiguousName ? null : findAnchoredEntity(db, object);
    const anchoredMatch = matching && ['public','internal'].includes(matching.sensitivity) ? matching : null;
    const resolvedByNews = anchoredMatch || ambiguousName ? null : newsActor.find(entity.name, entity.type);
    const prior = db.prepare('SELECT id,deleted_at,deleted_reason,review_status,quarantine_status FROM intel_world_memory_objects WHERE canonical_key=?').get('reader-mention:' + readerAnalysisHash([source.sourceId, key])) as {id:string;deleted_at?:string;deleted_reason?:string|null;review_status:string;quarantine_status:string}|undefined;
    // This article's record of the name was merged into another one: a later analysis adds its evidence there.
    const merged = prior?.deleted_at && prior.deleted_reason?.startsWith('merged_into:') ? memory.getWorldMemoryObjectIdentity(prior.id) : null;
    const mergedMatch = merged && !merged.deletedAt && merged.reviewStatus !== 'rejected' && merged.quarantineStatus === 'clear' && ['public','internal'].includes(merged.sensitivity) ? { id: merged.id, display_label: merged.displayLabel } : null;
    if(prior && !mergedMatch && (prior.deleted_at || prior.review_status==='rejected' || prior.quarantine_status!=='clear'))return [];
    // An article that already has its own record of this name keeps it: a person may have separated it on purpose.
    const byContext = anchoredMatch || resolvedByNews || prior || ambiguousName || entity.type !== 'organization' || newsActor.undecided(entity.name) ? null
      : findOrganizationByContext(db, { name: entity.name, projectId: origin.projectId, datasetId: origin.datasetId, text: `${input.title}. ${input.content}`, names: summary.knowledge.entities, publisher: source.publisher });
    const anchored = anchoredMatch || resolvedByNews || mergedMatch || byContext;
    const identityBasis = anchoredMatch ? 'identity_anchor' : resolvedByNews ? 'news_actor_resolution' : mergedMatch ? 'merged_record' : byContext ? ORGANIZATION_CONTEXT_BASIS : undefined;
    const geography=entity.type==='location'?readerMentionGeography(entity.name,quotes[0]!.quote):null;
    return [{ entity, quotes, identifiers, anchored, identityBasis, sharedNames: byContext?.shared, key,geography }];
  }).slice(0, 20);
  const objects: WorldMemoryPromotionBatchRequest['objects'] = entities.map((item, index) => ({ clientRef: 'entity-' + index,
    object: item.anchored ? { id: item.anchored.id, kind: 'entity', displayLabel: item.anchored.display_label } : {
      canonicalKey: 'reader-mention:' + readerAnalysisHash([source.sourceId, item.key]), kind: 'entity', subtype: item.entity.type,
      displayLabel: item.entity.name, description: item.entity.role, identifiers: item.identifiers, aliases: [], sensitivity: origin.sensitivity,
      projectId: origin.projectId, datasetId: origin.datasetId, epistemicClass: 'model_inference',
      metadata: { objectType: item.entity.type, identityScope: 'source', identityAuthority: 'source_supported_model_mention', identityReview: 'unresolved', independentEvidence: false,...(item.geography?{geography:item.geography}:{} ) },
    } }));
  const relations: WorldMemoryPromotionBatchRequest['relations'] = entities.map((item, index) => ({ clientRef: 'mention-' + index, sourceRef: source.articleObjectId, targetRef: 'entity-' + index,
    relation: { relationType: 'mentions', description: 'Source-supported entity extracted by Reader analysis; identity and article claims are not independently verified.',
      evidence: item.quotes.slice(0, 4).map(quote => ({ text: quote!.quote, field: quote!.sourceField, start: quote!.start, end: quote!.end, canonicalRevisionId: source.revisionId, sourceId: source.sourceId, readerContentHash: summary.knowledge.source.contentHash, retainedAnalysisObjectId: summary.memoryRetention?.objectId, sourceUrl: input.url })),
      metadata: { basis: 'source_supported_model_mention', modelRoute: summary.knowledge.provenance.modelRoute, confidenceOrigin: 'unassessed', independentEvidence: false, ...(item.identityBasis ? { identityBasis: item.identityBasis } : {}), ...(item.sharedNames ? { identitySupport: item.sharedNames } : {}) } } }));
  const supportedQuotes=(ids:string[])=>ids.map(id=>evidence.get(id)).filter((item):item is NonNullable<typeof item>=>Boolean(item));
  const sourceMetadata={identityScope:'source',independentEvidence:false,modelRoute:summary.knowledge.provenance.modelRoute,canonicalRevisionId:source.revisionId,retainedAnalysisObjectId:summary.memoryRetention?.objectId,readerContentHash:summary.knowledge.source.contentHash,confidenceOrigin:'unassessed'};
  const events=summary.knowledge.events.filter(event=>supportedQuotes(event.evidenceIds).length).slice(0,6);
  for(const [index,event] of events.entries()){
    const ref='event-'+index;
    objects.push({clientRef:ref,object:{canonicalKey:'reader-event:'+readerAnalysisHash([source.sourceId,event.id]),kind:'event',subtype:'reader_reported_event',displayLabel:event.label,description:event.description,sensitivity:origin.sensitivity,projectId:origin.projectId,datasetId:origin.datasetId,epistemicClass:'model_inference',metadata:{...sourceMetadata,reportedTime:event.time,eventStatus:event.status,participants:event.participants,reviewRequired:true}}});
    relations.push({clientRef:'reported-'+index,sourceRef:source.articleObjectId,targetRef:ref,relation:{relationType:'reports_on',description:'Model-extracted event reported by this publication; requires evidence review.',evidence:supportedQuotes(event.evidenceIds).slice(0,4).map(quote=>({text:quote.quote,field:quote.sourceField,start:quote.start,end:quote.end})),metadata:{...sourceMetadata,basis:'source_supported_model_event'}}});
  }
  const labels=new Map([...entities.map(item=>[item.entity.id,item.entity.name] as const),...events.map(event=>[event.id,event.label] as const)]);
  const connections=summary.knowledge.connections.filter(connection=>labels.has(connection.sourceId)&&labels.has(connection.targetId)&&supportedQuotes(connection.evidenceIds).length).slice(0,12);
  for(const [index,connection] of connections.entries()){
    const ref='claim-'+index;
    objects.push({clientRef:ref,object:{canonicalKey:'reader-claim:'+readerAnalysisHash([source.sourceId,connection.id]),kind:'claim',subtype:'reader_relation_claim',displayLabel:`${labels.get(connection.sourceId)} ${connection.predicate} ${labels.get(connection.targetId)}`.slice(0,500),description:connection.context,sensitivity:origin.sensitivity,projectId:origin.projectId,datasetId:origin.datasetId,epistemicClass:'model_inference',metadata:{...sourceMetadata,subjectSourceRef:connection.sourceId,objectSourceRef:connection.targetId,predicate:connection.predicate,modality:connection.modality,polarity:connection.polarity,reviewRequired:true}}});
    relations.push({clientRef:'claim-evidence-'+index,sourceRef:ref,targetRef:source.articleObjectId,relation:{relationType:'derived_from',description:'This unreviewed relationship claim derives from the publication; not independent corroboration or causal proof.',evidence:supportedQuotes(connection.evidenceIds).slice(0,4).map(quote=>({text:quote.quote,field:quote.sourceField,start:quote.start,end:quote.end})),metadata:{...sourceMetadata,basis:'source_supported_model_claim'}}});
  }
  // Graph links between the projected records themselves (F-048: entities used to
  // connect only to the article). Every link carries the supporting quotes; links the
  // ontology rejects are staged as relation candidates by the promotion batch, never
  // committed as fact. Negated or hedged claims stay claims only.
  const recordRef=new Map<string,string>([...entities.map((item,index)=>[item.entity.id,'entity-'+index] as const),...events.map((event,index)=>[event.id,'event-'+index] as const)]);
  const quoteEvidence=(ids:string[])=>supportedQuotes(ids).slice(0,4).map(quote=>({text:quote.quote,field:quote.sourceField,start:quote.start,end:quote.end}));
  let links=0;
  for(const [index,event] of events.entries()){
    for(const participant of (event.participants||[]).slice(0,6)){
      const ref=recordRef.get(participant.entityId);
      if(!ref||!ref.startsWith('entity-')||links>=16)continue;
      links++;
      relations.push({clientRef:`participates-${index}-${links}`,sourceRef:ref,targetRef:'event-'+index,relation:{relationType:'participates_in',description:`Participant${participant.role?' ('+participant.role.slice(0,80)+')':''} named in a model-extracted event from this publication; requires evidence review.`,evidence:quoteEvidence(event.evidenceIds),metadata:{...sourceMetadata,basis:'source_supported_model_event'}}});
    }
  }
  for(const [index,connection] of connections.entries()){
    const sourceRef=recordRef.get(connection.sourceId),targetRef=recordRef.get(connection.targetId);
    if(!sourceRef||!targetRef||sourceRef===targetRef)continue;
    if(String(connection.polarity||'').toLowerCase()==='negative'||!['','asserted'].includes(String(connection.modality||'').toLowerCase()))continue;
    const normalized=normalizeWorldMemoryRelationType(connection.predicate);
    relations.push({clientRef:'link-'+index,sourceRef,targetRef,relation:{relationType:WORLD_MEMORY_RELATION_ONTOLOGY[normalized]?normalized:'linked_to',description:`${labels.get(connection.sourceId)} ${connection.predicate} ${labels.get(connection.targetId)} (as reported; unreviewed).`.slice(0,500),evidence:quoteEvidence(connection.evidenceIds),metadata:{...sourceMetadata,basis:'source_supported_model_claim',predicate:connection.predicate,claimRef:'claim-'+index}}});
  }
  // Causal links between projected events (connected analysis, 22 Nov 2026). Reader's analysis already
  // extracted them; without this they never reached Memory, so no event chain could show them. Each stays the
  // publication's claim: asserted when the article states it, inferred or disputed as the analysis marked it, a
  // hypothesis when the article predicts it. Counterfactuals say what did not happen and are left out.
  let causal=0;
  for(const [index,link] of summary.knowledge.causalLinks.entries()){
    const sourceRef=recordRef.get(link.causeEventId),targetRef=recordRef.get(link.effectEventId);
    if(!sourceRef?.startsWith('event-')||!targetRef?.startsWith('event-')||sourceRef===targetRef||causal>=8)continue;
    if(link.modality==='counterfactual'||!supportedQuotes(link.evidenceIds).length)continue;
    causal++;
    const epistemicStatus=link.modality==='predicted'?'hypothesized':link.status==='disputed'?'disputed':link.status==='inferred'?'inferred':'asserted';
    relations.push({clientRef:'causal-'+index,sourceRef,targetRef,relation:{relationType:'contributes_to',
      description:`${labels.get(link.causeEventId)} contributed to ${labels.get(link.effectEventId)} (as reported; unreviewed, not causal proof).`.slice(0,500),
      evidence:quoteEvidence(link.evidenceIds),epistemicStatus,
      metadata:{...sourceMetadata,basis:'source_supported_model_causal_claim',epistemicStatus,modality:link.modality,...(link.mechanism?{mechanism:link.mechanism}:{}),
        ...(link.alternativeCauses.length?{alternativeCauses:link.alternativeCauses}:{}),...(link.confounders.length?{confounders:link.confounders}:{})}}});
  }
  if(!objects.length)return {sourceId:source.sourceId,entities:0,reused:0,events:0,connections:0};
  memory.commitWorldMemoryPromotionBatch({ idempotencyKey: 'reader-entities:' + readerAnalysisHash([source.revisionId, objects, relations]), producerId: 'reader-entity-project', originSourceId: source.sourceId, objects, relations }, { clientSubmission: false });
  return { sourceId: source.sourceId, entities: entities.length, reused: entities.filter(item => item.anchored).length,events:events.length,connections:connections.length };
}
