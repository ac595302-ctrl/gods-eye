import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { classifyReportedAffiliations } from '../../../../platform/memory/server/hierarchy/hierarchyWrite';
import { findAnchoredEntity } from '../../../../platform/memory/server/identity/entityIdentity';
import type { WorldMemoryPromotionBatchRequest } from '../../../../types/worldMemory';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { stagingBatchResult, STAGING_RESULT_COLUMNS, type StagingBatchRow } from '../../../../platform/memory/server/storage/stagingBatchPayloads';
import { coldJson, packNewsReceipt } from '../../../../platform/memory/server/storage/coldJson';
import { actorResultColumns } from '../../../../platform/memory/server/storage/newsReceiptColumns';

/** An actor projection's result as text, whether it is kept as text or packed (coldJson.ts). */
const actorResult = (db: Database.Database, value: unknown) => coldJson(db).text(value) ?? '{}';
/** The resolver coverage of a stored result: its own column (migration 74), or, on a row written before that column, the
 * version inside its JSON. A packed row always has the column. SQL form: COVERAGE_SQL. */
const storedCoverage = (db: Database.Database, row: { coverage_version?: number | null; result_json: unknown }) =>
    row.coverage_version ?? Number(JSON.parse(actorResult(db, row.result_json)).coverageVersion ?? 0);
const COVERAGE_SQL = "coalesce(actor.coverage_version,CASE WHEN typeof(actor.result_json)='text' THEN json_extract(actor.result_json,'$.coverageVersion') END,0)";
import { actorAliasCandidates, extractNewsActorMentions, inDocumentSurnameMentions, NEWS_ACTOR_POLICY, NEWS_ACTOR_COVERAGE, type ActorIdentity, type ActorMention } from './newsActorMentions';
import { applyExplicitActorRoles, extractActorRoles, normalizedRole } from './newsActorRoles';
import { applyRecurringActorContexts } from './newsActorRecurrence';
export type NewsActorProjectionResult = {
    policy: string;
    coverageVersion?: number;
    projectionId: string;
    status: 'completed' | 'needs-review' | 'unavailable';
    resolved: number;
    pending: number;
    batchId?: string;
    replayed: boolean;
    mentions: ActorMention[];
    roleLinks?: { relationId: string }[];
    links?: {
        objectId: string;
        relationId: string;
    }[];
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function projectNewsActors(db: Database.Database, store: IntelRuntimeStore, projectionId: string, options: {
    dryRun?: boolean;
    retryReview?: boolean;
    forceReconcile?: boolean;
} = {}): NewsActorProjectionResult {
    // The receipt first: an article that comes again with a feed is done after this check, without a read of its text,
    // history and stories.
    const receipt = db.prepare('SELECT status,world_memory_source_id worldMemorySourceId,promotion_batch_id promotionBatchId FROM intel_news_memory_projections WHERE id=?').get(projectionId) as { status: string; worldMemorySourceId: string | null; promotionBatchId: string | null } | undefined;
    const empty = { policy: NEWS_ACTOR_POLICY, projectionId, status: 'unavailable' as const, resolved: 0, pending: 0, replayed: false, mentions: [] };
    if (receipt?.status !== 'projected' || !receipt.worldMemorySourceId || !receipt.promotionBatchId)
        return empty;
    const source = store.getWorldMemorySourceById(receipt.worldMemorySourceId);
    if (!source || source.deletedAt || source.quarantineStatus !== 'clear' || !['public', 'internal'].includes(source.sensitivity))
        return empty;
    const existing = db.prepare('SELECT * FROM intel_news_actor_projections WHERE projection_id=? AND policy=?').get(projectionId, NEWS_ACTOR_POLICY) as any;
    const existingLinksEligible = !existing || (JSON.parse(actorResult(db, existing.result_json)).links || []).every((link: {
        objectId: string;
    }) => { const target = store.getWorldMemoryObjectIdentity(link.objectId); return target && target.reviewStatus !== 'rejected' && target.quarantineStatus === 'clear' && ['public', 'internal'].includes(target.sensitivity); });
    if (existing && storedCoverage(db, existing) === NEWS_ACTOR_COVERAGE && existingLinksEligible && !options.dryRun && !options.forceReconcile && !(options.retryReview && existing.status === 'needs-review'))
        return { ...JSON.parse(actorResult(db, existing.result_json)), replayed: true };
    const detail = store.getCanonicalNewsProjectionDetail(projectionId);
    if (!detail)
        return empty;
    const revision = detail.item.revision, phrases = actorAliasCandidates(revision), approved: ActorIdentity[] = [];
    if (phrases.length) {
        // The approved names first, from their index alone; then the records they stand for, one by one.
        const rows = db.prepare(`WITH named(id) AS MATERIALIZED (SELECT DISTINCT a.object_id FROM intel_world_memory_identity_anchors a INDEXED BY idx_memory_identity_anchor_lookup
    WHERE a.scheme='approved_alias' AND a.value IN (${phrases.map(() => '?').join(',')})) SELECT o.* FROM named CROSS JOIN intel_world_memory_objects o ON o.id=named.id WHERE o.kind='entity' AND o.subtype IN ('person','organization','company')
    AND o.sensitivity IN ('public','internal') AND o.deleted_at IS NULL AND o.review_status!='rejected' AND o.quarantine_status='clear' AND coalesce(o.project_id,'')=? AND coalesce(o.dataset_id,'')=? LIMIT 33`).all(...phrases, source.projectId || '', source.datasetId || '') as any[];
        if (rows.length <= 32)
            for (const row of rows)
                approved.push({ key: 'object:' + row.id, objectId: row.id, label: row.display_label, subtype: row.subtype, identifiers: JSON.parse(row.identifiers_json), aliases: db.prepare("SELECT value FROM intel_world_memory_identity_anchors WHERE object_id=? AND scheme='approved_alias' LIMIT 32").all(row.id).map((alias: any) => alias.value), basis: 'operator_approved_alias' });
    }
    const extracted = extractNewsActorMentions(revision, approved);
    const roleEvidence = extractActorRoles(revision);
    applyExplicitActorRoles(revision, extracted, roleEvidence);
    const reopen = applyRecurringActorContexts(db, revision, extracted, roleEvidence, source, projectionId);
    // A coverage upgrade may tighten a span (e.g. remove a title from the
    // displayed name). Never silently discard a review of the earlier span.
    if (existing) {
        const prior = JSON.parse(actorResult(db, existing.result_json)).mentions as ActorMention[] | undefined;
        const reviewed = new Set((db.prepare('SELECT DISTINCT mention_key FROM intel_news_actor_review_decisions WHERE projection_id=? AND policy=?').all(projectionId, NEWS_ACTOR_POLICY) as { mention_key: string }[]).map(row => row.mention_key));
        for (const mention of prior || []) {
            if (!mention.key || !reviewed.has(mention.key) || extracted.mentions.some(current => digest([current.field, current.start, current.end, current.rawText]) === mention.key)) continue;
            extracted.mentions = extracted.mentions.filter(current => current.field !== mention.field || current.start >= mention.end || current.end <= mention.start);
            extracted.mentions.push(mention);
        }
    }
    const decisionVersions: string[] = [];
    // A curated reference and an approved alias for that same reference are one candidate.
    for (const mention of extracted.mentions) {
        if (mention.status !== 'review' || mention.reason !== 'Multiple identity candidates for this mention.')
            continue;
        const matches = extracted.mentions.filter(other => other.field === mention.field && other.start === mention.start && other.end === mention.end);
        const identities = matches.map(match => extracted.actors.find(actor => actor.key === match.actorKey)!);
        const qids = new Set(identities.map(actor => actor.identifiers.wikidata).filter(Boolean));
        if (qids.size === 1 && identities.every(actor => actor.identifiers.wikidata === [...qids][0])) {
            mention.status = 'resolved';
            mention.reason = mention.basis;
        }
    }
    const applyDecision = (mention: ActorMention) => {
        mention.key = digest([mention.field, mention.start, mention.end, mention.rawText]);
        const decision = db.prepare('SELECT * FROM intel_news_actor_review_decisions WHERE projection_id=? AND policy=? AND mention_key=? ORDER BY rowid DESC LIMIT 1').get(projectionId, NEWS_ACTOR_POLICY, mention.key) as any;
        if (!decision)
            return;
        decisionVersions.push(decision.id);
        if (decision.decision === 'reject') {
            mention.status = 'rejected';
            mention.reason = 'Operator excluded this source mention.';
            return;
        }
        const object = decision.object_id ? store.getWorldMemoryObjectIdentity(decision.object_id) : null;
        if (!object || object.kind !== 'entity' || !['person', 'organization', 'company'].includes(object.subtype || '') || !['public', 'internal'].includes(object.sensitivity) || object.reviewStatus === 'rejected' || object.quarantineStatus !== 'clear' || (object.projectId || '') !== (source.projectId || '') || (object.datasetId || '') !== (source.datasetId || '')) {
            mention.status = 'review';
            mention.reason = 'The reviewed target is no longer eligible.';
            return;
        }
        const actor: ActorIdentity = { key: 'review-object:' + object.id, objectId: object.id, label: object.displayLabel, subtype: object.subtype as ActorIdentity['subtype'], aliases: [], identifiers: object.identifiers, basis: 'operator_reviewed_mention' };
        if (!extracted.actors.some(candidate => candidate.key === actor.key))
            extracted.actors.push(actor);
        mention.actorKey = actor.key;
        mention.label = actor.label;
        mention.subtype = actor.subtype;
        mention.status = 'resolved';
        mention.basis = 'operator_reviewed_mention';
        mention.reason = decision.reason;
    };
    for (const mention of extracted.mentions)
        applyDecision(mention);
    // Bare surnames of people named in full and resolved above (including reviewed
    // names). Their own decisions apply too, so an operator can exclude one occurrence.
    for (const mention of inDocumentSurnameMentions(revision, extracted.mentions, extracted.actors)) {
        extracted.mentions.push(mention);
        applyDecision(mention);
    }
    const seenMentions = new Set<string>();
    extracted.mentions = extracted.mentions.filter(mention => { if (seenMentions.has(mention.key!))
        return false; seenMentions.add(mention.key!); return true; });
    const actorKeys = [...new Set(extracted.mentions.filter(mention => mention.status === 'resolved').map(mention => mention.actorKey))].slice(0, 16);
    for (const mention of extracted.mentions)
        if (mention.status === 'resolved' && !actorKeys.includes(mention.actorKey)) {
            mention.status = 'review';
            mention.reason = 'The bounded actor budget was reached; review this source separately.';
        }
    const candidates = actorKeys.map(key => extracted.actors.find(actor => actor.key === key)!).filter(actor => {
        const scope = digest([source.projectId || '', source.datasetId || '']).slice(0, 16);
        const canonicalKey = 'news-actor:' + digest([actor.key, scope]);
        const anchored = actor.objectId ? store.getWorldMemoryObjectIdentity(actor.objectId) : findAnchoredEntity(db, { kind: 'entity', subtype: actor.subtype, displayLabel: actor.label, identifiers: actor.identifiers, projectId: source.projectId, datasetId: source.datasetId });
        const existingActor = anchored ? ('id' in anchored ? store.getWorldMemoryObjectIdentity(anchored.id) : null) : null;
        const prior = db.prepare('SELECT deleted_at,review_status,quarantine_status,sensitivity FROM intel_world_memory_objects WHERE canonical_key=?').get(canonicalKey) as any;
        if ((prior && (prior.deleted_at || prior.review_status === 'rejected' || prior.quarantine_status !== 'clear' || !['public', 'internal'].includes(prior.sensitivity))) || (existingActor && (existingActor.canonicalKey.startsWith('operator-entity:') || !['public', 'internal'].includes(existingActor.sensitivity)))) {
            for (const mention of extracted.mentions)
                if (mention.actorKey === actor.key && mention.status === 'resolved') {
                    mention.status = 'review';
                    mention.reason = 'The canonical target is not eligible for this source scope.';
                }
            return false;
        }
        if (existingActor)
            actor.objectId = existingActor.id;
        return true;
    });
    const unique = new Map<string, ActorIdentity>();
    for (const candidate of candidates) {
        const key = candidate.identifiers.wikidata ? 'wikidata:' + candidate.identifiers.wikidata : candidate.objectId || candidate.key;
        const prior = unique.get(key);
        if (!prior || candidate.objectId)
            unique.set(key, candidate);
    }
    const accepted = [...unique.values()];
    for (const candidate of candidates) {
        const representative = accepted.find(actor => actor === candidate || (actor.identifiers.wikidata && actor.identifiers.wikidata === candidate.identifiers.wikidata));
        if (representative && representative !== candidate)
            for (const mention of extracted.mentions)
                if (mention.actorKey === candidate.key)
                    mention.actorKey = representative.key;
    }
    const result: NewsActorProjectionResult = { policy: NEWS_ACTOR_POLICY, coverageVersion: NEWS_ACTOR_COVERAGE, projectionId, status: extracted.mentions.some(mention => mention.status === 'review') ? 'needs-review' : 'completed', resolved: accepted.length, pending: extracted.mentions.filter(mention => mention.status === 'review').length, replayed: false, mentions: extracted.mentions };
    if (options.dryRun)
        return result;
    const originalBatch = db.prepare(`SELECT ${STAGING_RESULT_COLUMNS} FROM intel_world_memory_staging_batches WHERE id=? AND status='completed'`).get(receipt.promotionBatchId) as StagingBatchRow | undefined;
    const articleId = JSON.parse(stagingBatchResult(db, originalBatch) || '{}').objects?.find((row: any) => row.clientRef === 'article')?.object?.id;
    if (!articleId)
        return empty;
    return db.transaction(() => {
        if (accepted.length) {
            const scope = digest([source.projectId || '', source.datasetId || '']).slice(0, 16);
            const payload: Omit<WorldMemoryPromotionBatchRequest, 'idempotencyKey'> = { producerId: 'canonical-news-actor-project', originSourceId: source.id,
                objects: accepted.map((actor, index) => ({ clientRef: 'actor-' + index, localReference: actor.key, object: { ...(actor.objectId ? { id: actor.objectId } : { canonicalKey: 'news-actor:' + digest([actor.key, scope]) }), kind: 'entity', subtype: actor.subtype, displayLabel: actor.label, aliases: [...new Set(extracted.mentions.filter(mention => mention.actorKey === actor.key && mention.status === 'resolved').map(mention => mention.rawText))], identifiers: actor.identifiers, projectId: source.projectId, datasetId: source.datasetId, sensitivity: source.sensitivity, description: `${actor.subtype === 'person' ? 'Person' : 'Organization'} mentioned in retained reporting. Source mentions are not verification of article claims.`, metadata: { objectType: actor.subtype === 'company' ? 'organization' : actor.subtype, identityAuthority: actor.basis, identityPolicy: NEWS_ACTOR_POLICY, originClass: 'raw_observation' }, ...(actor.objectId ? { id: actor.objectId, canonicalKey: undefined, description: undefined, aliases: [], identifiers: {}, metadata: {} } : {}) } })),
                relations: accepted.map((actor, index) => ({ clientRef: 'mention-' + index, sourceRef: articleId, targetRef: 'actor-' + index, relation: { relationType: 'mentions', originSourceId: source.id, description: 'This publication explicitly mentions this actor.', evidence: extracted.mentions.filter(mention => mention.actorKey === actor.key && mention.status === 'resolved').slice(0, 8).map(mention => ({ text: mention.context, field: mention.field, start: mention.start, end: mention.end, rawText: mention.rawText, canonicalArticleId: detail.item.articleId, canonicalRevisionId: revision.id, sourceId: source.id, identityBasis: mention.basis, ...(mention.supportingProjectionIds?.length ? { supportingProjectionIds: mention.supportingProjectionIds } : {}) })), metadata: { operatorReviewed: false, confidenceOrigin: 'unassessed', relationContext: 'actor_mention', identityPolicy: NEWS_ACTOR_POLICY } } }))
            };
            const retainedRoleLinks: { relationId: string }[] = [];
            const roleGroups = new Map<string, { relation: WorldMemoryPromotionBatchRequest['relations'][number]; evidence: Record<string, unknown>[] }>();
            for (const item of roleEvidence) {
                const person = extracted.mentions.find(mention => mention.field === item.field && mention.start === item.name.start && mention.end === item.name.end && mention.status === 'resolved' && mention.subtype === 'person');
                const organization = extracted.mentions.find(mention => mention.field === item.field && mention.start === item.organization.start && mention.end === item.organization.end && mention.status === 'resolved' && ['organization', 'company'].includes(mention.subtype));
                if (!person || !organization) continue;
                const personIndex = accepted.findIndex(actor => actor.key === person.actorKey), orgIndex = accepted.findIndex(actor => actor.key === organization.actorKey);
                if (personIndex < 0 || orgIndex < 0 || personIndex === orgIndex) continue;
                const relationKey = 'news-actor-role:' + digest([scope, accepted[personIndex].key, accepted[orgIndex].key, normalizedRole(item.role)]);
                const current = db.prepare('SELECT id,status,deleted_at,deleted_reason,quarantine_status FROM intel_world_memory_relations WHERE relation_key=?').get(relationKey) as { id: string; status: string; deleted_at?: string; deleted_reason?: string; quarantine_status: string } | undefined;
                if (current?.status === 'verified' && !current.deleted_at && current.quarantine_status === 'clear' && db.prepare('SELECT 1 FROM intel_world_memory_relation_sources WHERE relation_id=? AND source_id=?').get(current.id,source.id)) {
                    if (!retainedRoleLinks.some(link=>link.relationId===current.id)) retainedRoleLinks.push({ relationId: current.id });
                    continue;
                }
                if (current && (current.status === 'rejected' || current.status === 'verified' || current.quarantine_status !== 'clear' || (current.deleted_at && !['source_deleted','source_hard_deleted','actor_mention_review_corrected'].includes(current.deleted_reason || '')))) continue;
                const evidence = { text: item.quote, field: item.field, start: item.start, end: item.end, rawText: item.quote, canonicalArticleId: detail.item.articleId, canonicalRevisionId: revision.id, sourceId: source.id, reportedRole: item.role, identityBasis: 'source_role_context' };
                let group = roleGroups.get(relationKey);
                if (!group) {
                    const entries: Record<string, unknown>[] = [];
                    group = { evidence: entries, relation: { clientRef: 'role-' + roleGroups.size, sourceRef: 'actor-' + personIndex, targetRef: 'actor-' + orgIndex, relation: { relationKey, relationType: 'member_of', label: item.role, description: 'Organization role reported by this publication.', originSourceId: source.id, epistemicStatus: 'provisional', evidence: entries, metadata: { operatorReviewed: false, relationContext: 'actor_role', confidenceOrigin: 'unassessed', identityPolicy: NEWS_ACTOR_POLICY, reportedRole: item.role } } } };
                    roleGroups.set(relationKey, group);
                }
                group.evidence.push(evidence);
            }
            payload.relations.push(...[...roleGroups.values()].slice(0, 16 - payload.relations.length).map(group => group.relation));
            const batch = store.commitWorldMemoryPromotionBatch({ ...payload, idempotencyKey: 'news-actors:' + digest([NEWS_ACTOR_POLICY, projectionId, decisionVersions, payload]) }, { clientSubmission: false });
            result.batchId = batch.batchId;
            result.links = batch.relations.filter(row => row.clientRef.startsWith('mention-')).map(row => ({ objectId: row.relation.targetObjectId, relationId: row.relation.id }));
            result.roleLinks = [...retainedRoleLinks, ...batch.relations.filter(row => row.clientRef.startsWith('role-')).map(row => ({ relationId: row.relation.id }))];
        }
        if (result.roleLinks?.length) classifyReportedAffiliations(db, source.id, result.roleLinks.map(link => link.relationId));
        for (const previous of (existing ? JSON.parse(actorResult(db, existing.result_json)).roleLinks || [] : []))
            if (!result.roleLinks?.some(link => link.relationId === previous.relationId))
                store.retireNewsActorRoleContribution(previous.relationId, source.id);
        for (const previous of (existing ? JSON.parse(actorResult(db, existing.result_json)).links || [] : []))
            if (!result.links?.some(link => link.objectId === previous.objectId && link.relationId === previous.relationId))
                store.retireNewsActorContribution({ ...previous, sourceId: source.id, reason: 'actor_mention_review_corrected', keepObjectSource: result.links?.some(link => link.objectId === previous.objectId) });
        // Only new projections open previously evaluated receipts. A bounded repair
        // never opens its peers again, so a restart cannot form a repair loop.
        if (!existing && reopen.length) db.prepare(`UPDATE intel_news_actor_projections SET coverage_version=0
            WHERE projection_id IN (${reopen.map(() => '?').join(',')}) AND policy=? AND status='needs-review'`).run(...reopen, NEWS_ACTOR_POLICY);
        const text = JSON.stringify(result), columns = actorResultColumns(text);
        db.prepare(`INSERT INTO intel_news_actor_projections(projection_id,policy,source_id,revision_id,status,result_json,coverage_version,mention_text,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(projection_id,policy) DO UPDATE SET status=excluded.status,result_json=excluded.result_json,coverage_version=excluded.coverage_version,mention_text=excluded.mention_text,updated_at=excluded.updated_at`).run(projectionId, NEWS_ACTOR_POLICY, source.id, revision.id, result.status, packNewsReceipt(db, 'actor-result', text), columns.coverage_version, columns.mention_text, new Date().toISOString(), new Date().toISOString());
        return result;
    })();
}
/** Each source commits separately. A disconnect stops between bounded items;
 * completed receipts make another batch/restart resume without duplication. */
export async function repairNewsActorBatch(db: Database.Database, store: IntelRuntimeStore, input: {
    dryRun?: boolean;
    limit?: number;
    cursor?: string;
    signal?: AbortSignal;
} = {}) {
    const limit = Math.max(1, Math.min(25, Math.floor(input.limit || 25)));
    const predicate = `p.status='projected' AND p.promotion_batch_id IS NOT NULL AND s.deleted_at IS NULL AND s.quarantine_status='clear' AND s.sensitivity IN ('public','internal') AND a.current_revision_id=p.revision_id AND NOT EXISTS(SELECT 1 FROM intel_news_actor_projections actor WHERE actor.projection_id=p.id AND actor.policy=? AND ${COVERAGE_SQL}>=${NEWS_ACTOR_COVERAGE})`;
    const rows = db.prepare(`SELECT p.id,r.title FROM intel_news_memory_projections p JOIN intel_news_article_revisions r ON r.id=p.revision_id JOIN intel_news_articles a ON a.id=r.article_id JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id WHERE ${predicate} ${input.cursor ? 'AND p.id>?' : ''} ORDER BY p.id LIMIT ?`).all(NEWS_ACTOR_POLICY, ...(input.cursor ? [input.cursor] : []), limit + 1) as {
        id: string;
        title: string;
    }[];
    const results: {
        id: string;
        title: string;
        result: NewsActorProjectionResult;
    }[] = [];
    for (const row of rows.slice(0, limit)) {
        input.signal?.throwIfAborted();
        results.push({ ...row, result: projectNewsActors(db, store, row.id, { dryRun: input.dryRun }) });
        await new Promise<void>(resolve => setImmediate(resolve));
    }
    const remaining = Number((db.prepare(`SELECT COUNT(*) count FROM intel_news_memory_projections p JOIN intel_news_article_revisions r ON r.id=p.revision_id JOIN intel_news_articles a ON a.id=r.article_id JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id WHERE ${predicate}`).get(NEWS_ACTOR_POLICY) as any).count);
    return { dryRun: !!input.dryRun, processed: results.length, resolved: results.reduce((total, row) => total + row.result.resolved, 0), pending: results.reduce((total, row) => total + row.result.pending, 0), nextCursor: rows.length > limit ? results.at(-1)?.id : null, remaining, results };
}
export function readNewsActorReview(db: Database.Database, store: IntelRuntimeStore, input: {
    limit?: number;
    cursor?: string;
    includeResolved?: boolean;
    query?: string;
} = {}) {
    const limit = Math.max(1, Math.min(25, Math.floor(input.limit || 25)));
    const rows = db.prepare(`SELECT actor.*,r.title,r.publisher,a.normalized_url FROM intel_news_actor_projections actor JOIN intel_news_memory_projections p ON p.id=actor.projection_id JOIN intel_news_article_revisions r ON r.id=actor.revision_id JOIN intel_news_articles a ON a.id=r.article_id JOIN intel_world_memory_sources s ON s.id=actor.source_id WHERE actor.policy=? ${input.includeResolved?'':"AND actor.status='needs-review'"} AND a.current_revision_id=r.id AND p.status='projected' AND s.deleted_at IS NULL AND s.quarantine_status='clear' AND s.sensitivity IN ('public','internal') ${input.cursor ? 'AND actor.projection_id>?' : ''} ${input.query?"AND (lower(r.title) LIKE ? ESCAPE '\\' OR coalesce(actor.mention_text,CASE WHEN typeof(actor.result_json)='text' THEN lower(actor.result_json) END,'') LIKE ? ESCAPE '\\')":''} ORDER BY actor.projection_id LIMIT ?`).all(NEWS_ACTOR_POLICY, ...(input.cursor ? [input.cursor] : []),...(input.query?Array(2).fill('%'+input.query.toLowerCase().replace(/[\\%_]/g,'\\$&')+'%'):[]), limit + 1) as any[];
    return { records: rows.slice(0, limit).map(row => ({ projectionId: row.projection_id, title: row.title, sourceId: row.source_id, url: row.normalized_url, publisher: row.publisher, mentions: (JSON.parse(actorResult(db, row.result_json)).mentions as ActorMention[]).filter(mention => input.includeResolved||mention.status === 'review') })), nextCursor: rows.length > limit ? rows[limit - 1].projection_id : null };
}
export function reviewNewsActorMention(db: Database.Database, store: IntelRuntimeStore, projectionId: string, input: {
    mentionKey: string;
    objectId?: string;
    decision: 'resolve' | 'reject';
    reason: string;
}) {
    const current = store.getCanonicalNewsProjectionDetail(projectionId), source = current?.item.projection.worldMemorySourceId ? store.getWorldMemorySourceById(current.item.projection.worldMemorySourceId) : null;
    if (!source || source.deletedAt || source.quarantineStatus !== 'clear' || !['public', 'internal'].includes(source.sensitivity) || current?.item.projection.status !== 'projected')
        throw Object.assign(new Error('An active projected source is required.'), { statusCode: 409 });
    const recorded = db.prepare('SELECT result_json FROM intel_news_actor_projections WHERE projection_id=? AND policy=?').get(projectionId, NEWS_ACTOR_POLICY) as any;
    const mention = (JSON.parse(actorResult(db, recorded?.result_json)).mentions as ActorMention[] | undefined)?.find(mention => mention.key === input.mentionKey);
    if (!mention || !input.reason.trim() || input.reason.length > 500)
        throw Object.assign(new Error('Choose a retained mention and provide a reason of up to 500 characters.'), { statusCode: 400 });
    const target = input.decision === 'resolve' && input.objectId ? store.getWorldMemoryObject(input.objectId) : null;
    if (input.decision === 'resolve' && (!target || target.kind !== 'entity' || !['person', 'organization', 'company'].includes(target.subtype || '') || target.reviewStatus === 'rejected' || target.quarantineStatus !== 'clear' || (target.projectId || '') !== (source.projectId || '') || (target.datasetId || '') !== (source.datasetId || '') || !['public', 'internal'].includes(target.sensitivity)))
        throw Object.assign(new Error('Choose an eligible canonical entity in this source scope.'), { statusCode: 409 });
    return db.transaction(() => {
        db.prepare('INSERT INTO intel_news_actor_review_decisions(id,projection_id,policy,mention_key,source_id,object_id,decision,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(), projectionId, NEWS_ACTOR_POLICY, input.mentionKey, source.id, target?.id || null, input.decision, input.reason.trim(), new Date().toISOString());
        return projectNewsActors(db, store, projectionId, { forceReconcile: true });
    })();
}
/** Prefix lookup stays within the exact source namespace and public/internal scope.
 * This is a review chooser, not a similarity-based automatic merge. */
export function listNewsActorTargets(db: Database.Database, store: IntelRuntimeStore, projectionId: string, query: string) {
    const detail = store.getCanonicalNewsProjectionDetail(projectionId);
    const source = detail?.item.projection.worldMemorySourceId ? store.getWorldMemorySourceById(detail.item.projection.worldMemorySourceId) : null;
    if (!source || source.deletedAt || source.quarantineStatus !== 'clear' || !['public', 'internal'].includes(source.sensitivity) || detail?.item.projection.status !== 'projected')
        throw Object.assign(Error('An active projected source is required.'), { statusCode: 409 });
    const text = query.trim().toLowerCase();
    if (text.length < 2 || text.length > 120)
        return [];
    const prefix = text.replace(/[\\%_]/g, '\\$&') + '%';
    return (db.prepare(`SELECT id,display_label,subtype,description,identifiers_json FROM intel_world_memory_objects o WHERE o.kind='entity' AND o.subtype IN ('person','organization','company') AND o.deleted_at IS NULL AND o.quarantine_status='clear' AND o.review_status!='rejected' AND o.sensitivity IN ('public','internal') AND coalesce(o.project_id,'')=? AND coalesce(o.dataset_id,'')=? AND (o.normalized_label LIKE ? ESCAPE '\\' OR o.id=? OR EXISTS(SELECT 1 FROM intel_world_memory_identity_anchors a WHERE a.object_id=o.id AND a.scheme='approved_alias' AND a.value LIKE ? ESCAPE '\\')) ORDER BY o.display_label,o.id LIMIT 20`).all(source.projectId || '', source.datasetId || '', prefix, text, prefix) as any[]).map(row => ({ id: row.id, label: row.display_label, subtype: row.subtype, description: String(row.description).slice(0, 240), identifiers: JSON.parse(row.identifiers_json) }));
}

/** Explicit operator admission from one immutable source span. No name-only
 * merge: a repeated request is idempotent for this source occurrence only. */
export function createNewsMentionPerson(db: Database.Database, store: IntelRuntimeStore, projectionId: string, input: {mentionKey:string;reason:string;approveFullName?:boolean}) {
    const detail=store.getCanonicalNewsProjectionDetail(projectionId);
    const source=detail?.item.projection.worldMemorySourceId?store.getWorldMemorySourceById(detail.item.projection.worldMemorySourceId):null;
    if(!source||source.deletedAt||source.quarantineStatus!=='clear'||!['public','internal'].includes(source.sensitivity)||detail?.item.projection.status!=='projected')throw Object.assign(Error('An active projected source is required.'),{statusCode:409});
    const current=projectNewsActors(db,store,projectionId);
    const mention=current.mentions.find(mention=>mention.key===input.mentionKey);
    if(!mention||mention.subtype!=='person'||mention.rawText.trim().split(/\s+/).length<2||!input.reason.trim()||input.reason.length>500)throw Object.assign(Error('Choose a retained full person name and provide a review reason.'),{statusCode:400});
    return db.transaction(()=>{
        const canonicalKey='reviewed-news-person:'+digest([source.projectId||'',source.datasetId||'',source.id,mention.key]);
        const existing=db.prepare('SELECT id,deleted_at,review_status,quarantine_status FROM intel_world_memory_objects WHERE canonical_key=?').get(canonicalKey) as any;
        if(!existing&&mention.status!=='review')throw Object.assign(Error('This mention already has an identity decision. Review that decision before creating a new person.'),{statusCode:409});
        if(existing&&(existing.deleted_at||existing.review_status==='rejected'||existing.quarantine_status!=='clear'))throw Object.assign(Error('This person record is no longer eligible. Review an existing target instead.'),{statusCode:409});
        const object=existing?store.getWorldMemoryObject(existing.id)!:store.upsertWorldMemoryObject({canonicalKey,kind:'entity',subtype:'person',displayLabel:mention.label,projectId:source.projectId,datasetId:source.datasetId,sensitivity:source.sensitivity,description:'Person identified by operator review of retained reporting. Article claims remain unverified.',metadata:{objectType:'person',originClass:'raw_observation',identityAuthority:'operator_reviewed_mention'}});
        if(input.approveFullName)store.approveWorldMemoryEntityAlias(object.id,mention.label);
        const result=reviewNewsActorMention(db,store,projectionId,{mentionKey:mention.key!,objectId:object.id,decision:'resolve',reason:input.reason});
        return {object:store.getWorldMemoryObject(object.id),projection:result};
    })();
}
