import type Database from 'better-sqlite3';
import { normalizeEntityAlias } from '../../../../platform/memory/server/identity/entityIdentity';
import { extractActorRoles, repeatedActorContext, roleActorKeys, type ActorRoleEvidence } from './newsActorRoles';
import type { ActorIdentity, ActorMention } from './newsActorMentions';

type Row = { title: string; summary: string; projectionId: string };
type Revision = { title: string; summary: string; content?: string };
const MIN_HEADLINES = 4;
const MAX_HITS = 64;
const escapedWords = (value: string) => normalizeEntityAlias(value).split(' ').filter(Boolean).join(' ');

/** This is an indexed read of the canonical article catalog, never an independent
 * collection or approved alias registry. Distinct current titles count once. */
export function applyRecurringActorContexts(db: Database.Database, revision: Revision, output: { actors: ActorIdentity[]; mentions: ActorMention[] }, explicit: ActorRoleEvidence[], scope: { projectId?: string | null; datasetId?: string | null; sensitivity: string }, projectionId: string) {
    const candidates = new Set(explicit.map(item => item.name.rawText));
    // Avoid a corpus lookup for general headline words; only local grammatical
    // affiliation cues need cross-publication context.
    if (/(?:[’']s\s+|\b(?:executive|official|employee|leader|of|at)\s+)/i.test(revision.title)) {
        for (const mention of output.mentions.filter(mention => mention.field === 'title' && mention.subtype === 'person' && mention.basis === 'source_name_candidate')) {
            const words = mention.rawText.split(/\s+/);
            for (let i = 0; i + 1 < words.length; i++) candidates.add(words.slice(i, i + 2).join(' '));
        }
    }
    const reopen = new Set<string>();
    for (const name of [...candidates].slice(0, 4)) {
        const phrase = escapedWords(name);
        if (phrase.split(' ').length < 2) continue;
        const rows = db.prepare(`WITH hits AS MATERIALIZED (
            SELECT rowid FROM intel_world_memory_objects_fts WHERE intel_world_memory_objects_fts MATCH ?
            LIMIT ${MAX_HITS}
        )
        SELECT DISTINCT r.title,substr(r.summary,1,2000) summary,p.id projectionId
        FROM hits CROSS JOIN intel_world_memory_objects o ON o.rowid=hits.rowid
        CROSS JOIN intel_news_articles a ON a.id=json_extract(o.metadata_json,'$.canonicalArticleId')
        CROSS JOIN intel_news_article_revisions r ON r.id=a.current_revision_id
        CROSS JOIN intel_news_memory_projections p ON p.revision_id=r.id
        CROSS JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id
        WHERE o.kind='evidence' AND o.deleted_at IS NULL AND o.review_status<>'rejected' AND o.quarantine_status='clear'
            AND p.status='projected' AND p.review_status='approved' AND p.promotion_batch_id IS NOT NULL
            AND s.deleted_at IS NULL AND s.quarantine_status='clear' AND s.sensitivity=?
            AND coalesce(s.project_id,'')=? AND coalesce(s.dataset_id,'')=? LIMIT ${MAX_HITS}`)
            .all('display_label : "' + phrase + '"', scope.sensitivity, scope.projectId || '', scope.datasetId || '') as Row[];
        const all = [...rows, { title: revision.title, summary: revision.summary, projectionId }];
        const anchors = new Map<string, ActorRoleEvidence>();
        for (const row of all)
            for (const role of extractActorRoles(row))
                if (normalizeEntityAlias(role.name.rawText) === phrase) anchors.set(roleActorKeys(role).person, role);
        for (const [key, role] of anchors) {
            const matching = all.filter(row => extractActorRoles(row).some(candidate => roleActorKeys(candidate).person === key) || repeatedActorContext(row.title, role));
            const distinct = new Set(matching.map(row => normalizeEntityAlias(row.title)));
            if (distinct.size < MIN_HEADLINES) continue;
            const present = repeatedActorContext(revision.title, role);
            if (present && !explicit.some(item => item.field === 'title' && item.name.start === present.start && item.name.end === present.end)) {
                // Any other role for the same local span requires review; no name-only inference.
                const compatible = [...anchors.entries()].filter(([, other]) => repeatedActorContext(revision.title, other)?.start === present.start);
                const overlaps = output.mentions.filter(mention => mention.field === 'title' && mention.start < present.end && mention.end > present.start);
                if (compatible.length === 1 && !overlaps.some(mention => mention.basis !== 'source_name_candidate')) {
                    if (!output.actors.some(actor => actor.key === key)) output.actors.push({ key, label: role.name.rawText, subtype: 'person', aliases: [], identifiers: {}, basis: 'source_role_context' });
                    output.mentions = output.mentions.filter(mention => !overlaps.includes(mention));
                    output.mentions.push({ actorKey: key, subtype: 'person', label: role.name.rawText, field: 'title', ...present, context: revision.title.slice(Math.max(0, present.start - 80), present.end + 120), status: 'resolved', basis: 'source_role_context', supportingProjectionIds: [...new Set(matching.map(row => row.projectionId))].slice(0, 8), reason: 'Local organizational affiliation and compatible role in at least four distinct retained headlines. Identity remains provisional.' });
                }
            }
            for (const row of matching)
                if (row.projectionId !== projectionId && repeatedActorContext(row.title, role)) reopen.add(row.projectionId);
        }
    }
    output.mentions = output.mentions.slice(0, 48);
    return [...reopen].slice(0, MAX_HITS);
}
