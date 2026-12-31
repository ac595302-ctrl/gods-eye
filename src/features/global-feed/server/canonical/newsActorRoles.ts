import { normalizeEntityAlias } from '../../../../platform/memory/server/identity/entityIdentity';
import countryNames from '../../../world-map/runtime/geographic-data/gazetteer/countries.json' with { type: 'json' };
import type { ActorIdentity, ActorMention } from './newsActorMentions';

type RevisionText = { title: string; summary: string; content?: string };
type Span = { start: number; end: number; rawText: string };
export type ActorRoleEvidence = { field: ActorMention['field']; name: Span; organization: Span; role: string; start: number; end: number; quote: string };
type Extraction = { actors: ActorIdentity[]; mentions: ActorMention[] };

// Only noun phrases that explicitly identify a person holding an organizational role.
// Capitalization is significant for names but English role spelling is case-insensitive.
const roles = 'CEO|CFO|COO|CTO|CMO|chief executive(?: officer)?|chief financial officer|chief technology officer|chief operating officer|co-founder|cofounder|founder|president|chairman|chairwoman|chairperson|chair|executive director|managing director';
const roleWords = new RegExp('(?<![\\p{L}\\p{N}-])(?:' + roles + ')(?![\\p{L}\\p{N}-])', 'giu');
const word = "[\\p{Lu}][\\p{L}\\p{M}'’-]*";
const namePattern = word + '(?:\\s+(?:[\\p{Lu}]\\.|' + word + ')){1,3}';
const organizationPattern = word + '(?:\\s+' + word + '){0,3}';
const generalPhrase = /^(?:The|A|An|Meet|How|Why|What|When|Former|New|Ex|According|Company|AI|US|U\.S\.)\s+/;
const invalidPerson = /\b(?:CEO|CFO|COO|CTO|Chief|Founder|President|Chairman|Chairwoman|Director|Company|Group|Inc|Corp|News|University|Times|Board|Team|Former)\b/i;
const former = /\b(?:former|ex[- ]|acting|incoming|would-be|aspiring|next|potential|prospective|interim|deputy)\s*$/i;
const countryLabels = new Set([...Object.values(countryNames).map(normalizeEntityAlias), 'usa', 'us', 'u s', 'uk', 'u k', 'eu']);
const suffix = /^\s*,?\s*(?:jr\.?|sr\.?|junior|senior|ii|iii|iv)\b/i;
const negated = /\b(?:not|never|denied|denies|mistaken|rumored|rumoured|alleged|pretending|possible)\b/i;
const quotedField = (input: RevisionText) => [['title', input.title.slice(0, 500)], ['summary', input.summary.slice(0, 2000)], ['content', (input.content || '').slice(0, 6000)]] as const;
const span = (text: string, start: number, end: number): Span => ({ start, end, rawText: text.slice(start, end) });
export function normalizedRole(role: string) {
    const value = role.toLowerCase();
    if (/^chief executive/.test(value)) return 'ceo';
    if (value === 'cofounder') return 'co-founder';
    if (value === 'chief financial officer') return 'cfo';
    if (value === 'chief operating officer') return 'coo';
    if (value === 'chief technology officer') return 'cto';
    return value;
}
export function roleActorKeys(evidence: ActorRoleEvidence) {
    const org = normalizeEntityAlias(evidence.organization.rawText);
    return {
        person: 'source-role-person:' + normalizeEntityAlias(evidence.name.rawText) + ':' + normalizedRole(evidence.role) + ':' + org,
        organization: 'source-role-organization:' + org,
    };
}
const headlineStop = /^(?:Says?|Warns?|Calls?|Asks?|Tells?|Makes?|Takes?|Gives?|Reveals?|Explains?|Discuss(?:es)?|Announces?|Slams?|Sparks?|Speaks?|Shares?|Presents?|Suggests?|Responds?|Predicts?|Criticizes?|Wants?|Plans?|Meets?|Joins?|Leaves?|Visits?|Challenges?|Could|Would|Should|May|Might|Can|Will|Is|Are|Was|Were|Has|Have|Had|In|On|At|Of|About|For|With|And|To|From|The|A|An|As)$/u;
function trimHeadlinePhrase(raw: string) {
    const parts = raw.split(/\s+/);
    const stop = parts.findIndex((part, index) => index > 0 && headlineStop.test(part));
    return stop < 0 ? raw : parts.slice(0, stop).join(' ');
}
function validName(raw: string) {
    return raw.length <= 100 && !generalPhrase.test(raw) && !invalidPerson.test(raw)
        && raw.split(/\s+/).filter(part => part.length > 1 && !/^\p{Lu}\.$/u.test(part)).length >= 2
        && !raw.split(/\s+/).some(part => /^\p{Lu}{2,}$/u.test(part));
}
function cleanOrg(raw: string) {
    const clean = trimHeadlinePhrase(raw).replace(/['’]s$/u, '').replace(/^(?:The|A|An)\s+/u, '');
    return clean && !/^(?:AI|US|UK|New|Former|Company|Group|The|A|An)$/u.test(clean) && !countryLabels.has(normalizeEntityAlias(clean)) && clean.length <= 100 ? clean : '';
}

/** The relation quote is one contiguous, exact range in the retained article.
 * Reject ambiguous forms rather than interpreting nearby company and person names. */
export function extractActorRoles(input: RevisionText): ActorRoleEvidence[] {
    const result: ActorRoleEvidence[] = [];
    for (const [field, text] of quotedField(input)) {
        for (const match of text.matchAll(roleWords)) {
            const roleStart = match.index!, roleEnd = roleStart + match[0].length;
            const before = text.slice(Math.max(0, roleStart - 130), roleStart), after = text.slice(roleEnd, roleEnd + 140);
            if (former.test(before) || negated.test(before.slice(-40))) continue;
            let person: Span | undefined, organization: Span | undefined;
            // e.g. Anthropic CEO Dario Amodei / Anthropic's CEO Dario Amodei
            const orgBefore = before.match(new RegExp('(?:^|[^\\p{L}\\p{N}])(' + organizationPattern + ')\\s+$', 'u'));
            const personAfter = after.match(new RegExp('^\\s+(' + namePattern + ')(?![\\p{L}\\p{N}])', 'u'));
            if (orgBefore && personAfter) {
                const orgText = cleanOrg(orgBefore[1]), name = trimHeadlinePhrase(personAfter[1]);
                if (orgText && validName(name)) {
                    const orgStart = roleStart - before.length + orgBefore.index! + orgBefore[0].indexOf(orgText);
                    const nameStart = roleEnd + personAfter[0].indexOf(name);
                    organization = span(text, orgStart, orgStart + orgText.length);
                    person = span(text, nameStart, nameStart + name.length);
                }
            }
            // e.g. Dario Amodei, CEO of Anthropic / Dario Amodei is the CEO of Anthropic
            const personBefore = before.match(new RegExp('(?:^|[^\\p{L}\\p{N}])(' + namePattern + ')(?:,\\s*|\\s+(?:is|was)\\s+)(?:(?:the|a)\\s+)?$', 'u'));
            const orgAfter = after.match(new RegExp('^\\s+(?:of|at)\\s+(?:(?:the|a)\\s+)?(?:AI (?:company|lab|startup)\\s+)?(' + organizationPattern + ')(?![\\p{L}\\p{N}])', 'u'));
            if (personBefore && orgAfter) {
                const name = personBefore[1], orgText = cleanOrg(orgAfter[1]);
                if (orgText && validName(name)) {
                    const nameStart = roleStart - before.length + personBefore.index! + personBefore[0].indexOf(name);
                    const orgStart = roleEnd + orgAfter[0].indexOf(orgText);
                    person = span(text, nameStart, nameStart + name.length);
                    organization = span(text, orgStart, orgStart + orgText.length);
                }
            }
            if (!person || !organization || suffix.test(text.slice(person.end, person.end + 14))) continue;
            const start = Math.min(person.start, organization.start), end = Math.max(person.end, organization.end);
            // A bracketed, negated or hypothetical office mention is insufficient role evidence.
            if (negated.test(text.slice(Math.max(0, start - 40), end)) || former.test(text.slice(Math.max(0, start - 25), start))) continue;
            result.push({ field, name: person, organization, role: match[0], start, end, quote: text.slice(start, end) });
            if (result.length >= 12) return result;
        }
    }
    return result;
}

/** A role identifies an otherwise unregistered actor only in its own supported span.
 * It is a provisional identity cluster with a name, office and organization, never
 * an approved alias or a globally authoritative identifier. */
export function applyExplicitActorRoles(input: RevisionText, output: Extraction, evidence: ActorRoleEvidence[]) {
    const insert = (item: ActorRoleEvidence, part: Span, subtype: 'person' | 'organization', key: string) => {
        const field = item.field;
        const matches = output.mentions.filter(mention => mention.field === field && mention.start === part.start && mention.end === part.end);
        const resolved = matches.find(mention => mention.status === 'resolved');
        if (resolved) return resolved;
        // Respect ambiguous curated or operator-approved identities.
        if (matches.some(mention => mention.basis !== 'source_name_candidate')) return;
        const actor = output.actors.find(candidate => candidate.key === key);
        if (!actor) output.actors.push({ key, label: part.rawText, subtype, aliases: [], identifiers: {}, basis: 'source_role_context' });
        output.mentions = output.mentions.filter(mention => mention.field !== field || mention.start >= part.end || mention.end <= part.start
            || mention.basis !== 'source_name_candidate');
        const mention: ActorMention = { actorKey: key, label: actor?.label || part.rawText, subtype, field, ...part,
            context: input[field]!.slice(Math.max(0, part.start - 80), part.end + 120), status: 'resolved', basis: 'source_role_context',
            reason: 'Explicitly identified by a source-reported organizational role. This identity and role remain provisional.' };
        output.mentions.push(mention);
        return mention;
    };
    for (const item of evidence) {
        const keys = roleActorKeys(item);
        const person = insert(item, item.name, 'person', keys.person);
        if (person) insert(item, item.organization, 'organization', keys.organization);
    }
    output.mentions = output.mentions.slice(0, 48);
}

/** A weak role context can use a repeatedly reported identity only for a literal
 * affiliation phrase. Ordinary name mentions or shared surname are insufficient. */
export function repeatedActorContext(title: string, evidence: ActorRoleEvidence): Span | undefined {
    const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const person = escape(evidence.name.rawText), org = escape(evidence.organization.rawText);
    const expression = new RegExp('(?<![\\p{L}\\p{N}])(?:' + org + '[’\']s\\s+(' + person + ')|' + org + '\\s+(?:executive|official|employee|leader)\\s+(' + person + ')|(' + person + ')\\s+(?:of|at)\\s+' + org + ')(?![\\p{L}\\p{N}])', 'iu');
    const match = title.match(expression);
    if (!match || negated.test(title.slice(Math.max(0, match.index! - 35), match.index! + match[0].length)) || former.test(title.slice(Math.max(0, match.index! - 35), match.index!))) return;
    const raw = match[1] || match[2] || match[3];
    const start = match.index! + match[0].indexOf(raw);
    if (suffix.test(title.slice(start + raw.length))) return;
    return span(title, start, start + raw.length);
}
