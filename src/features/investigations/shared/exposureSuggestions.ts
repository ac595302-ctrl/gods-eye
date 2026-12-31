import type { KeptInvestigationItem } from '../../../shared/investigationRecord';
import type { ThesisExposure } from '../../../shared/investigationThesis';
import { MEMORY_RECORD_TYPES, memoryRecordType, type MemoryRecordType } from '../../../shared/memoryRecordPresentation';

/** Exposure suggestions for a thesis (benchmark gap 6). A suggestion is a subject that a collected item or a recorded
 * Memory link already names: a collected market instrument, organization or place, an organization, instrument or
 * place that a collected record is linked to, or a supplier, customer, competitor, owner or holding that reporting links
 * to a collected instrument's issuer (the Stock Desk Issuer card's read, F-331). Each suggestion states the item or link
 * it rests on. Nothing is inferred from names, and the effect is never chosen for the operator: an added suggestion
 * starts as "Unclear". */
export type ExposureSuggestion = { key: string; subject: string; objectId?: string; type: MemoryRecordType | 'market'; basis: string };
/** One collected record and what Memory records about it, as the record route returns it. */
export type LinkedRecordRead = {
  item: { objectId: string; title: string };
  relations: Array<{ sourceObjectId: string; targetObjectId: string; relationType?: string; label?: string }>;
  neighbours: Array<{ id: string; kind: string; subtype?: string | null; displayLabel?: string; metadata?: Record<string, unknown> }>;
};

/** A collected instrument's issuer and its reported business links, as /api/market/issuer/relationships returns them. */
export type IssuerRead = {
  symbol: string;
  issuer: { objectId: string; label: string } | null;
  links: Array<{ group: string; counterpart: { objectId: string; label: string; subtype?: string }; statements: Array<{ reviewed?: boolean }> }>;
};

export const SUGGESTION_LIMIT = 12, LINKED_READ_LIMIT = 6, ISSUER_READ_LIMIT = 3, ISSUER_LINKS_PER_SYMBOL = 4;
/** How each kind of business link reads as a basis. People and unclassified links are not exposures. */
const ISSUER_LINK_BASIS: Record<string, (issuer: string) => string> = {
  suppliers: issuer => `Reported supplier to ${issuer}`,
  customers: issuer => `Reported customer of ${issuer}`,
  competitors: issuer => `Reported competitor of ${issuer}`,
  owns: issuer => `Reported as owned by ${issuer}`,
  owned_by: issuer => `Reported owner of ${issuer}`,
  depends_on: issuer => `${issuer} reportedly depends on it`,
  depended_on_by: issuer => `Reportedly depends on ${issuer}`,
};
const EXPOSED_TYPES: readonly MemoryRecordType[] = ['organization', 'instrument', 'place'];
const words = (value: string) => value.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The collected items whose Memory links are worth reading: available records and stories that name their record,
 * newest first. */
export function linkedReadTargets(items: readonly KeptInvestigationItem[]): Array<{ objectId: string; title: string }> {
  const seen = new Set<string>(), targets: Array<{ objectId: string; title: string }> = [];
  for (const { item, state } of [...items].reverse()) {
    // A record that is no longer live in Memory, or outside its read policy, is not read.
    if (state === 'unavailable' || (item.kind !== 'record' && item.kind !== 'story')) continue;
    if (item.kind === 'record' && EXPOSED_TYPES.includes(item.recordType as MemoryRecordType)) continue;
    const objectId = item.objectId;
    if (!objectId || seen.has(objectId)) continue;
    seen.add(objectId); targets.push({ objectId, title: item.title });
    if (targets.length >= LINKED_READ_LIMIT) break;
  }
  return targets;
}

/** The collected market instruments whose issuer links are worth reading: available ones, once per symbol, newest first. */
export function issuerReadTargets(items: readonly KeptInvestigationItem[]): string[] {
  const symbols: string[] = [];
  for (const { item, state } of [...items].reverse()) {
    if (state === 'unavailable' || item.kind !== 'market') continue;
    const symbol = item.symbol.trim().toUpperCase();
    if (!/^[A-Z0-9.^=-]{1,24}$/.test(symbol) || symbols.includes(symbol)) continue;
    symbols.push(symbol);
    if (symbols.length >= ISSUER_READ_LIMIT) break;
  }
  return symbols;
}

/** Suggestions from collected items, recorded links and issuer business links, once per subject, without subjects
 * already in the draft. */
export function exposureSuggestions(items: readonly KeptInvestigationItem[], reads: readonly LinkedRecordRead[], current: readonly ThesisExposure[], issuers: readonly IssuerRead[] = []): ExposureSuggestion[] {
  const out: ExposureSuggestion[] = [], ids = new Set(current.flatMap(item => item.objectId ? [item.objectId] : [])), subjects = new Set(current.map(item => item.subject.trim().toLocaleLowerCase()));
  const add = (suggestion: Omit<ExposureSuggestion, 'key'>) => {
    const subject = suggestion.subject.trim(), name = subject.toLocaleLowerCase();
    // A name longer than an exposure subject holds is left out rather than cut.
    if (!subject || subject.length > 160 || subjects.has(name) || (suggestion.objectId && ids.has(suggestion.objectId)) || out.length >= SUGGESTION_LIMIT) return;
    subjects.add(name); if (suggestion.objectId) ids.add(suggestion.objectId);
    out.push({ ...suggestion, subject, key: suggestion.objectId || suggestion.type + ':' + name });
  };
  for (const { item, state } of items) {
    if (state === 'unavailable') continue;
    if (item.kind === 'market') add({ subject: item.symbol, objectId: item.objectId, type: 'market', basis: `Collected market instrument${item.title && item.title !== item.symbol ? ': ' + item.title : ''}` });
    else if (item.kind === 'record' && EXPOSED_TYPES.includes(item.recordType as MemoryRecordType)) add({ subject: item.title, objectId: item.objectId, type: item.recordType as MemoryRecordType, basis: `Collected ${MEMORY_RECORD_TYPES[item.recordType as MemoryRecordType].label.toLocaleLowerCase()}` });
    else if (item.kind === 'place') add({ subject: item.title, objectId: item.objectId, type: 'place', basis: 'Collected place' });
  }
  for (const read of reads) {
    const neighbours = new Map(read.neighbours.map(object => [object.id, object]));
    for (const relation of read.relations) {
      const otherId = relation.sourceObjectId === read.item.objectId ? relation.targetObjectId : relation.targetObjectId === read.item.objectId ? relation.sourceObjectId : '';
      const other = otherId ? neighbours.get(otherId) : undefined;
      if (!other || !other.displayLabel) continue;
      const type = memoryRecordType(other);
      if (!EXPOSED_TYPES.includes(type)) continue;
      const link = words(relation.label || relation.relationType || 'linked');
      const basis = `Recorded link: ${link}, in “${read.item.title}”`;
      add({ subject: other.displayLabel, objectId: other.id, type, basis: basis.length < 590 ? basis : `Recorded link: ${link}, in a collected record` });
    }
  }
  for (const read of issuers) {
    if (!read.issuer) continue;
    let taken = 0;
    for (const link of read.links) {
      const basisFor = ISSUER_LINK_BASIS[link.group], label = link.counterpart.label;
      if (!basisFor || !label || taken >= ISSUER_LINKS_PER_SYMBOL) continue;
      const type = memoryRecordType({ kind: 'entity', subtype: link.counterpart.subtype || 'organization' });
      if (!EXPOSED_TYPES.includes(type)) continue;
      const reviewed = link.statements.some(statement => statement.reviewed);
      const basis = `${basisFor(read.issuer.label)} (issuer of ${read.symbol})${reviewed ? '' : ', not reviewed'}`;
      const before = out.length;
      add({ subject: label, objectId: link.counterpart.objectId, type, basis: basis.length < 590 ? basis : `Reported business link of the issuer of ${read.symbol}` });
      if (out.length > before) taken++;
    }
  }
  return out;
}

/** The exposure a suggestion starts: effect Unclear, its basis as the first reason, its record kept. */
export function exposureFromSuggestion(suggestion: ExposureSuggestion): ThesisExposure {
  return { subject: suggestion.subject, effect: 'unclear', reason: suggestion.basis + '.', ...(suggestion.objectId ? { objectId: suggestion.objectId } : {}) };
}
