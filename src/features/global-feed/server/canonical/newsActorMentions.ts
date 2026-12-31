import { newsActorNames as people } from '../../../../shared/newsActorNames';
import { ARTICLE_TOPIC_REGISTRY } from '../../runtime/canonical-news/canonicalArticleTopics';
import { ARTICLE_CONCEPT_EXTENSION } from '../../runtime/canonical-news/articleConceptExtension';
import { normalizeEntityAlias } from '../../../../platform/memory/server/identity/entityIdentity';
// 3: in-document surname references to a person named in full in the same revision.
// 4: source-reported organizational roles. 5: include those same edges in affiliation reads.
export const NEWS_ACTOR_COVERAGE = 5;
export const NEWS_ACTOR_POLICY = 'source-actor-mentions/v1';
export type ActorIdentity = {
    key: string;
    label: string;
    subtype: 'person' | 'organization' | 'company';
    aliases: string[];
    identifiers: Record<string, string>;
    objectId?: string;
    basis: 'curated_context' | 'operator_approved_alias' | 'operator_reviewed_mention' | 'source_name_candidate' | 'source_role_context';
    context?: RegExp;
};
export type ActorMention = {
    key?: string;
    actorKey: string;
    label: string;
    subtype: ActorIdentity['subtype'];
    field: 'title' | 'summary' | 'content';
    start: number;
    end: number;
    rawText: string;
    context: string;
    status: 'resolved' | 'review' | 'rejected';
    basis: ActorIdentity['basis'] | 'in_document_surname';
    reason: string;
    supportingProjectionIds?: string[];
};
// The hashtag names of articleConceptExtension.ts are words on a card. They never decide who somebody is: a name alone
// would link a namesake, and hundreds of them would leave no room for the people that the operator approved.
const hashtagOnly = new Set(ARTICLE_CONCEPT_EXTENSION.map(entry => entry.id));
const topicActors: ActorIdentity[] = ARTICLE_TOPIC_REGISTRY.flatMap(entry => {
    if (hashtagOnly.has(entry.id) || !['person', 'organization', 'company'].includes(entry.facet))
        return [];
    const person = people[entry.id];
    return [{ key: 'article-actor:' + entry.id, label: entry.label, subtype: entry.facet as ActorIdentity['subtype'], aliases: person?.aliases || [entry.label, ...entry.aliases], identifiers: person ? { wikidata: person.qid } : {}, basis: 'curated_context' as const, context: person?.context }];
});
// Reference people are independent of the editorial topic registry.
export const curatedNewsActors: ActorIdentity[] = [...topicActors, ...Object.entries(people).filter(([key])=>!topicActors.some(actor=>actor.key==='article-actor:'+key)).map(([key,person])=>({key:'article-actor:'+key,label:person.label,subtype:'person' as const,aliases:person.aliases,identifiers:{wikidata:person.qid},basis:'curated_context' as const,context:person.context}))];
// Titles and offices that precede a name. They are stripped from candidate names and
// may precede a surname reference; they are never part of a person's identity.
const NAME_TITLES = 'President|Vice|Governor|Gov|Senator|Sen|Mayor|Mr|Mrs|Ms|Mx|Dr|Judge|Justice|Rep|Representative|Secretary|Minister|Prime|Deputy|Foreign|Finance|Defence|Defense|Chancellor|Premier|Speaker|Leader|Ambassador|Coach|General|Gen|Captain|Capt|Lieutenant|Sergeant|Detective|Inspector|Officer|Sheriff|Commissioner|Chief|Director|Chairman|Chairwoman|Chair|Professor|Prof|Sir|Dame|Lord|Lady|Rev|Bishop|Former|CEO';
const NAME_TITLE = new RegExp('^(?:' + NAME_TITLES + ')$');
const LEADING_TITLE = new RegExp('^(?:' + NAME_TITLES + ')\\.?\\s+', 'u');
const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function pattern(alias: string) { return new RegExp('(?<![\\p{L}\\p{N}])' + alias.split(/\s+/).map(token => /^[\p{L}]$/u.test(token) ? escaped(token) + '\\.?' : escaped(token)).join('\\s+') + '(?![\\p{L}\\p{N}])', 'giu'); }
const fields = (input: {
    title: string;
    summary: string;
    content?: string;
}) => [['title', input.title.slice(0, 500)], ['summary', input.summary.slice(0, 2000)], ['content', (input.content || '').slice(0, 6000)]] as const;
/** Bounded phrases for indexed approved-alias lookup, not a full entity scan. */
export function actorAliasCandidates(input: {
    title: string;
    summary: string;
    content?: string;
}) {
    const values = new Set<string>();
    for (const [, text] of fields(input))
        for (const match of text.matchAll(/(?:[\p{Lu}](?:[\p{L}\p{M}'’\-]*|\.)\s+){1,3}[\p{Lu}][\p{L}\p{M}'’\-]*/gu)) {
            const words = match[0].split(/\s+/);
            for (let start = 0; start < words.length; start++)
                for (let size = 2; size <= 4 && start + size <= words.length; size++) {
                    values.add(normalizeEntityAlias(words.slice(start, start + size).join(' ')));
                    if (values.size >= 128)
                        return [...values];
                }
        }
    return [...values];
}
function personCollision(text: string, start: number, end: number, raw: string) {
    const after = text.slice(end, end + 45), before = text.slice(Math.max(0, start - 45), start);
    if (/^\s*,?\s*(?:jr\.?|junior|ii|iii|iv|organization|organisation|tower|hotels?|media|university|family|administration)\b/i.test(after))
        return true;
    if (normalizeEntityAlias(raw).split(' ').length === 1) {
        const word = before.match(/([\p{Lu}][\p{L}]+)\s+$/u)?.[1];
        if (word && !/^(?:President|Governor|Mr|Donald|John|Gavin|Luka|US|The)$/i.test(word))
            return true;
    }
    return false;
}
function localRole(actor:ActorIdentity,value:string,start:number,end:number,raw:string){
    const role=actor.key.endsWith('donald-trump')?'president':actor.key.endsWith('gavin-newsom')?'governor':null;
    if(actor.key.endsWith('elon-musk'))return /\b(?:Tesla|SpaceX|xAI|Neuralink)(?:[’']s)?\s+(?:(?:chief executive|CEO|founder|owner|boss)\s+){1,2}$/i.test(value.slice(Math.max(0,start-70),start)) || /^\s*,?\s*(?:(?:the|a)\s+)?(?:CEO|chief executive|founder|owner|boss)(?:\s+of)?\s+(?:Tesla|SpaceX|xAI|Neuralink)\b/i.test(value.slice(end,end+100));
    if(!role)return Boolean(actor.context?.test(value.slice(Math.max(0,start-100),end+100)));
    return new RegExp('^'+role+'\\b','i').test(raw)
      ||new RegExp('\\b'+role+'\\s+$','i').test(value.slice(Math.max(0,start-60),start))
      ||new RegExp('^\\s*,?\\s*(?:(?:the|a|former|us|u\\.s\\.|american|california[’\']s)\\s+){0,3}'+role+'\\b','i').test(value.slice(end,end+80));
}
/** Spans refer to the exact retained revision field. No name-only surname merge.
 * Unknown/ambiguous matches remain review records, never automatic facts. */
export function extractNewsActorMentions(input: {
    title: string;
    summary: string;
    content?: string;
}, approved: ActorIdentity[] = []): {
    actors: ActorIdentity[];
    mentions: ActorMention[];
} {
    const actors = [...curatedNewsActors, ...approved].slice(0, 48), mentions: ActorMention[] = [];
    const text = fields(input).map(([, value]) => value).join('\n');
    for (const actor of actors) {
        const aliases = [...new Set(actor.aliases)].sort((a, b) => b.length - a.length);
        const introduced=actor.context&&fields(input).some(([,value])=>aliases.some(alias=>[...value.matchAll(pattern(alias))].some(match=>!personCollision(value,match.index!,match.index!+match[0].length,match[0])&&localRole(actor,value,match.index!,match.index!+match[0].length,match[0]))));
        for (const [field, value] of fields(input))
            for (const alias of aliases) {
                if (alias.length < 3)
                    continue;
                if (actor.subtype === 'person' && actor.basis === 'operator_approved_alias' && normalizeEntityAlias(alias).split(' ').length < 2)
                    continue;
                for (const match of value.matchAll(pattern(alias))) {
                    const start = match.index!, end = start + match[0].length;
                    if (/[\p{L}\p{N}]/u.test((input[field] || '').charAt(end)))
                        continue;
                    if (actor.subtype === 'person' && personCollision(input[field] || '', start, end, match[0]))
                        continue;
                    if (mentions.some(prior => prior.actorKey === actor.key && prior.field === field && prior.start <= start && prior.end >= end))
                        continue;
                    const shortUnqualified = actor.basis === 'curated_context' && !actor.context && normalizeEntityAlias(alias).length <= 4 && normalizeEntityAlias(alias) !== normalizeEntityAlias(actor.label);
                    const qualified=actor.basis==='operator_approved_alias'||!actor.context||(actor.context.test(text)&&(localRole(actor,input[field]||'',start,end,match[0])||(normalizeEntityAlias(match[0]).split(' ').length===1&&introduced)));
                    const status = qualified && !shortUnqualified ? 'resolved' : 'review';
                    mentions.push({ actorKey: actor.key, label: actor.label, subtype: actor.subtype, field, start, end, rawText: match[0], context: value.slice(Math.max(0, start - 80), Math.min(value.length, end + 120)), status, basis: actor.basis, reason: status === 'resolved' ? actor.basis : 'Insufficient identity context; review required.' });
                    if (mentions.length >= 48)
                        return { actors, mentions };
                }
            }
    }
    // Unknown full names become source-owned review candidates, never automatic
    // global aliases or person facts. This works beyond the reference registry.
    const nonNames = /\b(?:United|States|New|York|White|House|Supreme|Court|World|News|Daily|Times|Journal|Group|Company|Corporation|University|Department|National|American|British|European|League|OpenAI|Senate|Congress|South|North|West|East)\b/i;
    // A full stop is part of a name only after a single initial ("Donald J. Trump"), so a
    // sentence end ("Monday. Okafor") never joins two words into one candidate name.
    for (const [field, value] of fields(input)) {
        for (const match of value.matchAll(/(?:[\p{Lu}](?:[\p{L}\p{M}'’-]*|\.)\s+){1,3}[\p{Lu}][\p{L}\p{M}'’-]*/gu)) {
            let raw = match[0].replace(/(?:['’]s)$/u, '');
            for (let titles = 0; titles < 4 && LEADING_TITLE.test(raw); titles++)
                raw = raw.replace(LEADING_TITLE, '');
            const start = match.index! + match[0].indexOf(raw), end = start + raw.length;
            if (raw.split(/\s+/).length < 2 || raw.length > 100 || nonNames.test(raw) || personCollision(value,start,end,raw)
                || mentions.some(prior=>prior.field===field && prior.start < end && prior.end > start)) continue;
            const key = 'source-name:' + normalizeEntityAlias(raw);
            if(!actors.some(actor=>actor.key===key))actors.push({key,label:raw,subtype:'person',aliases:[],identifiers:{},basis:'source_name_candidate'});
            mentions.push({actorKey:key,label:raw,subtype:'person',field,start,end,rawText:raw,context:value.slice(Math.max(0,start-80),Math.min(value.length,end+120)),status:'review',basis:'source_name_candidate',reason:'Possible person name in retained text. Confirm the referent or exclude this phrase.'});
            if(mentions.length>=48)break;
        }
        if(mentions.length>=48)break;
    }
    // Two distinct entity references claiming the same source span must abstain.
    for (const mention of mentions)
        if (mentions.some(other => other !== mention && other.field === mention.field && other.start === mention.start && other.end === mention.end && other.actorKey !== mention.actorKey)) {
            const other = actors.find(actor => actor.key === mention.actorKey);
            const same = mentions.filter(row => row.field === mention.field && row.start === mention.start && row.end === mention.end).map(row => actors.find(actor => actor.key === row.actorKey));
            if (!other?.objectId || same.some(actor => actor?.objectId !== other.objectId)) {
                mention.status = 'review';
                mention.reason = 'Multiple identity candidates for this mention.';
            }
        }
    return { actors, mentions };
}

const NAME_SUFFIX = /^(?:jr|sr|ii|iii|iv|v)$/;
/** In-document coreference for people outside the curated list. News style names a
 * person in full, then by surname. A bare surname joins the person only when, in this
 * same revision, exactly one person with that surname is named in full and resolved
 * to an existing canonical entity, no full name with that surname is left for review
 * or rejected, and the surname never appears as an ordinary lowercase word. It never
 * creates an alias, never crosses documents and never applies to curated references,
 * which keep their own context rules. Every other case adds nothing. */
export function inDocumentSurnameMentions(input: { title: string; summary: string; content?: string }, mentions: ActorMention[], actors: ActorIdentity[]): ActorMention[] {
    const text = fields(input).map(([, value]) => value).join('\n');
    const bySurname = new Map<string, { keys: Set<string>; spelled: string; blocked: boolean }>();
    for (const mention of mentions) {
        if (mention.subtype !== 'person')
            continue;
        const words = mention.rawText.trim().split(/\s+/).filter(word => !NAME_SUFFIX.test(normalizeEntityAlias(word)));
        if (words.length < 2)
            continue;
        const spelled = words.at(-1)!.replace(/[.,]$/, ''), surname = normalizeEntityAlias(spelled);
        const entry = bySurname.get(surname) || { keys: new Set<string>(), spelled, blocked: false };
        bySurname.set(surname, entry);
        const actor = actors.find(candidate => candidate.key === mention.actorKey);
        const suffixed = mention.rawText.trim().split(/\s+/).length !== words.length;
        if (mention.status === 'resolved' && actor && !suffixed)
            entry.keys.add(actor.objectId || actor.key);
        else
            entry.blocked = true;
    }
    const added: ActorMention[] = [];
    for (const [surname, entry] of bySurname) {
        if (entry.blocked || entry.keys.size !== 1 || surname.length < 3 || surname.includes(' '))
            continue;
        const target = [...entry.keys][0];
        const actor = actors.find(candidate => (candidate.objectId || candidate.key) === target && candidate.objectId && candidate.basis !== 'curated_context' && candidate.subtype === 'person');
        if (!actor)
            continue;
        // An ordinary word (e.g. "young", "cook") cannot serve as an identity reference.
        if (new RegExp('(?<![\\p{L}\\p{N}])' + escaped(entry.spelled.toLocaleLowerCase()) + '(?![\\p{L}\\p{N}])', 'u').test(text))
            continue;
        const occurrence = new RegExp('(?<![\\p{L}\\p{N}])' + escaped(entry.spelled) + '(?![\\p{L}\\p{N}])', 'gu');
        for (const [field, value] of fields(input))
            for (const match of value.matchAll(occurrence)) {
                const start = match.index!, end = start + match[0].length;
                if ([...mentions, ...added].some(prior => prior.field === field && prior.start < end && prior.end > start))
                    continue;
                // A preceding capitalised word is another given name ("Chidi Okafor") or an
                // initial ("A. Okafor") unless it is a title, or it ends a sentence ("Monday.").
                const before = value.slice(Math.max(0, start - 45), start).match(/([\p{Lu}][\p{L}]*)(\.?)\s+$/u);
                if (before && !NAME_TITLE.test(before[1]) && (!before[2] || before[1].length === 1))
                    continue;
                if (/^\s*,?\s*(?:jr\.?|sr\.?|junior|senior|ii|iii|iv|organization|organisation|group|company|corp|inc|foundation|family|administration|tower|hotels?|media|university)\b/i.test(value.slice(end, end + 45)))
                    continue;
                added.push({ actorKey: actor.key, label: actor.label, subtype: 'person', field, start, end, rawText: match[0], context: value.slice(Math.max(0, start - 80), Math.min(value.length, end + 120)), status: 'resolved', basis: 'in_document_surname', reason: `Surname of ${actor.label}, named in full in this article.` });
                if (mentions.length + added.length >= 48)
                    return added;
            }
    }
    return added;
}
