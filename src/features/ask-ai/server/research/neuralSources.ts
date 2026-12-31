import { mapProducerGrant } from '../../../../shared/situationUse';
import { coverageOf } from '../../../../shared/questionCoverage';
import { serverUnifiedMemorySearch } from '../../../../platform/memory/server/search/unifiedMemorySearch';
import { z } from "zod";
import type { IntelRuntimeStore } from "../../../../platform/memory/server/intelRuntimeStore";
import type { NeuralResearchScope } from "../../../../shared/neuralResearch";
import type { MapSituationPin } from '../../../../shared/mapResearch';
import { cloudModelMayRead, type MemoryModelAudience } from '../../../../platform/memory/server/worldMemoryReadPolicySql';
import { memoryCursorSchema, memoryOffsetSchema } from '../../../../shared/memoryPaging';
import { stableHash } from '../../../../utils/stableHash';
import { OWN_RECORD_TYPES } from '../../../../shared/memoryRecordContracts';
import {relationSupportMetadata} from '../../../unified-memory/runtime/relationSupportMetadata';

const cursorRecord = z.object({ version: z.literal(1), binding: z.string(), revision: z.number().int().nonnegative(),
  after: z.object({ updatedAt: z.string().min(1).max(80), displayLabel: z.string().max(4096), id: z.string().min(1).max(256) }).strict(),
}).strict();
export class MemoryCursorError extends Error {
  constructor(message: string, readonly status: 400 | 409 = 400) { super(message); }
}

export const neuralSearchSchema = z
  .object({
    query: z.string().trim().min(2).max(200).optional(),
    offset: memoryOffsetSchema.optional(),
    cursor: memoryCursorSchema.optional(),
    /** The person's words that ask for their own work; checked by the host (ownRecordGate.ts). */
    ownWork: z.string().trim().min(2).max(200).optional(),
  })
  .strict().refine(value => !value.cursor || !value.offset, 'Choose cursor or offset paging, not both.');
export const neuralReadSchema = z
  .object({ id: z.string().min(1).max(256), textOffset: memoryOffsetSchema.optional(), ownWork: z.string().trim().min(2).max(200).optional() })
  .strict();
export class NeuralResearchSources {
  constructor(
    private readonly store: Pick<
      IntelRuntimeStore,
      "listWorldMemoryObjects" | "withWorldMemoryReadSnapshot"
    > & Partial<Pick<IntelRuntimeStore, "readAnalysisChain" | "ownRecordIds" | "knownInPublic" | "parentRecordPolicies">>,
    private readonly meaning: typeof serverUnifiedMemorySearch = serverUnifiedMemorySearch,
    private readonly modelAudience?:MemoryModelAudience,
  ) {}
  // The store is shared by simultaneous turns. Never mutate its active audience.
  forAudience(app:MemoryModelAudience){return new NeuralResearchSources(this.store,this.meaning,app);}
  /** First-page meaning matches from the Unified Memory embedding space, policy- and
   * scope-filtered like the catalog. Skipped for record-pinned scopes (objectIds) and
   * when the owner has meaning search off. Never replaces keyword paging. */
  async meaningMatches(query: string | undefined, scope: NeuralResearchScope, exclude: Set<string>, signal?: AbortSignal, limit = 6) {
    if (!query?.trim() || scope.objectIds !== undefined || scope.sourceIds?.length === 0 || scope.provenance?.apps?.length === 0 || signal?.aborted) return [];
    try {
      const result = await this.meaning({ query, mode: 'meaning', limit: limit + exclude.size, sourceIds: scope.sourceIds, provenance: scope.provenance, policyProfile: 'investigative', modelUse: 'cloud', modelAudience:this.modelAudience }, signal);
      if (!result || result.lanes.meaning !== 'used') return [];
      return result.hits.filter(hit => hit.lanes.includes('meaning')).map(hit => hit.object).filter(object => !exclude.has(object.id)).slice(0, limit);
    } catch { return []; }
  }
  /** Re-read semantic candidates after async search. The model only sees this scoped projection. */
  candidates(ids: string[], scope: NeuralResearchScope) {
    const objectIds = [...new Set(ids)].filter(id => !scope.objectIds || scope.objectIds.includes(id));
    if (!objectIds.length || scope.sourceIds?.length === 0 || scope.provenance?.apps?.length === 0) return null;
    const page = this.store.listWorldMemoryObjects({ objectIds, sourceIds: scope.sourceIds, provenance: scope.provenance,
      limit: objectIds.length, compactMetadata: true, includeTotal: false, includeRelations: false,
      policyProfile: 'investigative', modelUse: 'cloud', modelAudience:this.modelAudience });
    const byId = new Map(page.objects.map(object => [object.id, object]));
    return { graphRevision: page.graphRevision, objects: objectIds.flatMap(id => byId.has(id) ? [byId.get(id)!] : []) };
  }
  search(
    query: string | undefined,
    offset: number,
    scope: NeuralResearchScope,
    cursor?: string,
    withoutOwn = false,
  ) {
    const binding = stableHash({ modelAudience:this.modelAudience||null, ...(withoutOwn ? { withoutOwn } : {}), query: query || null, sourceIds: scope.sourceIds?.slice().sort() ?? null,...(scope.objectIds?{objectIds:[...new Set(scope.objectIds)].sort()}:{}), provenance:scope.provenance||null, policy: 'investigative' });
    let continuation: z.infer<typeof cursorRecord> | undefined;
    if (cursor) {
      try { continuation = cursorRecord.parse(JSON.parse(Buffer.from(memoryCursorSchema.parse(cursor), 'base64url').toString('utf8'))); }
      catch { throw new MemoryCursorError('Invalid memory cursor. Start a new focused search.'); }
      if (offset || continuation.binding !== binding) throw new MemoryCursorError('Memory cursor belongs to another query or scope. Start a new search.');
    }
    const page = this.store.listWorldMemoryObjects({
      query,
      offset,
      ...(continuation ? { after: continuation.after } : {}),
      sourceIds: scope.sourceIds,
      provenance: scope.provenance,
      objectIds:scope.objectIds,
      ...(withoutOwn ? { withoutSubtypes: OWN_RECORD_TYPES } : {}),
      limit: 12,
      compactMetadata: true,
      includeTotal: false,
      policyProfile: "investigative",
      modelUse: "cloud", modelAudience:this.modelAudience,
    });
    if (continuation && continuation.revision !== page.graphRevision) throw new MemoryCursorError('Unified Memory changed between pages. Restart the focused search; do not combine revisions as one snapshot.', 409);
    const last = page.objects.at(-1);
    const nextCursor = page.hasMore && last ? Buffer.from(JSON.stringify(cursorRecord.parse({ version: 1, binding, revision: page.graphRevision,
      after: { updatedAt: last.updatedAt, displayLabel: last.displayLabel, id: last.id },
    }))).toString('base64url') : null;
    return { ...page, nextCursor };
  }
  /** The person's own records that match a search (at most 12), for the gate that decides whether this turn may use them
   * (ownRecordGate.ts). Whole words only: one full-text read. */
  ownMatches(query: string | undefined, scope: NeuralResearchScope) {
    if (!query?.trim()) return [];
    return this.store.listWorldMemoryObjects({ query, limit: 12, subtypes: [...OWN_RECORD_TYPES], sourceIds: scope.sourceIds, provenance: scope.provenance, objectIds: scope.objectIds,
      compactMetadata: true, policyProfile: 'investigative', modelUse: 'cloud', modelAudience:this.modelAudience }).objects;
  }
  ownIds(ids: string[]) { return this.store.ownRecordIds?.(ids) || new Set<string>(); }
  knownInPublic(word: string) { return this.store.knownInPublic?.(word) ?? true; }
  /** How many saved records match the words of a search and are kept to models on this Mac (F-066). A number only: neither
   * their titles nor their text leave for a cloud model. The person is told, and can change it where the record is saved. */
  keptToLocalModels(query: string | undefined, seen: readonly { id: string }[], scope: NeuralResearchScope = {}): number {
    if (!query?.trim() || scope.objectIds?.length === 0 || scope.sourceIds?.length === 0 || scope.provenance?.apps?.length === 0) return 0;
    const eligible = new Set(seen.map((object) => object.id));
    try {
      const local = this.store.listWorldMemoryObjects({ query, sourceIds: scope.sourceIds, objectIds: scope.objectIds, provenance: scope.provenance, limit: 12, compactMetadata: true, includeTotal: false, wordStarts: true, policyProfile: 'investigative', modelUse: 'local', modelAudience:this.modelAudience }).objects;
      const open = new Set(this.store.listWorldMemoryObjects({ sourceIds: scope.sourceIds, provenance: scope.provenance, objectIds: local.map((object) => object.id), limit: Math.max(1, local.length), compactMetadata: true, includeTotal: false, policyProfile: 'investigative', modelUse: 'cloud', modelAudience:this.modelAudience }).objects.map((object) => object.id));
      return local.filter((object) => !eligible.has(object.id) && !open.has(object.id) && coverageOf(`${object.displayLabel} ${object.description || ''}`, query).share >= 0.5).length;
    } catch { return 0; }
  }
  readSelection(objectIds: string[]) {
    return this.store.listWorldMemoryObjects({objectIds,limit:objectIds.length,compactMetadata:true,
      includeTotal:false,policyProfile:'investigative',modelUse:'cloud', modelAudience:this.modelAudience}).objects;
  }
  /** One policy-filtered projection and its live source version, in the same read snapshot.
   * No graph neighbors, saved camera URLs, verified article bodies or structured payload reads. */
  readMapSituation(pin: MapSituationPin) {
    return this.store.withWorldMemoryReadSnapshot(() => {
      const page = this.store.listWorldMemoryObjects({
        objectIds: [pin.objectId], sourceIds: [pin.sourceId], limit: 1, includeTotal: false,
        includeRelations: false, policyProfile: 'investigative', modelUse: 'cloud', modelAudience:this.modelAudience,
      });
      const object = page.objects[0], meta = object?.metadata;
      if (!object || object.id !== pin.objectId || object.canonicalKey !== 'source-record:' + pin.sourceId
        || object.subtype !== 'app_snapshot' || meta?.sourceApp !== 'world-map-views' || meta.sourceKind !== 'app_data'
        || meta.originSourceId !== pin.sourceId || meta.librarySourceRevision !== pin.version
        || meta.payloadNamespace !== 'saved-file-' + pin.version || !Array.isArray(meta.labels) || !meta.labels.includes('Situation')
        || !object.description?.startsWith('Situation "')) return null;
      const parent = this.store.parentRecordPolicies?.([pin.objectId])[0];
      if (!parent?.live || parent.objectId !== pin.objectId || parent.revision !== object.revision || parent.sources.length !== 1) return null;
      const [source] = parent.sources;
      const { allowedApplications, modelProcessing } = source.policy;
      // The adapter defaults an internal saved view to its producer ID. Private records
      // need the actual destination grant; an empty or unrelated grant never qualifies.
      const producerDefault = mapProducerGrant(allowedApplications, source.sensitivity, object.sensitivity);
      if (source.sourceId !== pin.sourceId || source.version !== pin.version
        || !Array.isArray(allowedApplications) || (!producerDefault && !allowedApplications.includes('world-map'))
        || typeof modelProcessing !== 'string' || !['local_only', 'allowed'].includes(modelProcessing)
        || !cloudModelMayRead({ sensitivity: source.sensitivity, modelProcessing })) return null;
      return { object, graphRevision: page.graphRevision };
    });
  }
  /** A saved event chain rechecked now: how many steps a later source change touched, in
   * short words. Read only; accepted findings and the saved chain are never rewritten. */
  chainReview(object: { canonicalKey?: string; metadata?: Record<string, unknown> }) {
    const key = String(object.canonicalKey || ''), prefix = 'source-record:wm_app_data_analysis-chains_';
    if (!key.startsWith(prefix) || !this.store.readAnalysisChain) return null;
    let read: ReturnType<IntelRuntimeStore['readAnalysisChain']>;
    try { read = this.store.readAnalysisChain(key.slice(prefix.length)); } catch { return null; }
    if (!read || read.status !== 'available') return read ? { status: 'withdrawn' as const } : null;
    const label = new Map(read.bundle.nodes.map(node => [node.id, node.label]));
    const changed = read.steps.filter(step => step.needsReview).slice(0, 6).map(step => {
      const edge = read.bundle.edges.find(item => item.id === step.edgeId)!;
      return { step: `${label.get(edge.from)} -> ${label.get(edge.to)}`, changes: step.changes.map(change => change.kind) };
    });
    return { status: 'available' as const, savedAt: read.bundle.frozenAt, steps: read.summary.steps, needsReview: read.summary.needsReview, unchanged: read.summary.unchanged, newSteps: read.summary.newSteps, changed };
  }
  read(id: string, scope: NeuralResearchScope) {
    if(scope.objectIds&&!scope.objectIds.includes(id))return null;
    return this.store.withWorldMemoryReadSnapshot(() => {
      const page = this.store.listWorldMemoryObjects({
        objectIds: [id],
        sourceIds: scope.sourceIds,
      provenance: scope.provenance,
        limit: 1,
        includeRelations: true,
        relationLimit: 41,
        compactMetadata: true,
        includeTotal: false,
        policyProfile: "investigative",
      modelUse: "cloud", modelAudience:this.modelAudience,
      });
      const object = page.objects[0];
      if (!object) return null;
      // Peers also pass policy + source filters. Never expand unrestricted IDs.
      const ids = [
        ...new Set<string>(
          page.relations.flatMap((edge) => [
            String(edge.sourceObjectId),
            String(edge.targetObjectId),
          ]),
        ),
      ];
      const peers = this.store.listWorldMemoryObjects({
        objectIds: scope.objectIds?ids.filter(id=>scope.objectIds!.includes(id)):ids,
        sourceIds: scope.sourceIds,
      provenance: scope.provenance,
        limit: 100,
        compactMetadata: true,
        includeTotal: false,
        policyProfile: "investigative",
      modelUse: "cloud", modelAudience:this.modelAudience,
      }).objects;
      const allowed = new Set(peers.map((peer) => peer.id));
      return {
        object,
        peers,
        relations: page.relations
          .slice(0, 40)
          .filter(
            (edge) =>
              allowed.has(edge.sourceObjectId) &&
              allowed.has(edge.targetObjectId),
          ).map(edge=>{
            const score=relationSupportMetadata(edge).confidence;
            return {...edge,assessment:{state:score===undefined?'unassessed':'supplied',...(score===undefined?{}:{suppliedScore:score}),calibratedProbability:false}};
          }),
        confidenceInterpretation:'Stored graph confidence can be a compatibility weight. Use the explicit assessment state; neither a layout weight nor an uncalibrated score establishes factual certainty.',
        truncated: page.relations.length > 40,
        graphRevision: page.graphRevision,
      };
    });
  }
}
