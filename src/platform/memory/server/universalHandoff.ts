import type {WorldMemoryReadService} from './worldMemoryReadService';
import {verifySportsGraphSelection} from './sportsGraphRead';
import {readSportsGameTeams} from './sportsGameTeamsRead';
import {canonicalParentPinSchema, sameCanonicalSourceVersions} from '../../../shared/canonicalParentPins';
import { createHash, randomUUID } from 'node:crypto';
import type { Express, RequestHandler } from 'express';
import { intersectSourcePolicies, type SourcePolicy } from '../adapter/sourcePolicy';
import type { IntelRuntimeStore } from './intelRuntimeStore';
import { cloudModelMayRead } from './worldMemoryReadPolicySql';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import {
  canonicalApplicationId,
  universalHandoffRequestSchema,
  type ResolvedUniversalHandoff,
  type ResolvedUniversalHandoffItem,
  type UniversalHandoffDestination,
  type UniversalHandoffIntent,
  type UniversalHandoffRequest,
} from '../../../shared/universalHandoff';
import {
  analyticsOutputSourceId,
  isCalculationReceipt,
  isPinnedWorkflowOutput,
  parseAnalyticsOutputLaunch,
  type AnalyticsOutputLaunch,
} from '../../../shared/analyticsOutputLocator';
import { isNodeConstruct, parseNodeConstructLaunch } from '../../../shared/nodeConstructLocator';
import { sourceMetadataAnchor } from '../../../shared/worldMetadataAnchor';
import { articlePlaceResolution, isCurrentArticlePlace } from '../../../features/world-map/runtime/geographic-data/articlePlace';
import { researchOutputUrl } from '../../../shared/researchOutputUrl';
import { normalizePassageText } from '../../../shared/readerSource';

const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');

const fail = (status: number, error: string) => ({ ok: false as const, status, error });

const MODEL_BACKED_DESTINATIONS = new Set<UniversalHandoffDestination>(['intel-search', 'report-studio', 'predictions']);
const PREDICTION_STORY_ARTICLES = 12;
const PREDICTABLE_KINDS = new Set(['entity', 'event', 'location', 'place']);

function requiresModelEligibility(intent: UniversalHandoffIntent, destination: UniversalHandoffDestination): boolean {
  if (intent === 'refine') return true;
  if (intent === 'send' && MODEL_BACKED_DESTINATIONS.has(destination)) return true;
  return false;
}

function extractVerifiedCoordinate(
  objectMeta: Record<string, unknown>,
  sourceRows: Array<{ metadata?: Record<string, unknown> }>,
): { lat: number; lng: number; basis: 'recorded' | 'approximate' } | null {
  for (const candidate of [objectMeta, ...sourceRows.map((row) => row.metadata || {})]) {
    const anchor = sourceMetadataAnchor(candidate);
    if (anchor.coordinate) {
      return { lat: anchor.coordinate.lat, lng: anchor.coordinate.lng, basis: 'recorded' };
    }
    const place = isCurrentArticlePlace((candidate as any)?.articlePlace)
      ? articlePlaceResolution((candidate as any).articlePlace)
      : null;
    if (place) {
      return {
        lat: place.lat,
        lng: place.lng,
        basis: place.precision === 'region' ? 'approximate' : 'recorded',
      };
    }
  }
  return null;
}

/** Public source-app scopes may be provenance defaults. Private and empty
 * application grants remain authoritative wherever the source is reused. */
function handoffSourcePolicy(
  source: { sensitivity: string; policy: Record<string,unknown>; deskScope?: boolean },
  privateRecord: boolean,
): SourcePolicy {
  const { allowedApplications, ...policy } = source.policy as SourcePolicy;
  const ownPolicy = intersectSourcePolicies(policy, { sensitivity: source.sensitivity as SourcePolicy['sensitivity'] });
  if(source.deskScope) {
    ownPolicy.allowedApplications = Array.isArray(allowedApplications) && allowedApplications.every(id=>typeof id==='string') ? allowedApplications : [];
    return ownPolicy;
  }
  if (allowedApplications !== undefined && (ownPolicy.sensitivity === 'sensitive' || ownPolicy.sensitivity === 'restricted'
    || !allowedApplications.length || privateRecord)) ownPolicy.allowedApplications = allowedApplications;
  return ownPolicy;
}

// One synchronous resolution only. Repeated parents do not multiply the
// live receipt budget. Never verify just the newest fraction of a history.
function policyReader(store:IntelRuntimeStore){
  type Parent = ReturnType<IntelRuntimeStore['parentRecordPolicies']>[number];
  type Receipt = ReturnType<IntelRuntimeStore['parentSourcePolicies']>[number];
  const cache = new Map<string, Parent>();
  const exact = new Map<string, Receipt>();
  let remaining = 2000;
  function record(id: string) {
    const cached = cache.get(id);
    if (cached) return cached;
    if (cache.size >= 260) throw Object.assign(Error('Narrow this selection to 60 records and 200 parents.'), { statusCode: 422 });
    const [result] = store.parentRecordPolicies([id], { liveSourceBudget: remaining });
    if (result.live) remaining -= result.sources.length;
    cache.set(id, result);
    return result;
  }
  function receipts(ids: string[]) {
    const missing = ids.filter(id => !exact.has(id));
    if (exact.size + missing.length > 2000) {
      throw Object.assign(Error('Narrow this selection to 2,000 recorded source versions.'), { statusCode: 422 });
    }
    if (missing.length) {
      const current = store.parentSourcePolicies(missing);
      if (current.length !== missing.length || current.some((source, i) => source.sourceId !== missing[i])) return null;
      for (const source of current) exact.set(source.sourceId, source);
    }
    return ids.map(id => exact.get(id));
  }
  return Object.assign(record, { receipts });
}

type HandoffParent = {
  objectId?: unknown;
  revision?: unknown;
  sources?: Array<{ sourceId?: unknown; version?: unknown }>;
};

function currentHandoffParentPolicies(store: IntelRuntimeStore, raw: unknown, policy: ReturnType<typeof policyReader>, inspectHistory: boolean, charge?: (n: number) => void): SourcePolicy[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 2000) return null;
  const members = new Map<string, Set<string>>();
  const versions = new Map<string, string | undefined>();
  const policies: SourcePolicy[] = [];
  const queue: unknown[] = [...raw];
  for (let index = 0; index < queue.length; index++) {
    const parent = queue[index] as HandoffParent | null;
    if (!parent || typeof parent !== 'object' || Array.isArray(parent)) return null;
    const { objectId, revision, sources = [] } = parent;
    if (objectId !== undefined && (typeof objectId !== 'string' || !objectId.trim())) return null;
    if (!Array.isArray(sources) || sources.length > 2000) return null;
    if (!objectId && (revision !== undefined || !sources.length)) return null;

    if (typeof objectId === 'string') {
      // A record may be referenced along several paths with different pins.
      // Check every version, even if its policy was already collected.
      const current = policy(objectId);
      if (!current?.live || !current.sources.length) return null;
      // Analytics can compare a saved Workflow with newer presentation text.
      // Only its direct, fully pinned inputs have a changed-input indicator.
      // Never substitute a receipt or let this exception flow to another app.
      if (revision !== undefined && current.revision !== revision &&
          !(inspectHistory && index < raw.length && canonicalParentPinSchema.safeParse(parent).success)) return null;
      if (!members.has(objectId)) {
        if (members.size >= 200) return null;
        const object = store.getWorldMemoryObjectIdentity(objectId);
        if (!object) return null;
        charge?.(current.sources.length);
        members.set(objectId, new Set(current.sources.map(source => source.sourceId)));
        policies.push({ sensitivity: current.sensitivity },
          ...current.sources.map(source => handoffSourcePolicy(source, Boolean(object.metadata?.privateTurn))));
        const parents = object.metadata?.parentRecords;
        if (parents != null) {
          if (!Array.isArray(parents) || parents.length + queue.length > 2000) return null;
          queue.push(...parents);
        }
      }
    }
    for (const source of sources) {
      if (typeof source?.sourceId !== 'string' || !source.sourceId.trim()) return null;
      const { sourceId, version } = source;
      if (typeof objectId === 'string' && !members.get(objectId)?.has(sourceId)) return null;
      if (version !== undefined && (typeof version !== 'string' || !version)) return null;
      const previous = versions.get(sourceId);
      if (previous !== undefined && version !== undefined && previous !== version) return null;
      versions.set(sourceId, typeof version === 'string' ? version : previous);
      if (versions.size > 2000) return null;
    }
  }
  // A parent can stay live through a different receipt. Connector evidence
  // can also carry only a receipt, without a canonical object of its own.
  charge?.(versions.size);
  const exact = policy.receipts([...versions.keys()]);
  if (!exact) return null;
  for (const source of exact) {
    if (!source?.live) return null;
    const version = versions.get(source.sourceId);
    if (version !== undefined && version !== source.version) return null;
    policies.push(handoffSourcePolicy(source, false));
  }
  return policies;
}

// Use the same source floor for titles and full handoffs. A catalog row is
// only a candidate. Its text and payload are never needed to authorize it.
function handoffAdmission(
  store: IntelRuntimeStore,
  input: Pick<UniversalHandoffRequest, 'intent' | 'destination'>,
  policy: ReturnType<typeof policyReader>,
  nowMs: number,
  catalog?: { charge(count: number): void },
) {
  const targetApp = canonicalApplicationId(input.destination);
  const db = (store as any).db;
  const hasOriginalsTable = Boolean(
    db?.prepare?.("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_originals'")?.get(),
  );

  return (
    reqItem: UniversalHandoffRequest['records'][number],
    recordPolicy: ReturnType<typeof policy>,
    object = store.getWorldMemoryObject(reqItem.objectId),
  ) => {
    if (
      !object ||
      object.deletedAt ||
      object.quarantineStatus !== 'clear' ||
      object.reviewStatus === 'rejected' ||
      !recordPolicy?.live ||
      !recordPolicy.sources?.length
    ) {
      return fail(404, 'A selected record or its backing source was withdrawn, rejected, or revoked.');
    }
    if (reqItem.expectedRevision !== undefined && object.revision !== reqItem.expectedRevision) {
      return fail(409, `A selected record has a newer revision. Refresh your selection before sending.`);
    }

    if(reqItem.expectedSources&&!sameCanonicalSourceVersions(reqItem.expectedSources,recordPolicy.sources)){
      return fail(409, `The source versions for a selected record have changed. Prepare the selection again.`);
    }

    const meta = (object.metadata || {}) as Record<string, unknown>;

    // App records repeat the first ID as originalId. Count distinct attachments,
    // and verify any retained payload separately without exposing it in items.
    const list = meta.originalIds ?? [];
    const validId = (id: unknown): id is string =>
      typeof id === 'string' && id.length > 0 && id.length <= 180 && id === id.trim();
    if (!Array.isArray(list) || list.length > 32 || !list.every(validId) ||
      (meta.originalId != null && !validId(meta.originalId)) ||
      (meta.retainedPayloadOriginalId != null && !validId(meta.retainedPayloadOriginalId))) {
      return fail(409, 'The complete set of attached originals could not be verified.');
    }
    const originals = new Set<string>([...(validId(meta.originalId) ? [meta.originalId] : []), ...list]);
    if (originals.size > 32) return fail(409, 'This record has more than 32 attached originals. No files were omitted.');
    const originalIds = [...originals];
    if (validId(meta.retainedPayloadOriginalId)) originals.add(meta.retainedPayloadOriginalId);
    if (originals.size && !hasOriginalsTable) {
      return fail(409, 'Attached originals could not be verified in this workspace.');
    }
    if (originals.size && hasOriginalsTable) {
      for (const originalId of originals) {
        const origRow = db
          .prepare('SELECT metadata FROM workspace_originals WHERE id = ?')
          .get(originalId) as { metadata: string } | undefined;
        if (!origRow) {
          return fail(
            409,
            'An attached original file is unavailable. Restore the original before handing off this record.',
          );
        }
        const origMeta = JSON.parse(origRow.metadata || '{}');
        if (origMeta.trashedAt) {
          return fail(
            409,
            'An attached source file is in Trash. Restore the source file before handing off this record.',
          );
        }
      }
    }

    const inspectHistory = input.destination === 'analytics' && input.intent === 'open' && isPinnedWorkflowOutput(object);
    const inheritedPolicies = currentHandoffParentPolicies(store, meta.parentRecords, policy, inspectHistory, catalog?.charge);
    if (!inheritedPolicies) {
      return fail(409, `A parent of a selected record is unavailable or its access cannot be verified.`);
    }

    // Restricted records (e.g. restricted biometric assessments) cannot be exported/sent across features,
    // except opening in Unified Files for operator inspection.
    if (object.sensitivity === 'restricted' && !(input.intent === 'open' && input.destination === 'files')) {
      return fail(
        403,
        `A selected record has restricted sensitivity and cannot be handed off across features.`,
      );
    }

    // A title needs full metadata only from its exact automation owner.
    // All live support still contributes to the permission check.
    const selectedSources = catalog
      ? recordPolicy.sources.filter(s => s.sourceId === meta.originSourceId)
      : recordPolicy.sources;
    const fullSources = selectedSources
      .map((s) => ({
        summary: s,
        full: store.getWorldMemorySourceById(s.sourceId),
      }))
      .filter((entry) => entry.full && !entry.full.deletedAt && entry.full.quarantineStatus === 'clear');
    if (!fullSources.length) {
      return fail(404, `No live authorized source remains for a selected record.`);
    }

    const itemPolicy = intersectSourcePolicies(
      { sensitivity: object.sensitivity },
      ...(inspectHistory ? recordPolicy.sources : fullSources.map(entry => entry.summary))
        .map(source => handoffSourcePolicy(source, Boolean(meta.privateTurn))),
      ...inheritedPolicies,
    );
    if (itemPolicy.sensitivity === 'restricted' && !(input.intent === 'open' && input.destination === 'files')) {
      return fail(403, `A selected record inherits restricted source access and cannot be handed off across features.`);
    }
    if (itemPolicy.expiresAt && Date.parse(itemPolicy.expiresAt) <= nowMs) {
      return fail(410, `A selected record has expired under its source retention policy.`);
    }
    if (
      itemPolicy.allowedApplications !== undefined &&
      input.destination !== 'files' &&
      !itemPolicy.allowedApplications.includes(targetApp)
    ) {
      return fail(
        403,
        'This destination is outside the permissions of one or more selected sources.',
      );
    }
    if (requiresModelEligibility(input.intent, input.destination) && itemPolicy.modelProcessing === 'prohibited') {
      return fail(
        403,
        `Model processing is prohibited by source policy for a selected record. Use Open in to inspect without model processing.`,
      );
    }
    const workflow = inspectHistory;
    if (workflow) {
      // Check agreement with the retained owner after current parent
      // authorization. Projected locators alone cannot name another edition.
      const owner = fullSources.find(source => source.full?.id === meta.originSourceId)?.full;
      if (!owner || owner.sourceApp !== 'automation-artifacts' ||
          typeof meta.payloadNamespace !== 'string' || meta.payloadNamespace !== 'saved-file-' + owner.contentHash ||
          (meta.librarySourceRevision != null && meta.librarySourceRevision !== owner.contentHash) ||
          !sameWorkflowInputs(meta.parentRecords, owner.metadata.parentRecordPins) ||
          !store.hasPayloadManifest(owner.id, meta.payloadNamespace)) {
        return fail(409, 'The workflow receipt and saved original could not be verified.');
      }
    }
    return { ok: true as const, object, originalIds, meta, fullSources, itemPolicy, workflow };
  };
}

const workflowPins = canonicalParentPinSchema.array().min(1).max(200);
function sameWorkflowInputs(projected: unknown, recorded: unknown) {
  for (const list of [projected, recorded]) {
    if (!Array.isArray(list) || !list.length || list.length > 200) return false;
    let total = 0;
    for (const pin of list) {
      if (!Array.isArray(pin?.sources) || (total += pin.sources.length) > 2000) return false;
    }
  }
  const a = workflowPins.safeParse(projected), b = workflowPins.safeParse(recorded);
  if (!a.success || !b.success || a.data.length !== b.data.length) return false;
  const pins = new Map(b.data.map(pin => [pin.objectId, pin]));
  for (const input of a.data) {
    const exact = pins.get(input.objectId);
    if (!exact || exact.revision !== input.revision || !sameCanonicalSourceVersions(input.sources, exact.sources)) return false;
    pins.delete(input.objectId);
  }
  return !pins.size;
}

/** Synchronous, snapshot-local discovery only. Opening a row reauthorizes
 * its edition through the normal handoff. Never return a refused locator. */
export function analyticsWorkflowPage(store: IntelRuntimeStore, offset: number) {
  return store.withWorldMemoryReadSnapshot(() => {
    const { objects, hasMore } = store.listWorldMemoryObjects({
      subtypes: ['automation_artifact'], provenance: { apps: ['automation-artifacts'] },
      limit: 20, offset, includeRelations: false, includeTotal: false, policyProfile: 'operator-catalog',
    });
    const outputs: Array<{ objectId: string; revision: number; title: string; updatedAt: string }> = [];
    const policy = policyReader(store);
    // Limit repeated work on common ancestors as well as unique live
    // memberships. Up to 4,000 parent checks including historical links.
    let remaining = 4000;
    const admit = handoffAdmission(store, { destination: 'analytics', intent: 'open' }, policy, Date.now(), { charge(count) {
      remaining -= count;
      if (remaining < 0) throw Object.assign(Error('Continue on the next page.'), { statusCode: 422 });
    } });
    for (const [index, row] of objects.entries()) {
      if (!isPinnedWorkflowOutput(row)) continue;
      try {
        const result = admit({ objectId: row.id, expectedRevision: row.revision }, policy(row.id), row);
        if (result.ok && result.workflow) {
          outputs.push({ objectId: row.id, revision: row.revision, title: row.displayLabel, updatedAt: row.updatedAt });
        }
      } catch (error) {
        if ((error as { statusCode?: number })?.statusCode !== 422) throw error;
        // Retry this row with a full budget. An individually oversized
        // first row can never be authorized by v1 and must not loop forever.
        const advance = index || 1;
        return { outputs, nextOffset: advance < objects.length || hasMore ? offset + advance : null };
      }
    }
    return { outputs, nextOffset: hasMore && objects.length ? offset + objects.length : null };
  });
}

/** Server-authoritative resolution for universal Send to / Open in / Refine with.
 * Enforces canonical live status, revision matching, attached-original liveness,
 * parent-record lineage, sensitivity/export/application grants, and model-processing floors. */
export function resolveUniversalHandoff(
  store: IntelRuntimeStore,
  rawBody: unknown,
  nowMs = Date.now(),
): { ok: true; value: ResolvedUniversalHandoff } | { ok: false; status: number; error: string } {
  const parsed = universalHandoffRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail(400, parsed.error.issues[0]?.message || 'Invalid canonical handoff request.');
  }
  const input = parsed.data;
  // Expand canonical parents for reference-based outputs. The destination sees
  // the retained records and their sources under current access rules.
  const records = [...input.records];
  const policy=policyReader(store);
  if (['report-studio','intel-search','neural-map'].includes(input.destination) && input.intent !== 'open') {
    const seen = new Set(records.map(item=>item.objectId));
    for (let i=0;i<records.length;i++) {
      const object=store.getWorldMemoryObject(records[i].objectId);
      const originSourceId=object?.metadata?.originSourceId;
      const pinnedAutomation=object?.subtype==='automation_artifact'&&typeof originSourceId==='string'
        && Array.isArray(store.getWorldMemorySourceById(originSourceId)?.metadata.parentRecordPins);
      if(!pinnedAutomation && object?.subtype!=='evidence_bundle' && object?.metadata?.recordType!=='evidence_bundle')continue;
      const parents=object.metadata?.parentRecords;
      if(!Array.isArray(parents)||!parents.length){
        if(pinnedAutomation)return fail(409,'The saved automation inputs cannot be verified.');
        continue;
      }
      if(pinnedAutomation&&(parents.length>60||parents.some(parent=>typeof parent?.objectId!=='string'))){
        return fail(409,'The saved automation inputs cannot be verified.');
      }
      const pinnedParents=pinnedAutomation?parents.map(parent=>policy(parent.objectId)):[];
      for(const [index,parent] of parents.entries()) {
        if(pinnedAutomation){
          const pin=canonicalParentPinSchema.safeParse(parent);
          const current=pinnedParents[index];
          if(!pin.success || !current?.live || current.revision!==pin.data.revision || !sameCanonicalSourceVersions(pin.data.sources,current.sources)){
            return fail(409,'An automation input changed or was withdrawn. Open the saved selection in Unified Files or run the automation again.');
          }
        }
        if(typeof parent?.objectId!=='string'||seen.has(parent.objectId))continue;
        if(records.length>=60)return fail(422,'This bundle contains more than 60 records. Narrow the selection; no inputs were silently omitted.');
        seen.add(parent.objectId);
        records.push({objectId:parent.objectId,...(Number.isInteger(parent.revision)?{expectedRevision:parent.revision}:{})});
      }
    }
  }
  const admit = handoffAdmission(store, input, policy, nowMs);
  const parentPolicies=records.map(item=>policy(item.objectId));
  const policyInputs: Array<SourcePolicy | undefined> = [];
  const items: ResolvedUniversalHandoffItem[] = [];

  for (let index = 0; index < records.length; index++) {
    const admitted = admit(records[index], parentPolicies[index]);
    if (admitted.ok === false) return admitted;
    const { object, meta, originalIds, fullSources, itemPolicy, workflow: verifiedWorkflow } = admitted;
    policyInputs.push(itemPolicy);

    const detail = store.readMemoryRecord({ id: object.id });
    const textCorpus = [
      object.description || '',
      detail?.readerSource?.text || '',
      detail?.readerBody?.text || '',
      ...(detail?.chunks || []).map((chunk) => chunk.text || chunk.preview || ''),
    ]
      .filter(Boolean)
      .join('\n');
    const textRevision = sha256Hex(`${object.id}:${object.revision}:${textCorpus}`);

    let passage: ResolvedUniversalHandoffItem['passage'] = null;
    if (input.passage && input.passage.objectId === object.id) {
      const quote = normalizePassageText(input.passage.text);
      let matchedSourceId = fullSources[0].full!.id;
      let start = -1;
      for (const candidateText of [
        { src: detail?.selectedSource || matchedSourceId, body: detail?.readerSource?.text || '' },
        { src: detail?.selectedSource || matchedSourceId, body: detail?.readerBody?.text || '' },
        ...(detail?.chunks || []).map((chunk) => ({ src: chunk.sourceId || matchedSourceId, body: chunk.text || '' })),
        { src: matchedSourceId, body: object.description || '' },
      ]) {
        const idx = candidateText.body.indexOf(quote);
        if (idx >= 0) {
          matchedSourceId = candidateText.src;
          start = idx;
          break;
        }
      }
      if (start < 0) {
        return fail(422, `The selected passage does not match the retained source text of a selected record.`);
      }
      passage = { sourceId: matchedSourceId, text: quote, start, end: start + quote.length };
    }

    const primarySource = fullSources[0].full!;
    const primarySourceMeta = (primarySource.metadata || {}) as Record<string, unknown>;
    const location = extractVerifiedCoordinate(
      meta,
      fullSources.map((s) => ({ metadata: s.full!.metadata })),
    );

    const pubUrl =
      researchOutputUrl(
        primarySourceMeta.normalizedUrl ||
          primarySourceMeta.sourceUrl ||
          primarySourceMeta.url ||
          meta.sourceUrl ||
          detail?.selectedPublication?.metadata?.sourceUrl,
      ) || '';
    const publication = pubUrl
      ? {
          url: pubUrl,
          publisher: String(
            primarySourceMeta.publisherDisplayName ||
              primarySourceMeta.publisher ||
              meta.publisher ||
              detail?.selectedPublication?.metadata?.publisher ||
              '',
          ),
          publishedAt: String(primarySourceMeta.publishedAt || meta.publishedAt || ''),
          snippet: detail?.readerSource?.text || detail?.readerBody?.text || object.description || '',
        }
      : null;

    let analyticsOutput: AnalyticsOutputLaunch | null = null;
    if (isCalculationReceipt(object) && typeof meta.payloadNamespace === 'string') {
      const artifactId = String(primarySourceMeta.artifactId || primarySource.id.replace(/^wm_analytics_artifact_/, ''));
      const artifactRevision = String(primarySourceMeta.artifactRevision || '');
      analyticsOutput = parseAnalyticsOutputLaunch({
        recordId: object.id,
        sourceId: primarySource.id === analyticsOutputSourceId(artifactId) ? primarySource.id : '',
        namespace: meta.payloadNamespace,
        artifactId,
        artifactRevision,
      });
    }

    const analyticsSource =
      typeof meta.analyticsSourceId === 'string' && typeof meta.sourceRevision === 'string' && /^[a-f0-9]{64}$/.test(meta.sourceRevision)
        ? { sourceId: meta.analyticsSourceId, sourceRevision: meta.sourceRevision }
        : typeof primarySourceMeta.analyticsSourceId === 'string' &&
            typeof primarySourceMeta.originalContentHash === 'string' &&
            /^[a-f0-9]{64}$/.test(primarySourceMeta.originalContentHash)
          ? { sourceId: primarySourceMeta.analyticsSourceId, sourceRevision: primarySourceMeta.originalContentHash }
          : null;
    const nodeConstruct =
      isNodeConstruct(object) && typeof meta.payloadNamespace === 'string' && typeof meta.originSourceId === 'string'
        ? parseNodeConstructLaunch({
            recordId: object.id,
            sourceId: meta.originSourceId,
            namespace: meta.payloadNamespace,
            action: input.intent === 'refine' ? 'refine' : 'open',
          })
        : null;

    const marketSymbol =
      object.subtype === 'market_instrument' || typeof meta.symbol === 'string'
        ? String(meta.symbol || object.displayLabel).trim().slice(0, 24)
        : null;

    // Intel Search and Report Studio prepare generic prompt attachments. Keep
    // protected content in Memory so its tool read can apply the current model policy.
    const protectPrompt = (input.destination === 'intel-search' || input.destination === 'report-studio')
      && (itemPolicy.sensitivity !== 'public' || itemPolicy.modelProcessing !== 'allowed');
    // The name of a record that models may read is no secret from them; the draft would otherwise ask about "Retained Memory
    // record" (1 December 2026, a public news story). Its text still stays in Memory. A note or file kept "for local models"
    // is readable by cloud research unless it is private (owner, 3 Dec 2026; worldMemoryReadPolicySql), so its name shows too.
    const sensitivity = itemPolicy.sensitivity || object.sensitivity;
    const hideTitle = protectPrompt && (!cloudModelMayRead({ modelProcessing: itemPolicy.modelProcessing, sensitivity }) || !['public', 'internal'].includes(sensitivity));
    // Files inspection is not authority to publish a second copy. Expose
    // only compatible targets, and the exact selected market head to Tools.
    const fromTools=input.origin==='tools';
    const workflowTargets=fromTools?['report-studio','timeline','world-map','files'].filter(target=>
      itemPolicy.exportPolicy!=='prohibited'&&(!itemPolicy.allowedApplications||itemPolicy.allowedApplications.includes(target))):undefined;
    let marketEdition:ResolvedUniversalHandoffItem['marketEdition'];
    if(fromTools&&object.subtype==='market_workspace_snapshot'){
      const source=fullSources.find(entry=>entry.summary.sourceId===meta.marketHeadSourceId)?.summary;
      if(!source||source.version!==meta.marketHeadRevision||!source.deskScope||
        typeof source.generation!=='number'||!Number.isSafeInteger(source.generation)||!source.policyRevision||
        !store.marketSource(source.sourceId))
        return fail(409,'The Stock Desk observation changed or is unavailable. Refresh this workflow.');
      marketEdition={snapshotId:object.id,snapshotRevision:object.revision,sourceId:source.sourceId,
        sourceVersion:source.version,sourceGeneration:source.generation,policyRevision:source.policyRevision};
    }
    items.push({
      ...(workflowTargets?{workflowTargets}:{}),...(marketEdition?{marketEdition}:{}),
      objectId: object.id,
      revision: object.revision,
      kind: object.kind,
      subtype: object.subtype || null,
      title: hideTitle ? 'Retained Memory record' : object.displayLabel,
      ...(hideTitle ? {displayTitle: object.displayLabel} : {}),
      description: protectPrompt ? '' : object.description || '',
      ...(protectPrompt ? { promptReferenceOnly: true } : {
        evidenceText: textCorpus.slice(0, 12000),
        evidenceTruncated: textCorpus.length > 12000,
      }),
      sensitivity: itemPolicy.sensitivity || object.sensitivity,
      textRevision,
      sourceIds: fullSources.map((entry) => ({
        sourceId: entry.full!.id,
        version: entry.summary.version,
        sourceApp: entry.full!.sourceApp,
      })),
      originalIds,
      location: protectPrompt ? null : location,
      publication: protectPrompt ? null : publication,
      analyticsOutput,
      ...(verifiedWorkflow ? { analyticsWorkflow: {
        objectId: object.id, revision: object.revision,
        sources: fullSources.map(({ summary }) => ({ sourceId: summary.sourceId, version: summary.version })),
      } } : {}),
      analyticsSource,
      nodeConstruct,
      marketSymbol,
      passage: protectPrompt ? null : passage,
    });
  }

  // Destination capability & eligibility validation.
  if (input.destination === 'world-map') {
    const placedCount = items.filter((item) => item.location !== null).length;
    if (placedCount === 0) {
      return fail(
        422,
        'None of the selected records carry recorded geographic coordinates. World Map never guesses locations.',
      );
    }
  }
  if (input.destination === 'analytics') {
    if (items.length !== 1 || (!items[0].analyticsOutput && !items[0].analyticsSource && !items[0].analyticsWorkflow)) {
      return fail(422, 'Analytics opens one retained calculation, chart, source or versioned workflow output.');
    }
  }
  if (input.destination === 'reader') {
    if (items.length !== 1 || !items[0].publication?.url) {
      return fail(422, 'Article Reader opens a single publication record with a retained source URL.');
    }
  }
  if (input.destination === 'predictions') {
    // One subject, or the reports of one story: Predictions then offers who and what they name as the subject.
    const story = items.length <= PREDICTION_STORY_ARTICLES && items.every((item) => item.publication?.url);
    if (
      !story && (items.length !== 1 ||
      (!PREDICTABLE_KINDS.has(items[0].kind) && items[0].subtype !== 'market_instrument'))
    ) {
      return fail(422, `Predictions starts from one entity, event, place or reviewed market instrument, or from up to ${PREDICTION_STORY_ARTICLES} saved articles.`);
    }
  }
  if (input.destination === 'alco') {
    if (items.length !== 1 || !items[0].marketSymbol) {
      return fail(422, 'Stock Desk requires a single market instrument or symbol-linked record.');
    }
  }

  const floor = intersectSourcePolicies(...policyInputs);
  const placedCount = items.filter((item) => item.location !== null).length;

  return {
    ok: true,
    value: {
      version: 1,
      handoffId: randomUUID(),
      resolvedAt: new Date(nowMs).toISOString(),
      origin: input.origin,
      intent: input.intent,
      destination: input.destination,
      policyFloor: {
        sensitivity: floor.sensitivity || 'internal',
        retention: floor.retention || 'indefinite',
        exportPolicy: floor.exportPolicy || 'restricted',
        modelProcessing: floor.modelProcessing || 'local_only',
        ...(floor.allowedApplications ? { allowedApplications: floor.allowedApplications } : {}),
        ...(floor.expiresAt ? { expiresAt: floor.expiresAt } : {}),
      },
      items,
      placedCount,
      unplacedCount: items.length - placedCount,
    },
  };
}

export function registerUniversalHandoffRoutes(app: Express, read: RequestHandler, store: IntelRuntimeStore, reads: WorldMemoryReadService) {
  // A per-owner discriminator keeps batches from straddling restarts. The
  // stamp is a consistency check only. Never use it to grant access.
  const session = randomUUID();
  app.post('/api/world-memory/handoff', read, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (/^Bearer gek_v1\./i.test(req.get('authorization') || '')) {
        return void res.status(403).json({ error: 'Operator handoff authorization required.' });
      }
      if(req.body?.version===2&&req.body?.kind==='stock-section'){
        if(lifetime.signal.aborted)return;
        const result=await reads.stockGraphSelection(req.body,lifetime.signal).catch(()=>null);
        if(lifetime.signal.aborted)return;
        if(!result)return void res.status(409).json({ok:false,reason:'unavailable'});
        if(result.ok===false)return void res.status(result.reason==='access'?403:409).json(result);
        // The writer rechecks the current compact source, membership and graph
        // proof, without a provider call or opening any payload body.
        const current=store.inspectStockTrace({...req.body,stage:'verify',proofDigest:result.projection.proofDigest});
        if(current.ok===false)return void res.status(current.reason==='access'?403:409).json(current);
        return void res.json(current);
      }
      if(req.body?.version===2&&req.body?.kind==='sports-game-teams'){
        const result=await readSportsGameTeams(store,reads,req.body,lifetime.signal).catch(()=>null);
        if(lifetime.signal.aborted)return;
        if(!result)return void res.status(409).json({error:'Both participating teams could not be verified for this game.'});
        return void res.json(result);
      }
      if(req.body?.version===2&&req.body?.kind==='sports-section'){
        if(lifetime.signal.aborted)return;
        const value=await reads.sportsGraphSelection(req.body,lifetime.signal).catch(()=>null);
        if(lifetime.signal.aborted)return;
        if(!value)return void res.status(409).json({error:'The selected Sports evidence changed or is unavailable.'});
        try{verifySportsGraphSelection(store,req.body);}catch{return void res.status(409).json({error:'The selected Sports evidence changed.'});}
        return void res.json(value);
      }
      if(req.body?.version===2){
        let firstProof:string|undefined;
        for(let attempt=0;attempt<2;attempt++){
          if(lifetime.signal.aborted)return;
          const stamp=store.graphReadStamp();
          const selection=await reads.graphSelection(req.body,lifetime.signal).catch(()=>null);
          if(lifetime.signal.aborted)return;
          if(!selection)return void res.status(503).json({error:'Unable to verify this selection.'});
          if(selection.ok===false)return void res.status(selection.status).json({error:selection.error});
          const graph=selection.value;
          if(graph.expiresAt&&!(Date.parse(graph.expiresAt)>Date.now()))
            return void res.status(409).json({error:'This selection expired.'});
          if(firstProof&&firstProof!==graph.proofDigest)break;
          if(stamp===store.graphReadStamp()&&graph.graphRevision===store.getWorldMemoryGraphRevision())
            return void res.json(graph);
          // A busy owner is allowed one retry, never a replacement selection.
          firstProof=graph.proofDigest;
        }
        return void res.status(409).json({error:'This selection changed. Check it again.'});
      }
      const table = req.get('X-Graph-Check') === 'table-v1' && req.body?.origin==='neural-map'
        && req.body?.intent==='open' && req.body?.destination==='neural-map';
      const before=table?store.graphReadStamp():undefined;
      const result = resolveUniversalHandoff(store, req.body);
      if (result.ok === false) {
        const failure = result as { ok: false; status: number; error: string };
        return void res.status(failure.status).json({ error: failure.error });
      }
      if(table && before){
        if(before!==store.graphReadStamp())return void res.status(409).json({error:'The selection changed during review.'});
        const batchVersion=createHash('sha256').update(session).update(before).digest('hex');
        const {items,policyFloor}=result.value;
        return void res.json({batchVersion,policyFloor,items:items.map(({objectId,revision})=>({objectId,revision}))});
      }
      res.json(result.value);
    } catch (error) {
      if (!lifetime.signal.aborted) {
        const code=(error as {statusCode?:number})?.statusCode;
        res.status(code===422||code===410||code===409||code===403?code:500).json({ error: error instanceof Error ? error.message : 'Handoff could not be resolved.' });
      }
    } finally {
      lifetime.dispose();
    }
  });
}
