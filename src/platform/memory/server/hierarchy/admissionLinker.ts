import {currentIdentityAnchor} from '../identity/entityIdentity';
import { resolveReadWorldMemoryObjectIdentity } from '../identity/readObjects';
import { hierarchySchemeSpec } from '../../../../shared/memoryHierarchy';
import { linkHierarchy, type HierarchyBasis, type HierarchyWriteOwner } from './hierarchyWrite';

/** Admission linking (contract section 7). A producer that admitted a place or organisation, and has a cited
 * statement of its parent, calls this. The parent is resolved by a registry identifier or an explicit record ID,
 * never by its name. A claim whose parent is not in Memory stays an unresolved candidate on the child. */

export type HierarchyParentReference = { objectId: string } | { identifier: { namespace: string; value: string } };

export interface HierarchyClaim {
  childId: string;
  parent: HierarchyParentReference;
  scheme: string;
  sourceId: string;
  basis: Exclude<HierarchyBasis, 'operator'>;
  evidence?: Array<Record<string, unknown>>;
  validFrom?: string | null;
  validTo?: string | null;
  level?: string | null;
  registryRecord?: Record<string, unknown>;
}

export type HierarchyClaimOutcome =
  | { status: 'linked' | 'disputed'; childId: string; parentId: string; relationId: string }
  | { status: 'unresolved'; childId: string; reason: 'parent_not_in_memory' | 'parent_ambiguous' }
  | { status: 'refused'; childId: string; code: string; reason: string };

/** Namespaces the identity owner already anchors on entities (identity/entityIdentity.ts). */
const ANCHORED_NAMESPACES = new Set(['wikidata', 'lei', 'orcid', 'isni']);
const NAMESPACE = /^[a-z][a-z0-9_]{1,30}$/;
/** Registry IDs carried as identifiers on country records (keyed by ISO code), so a claim by GeoNames ID still resolves. */
const COUNTRY_IDENTIFIER_NAMESPACES = new Set(['geonames', 'worldbank']);

export function registryCanonicalKey(namespace: string, value: string) {
  return `registry:${namespace}:${value}`;
}

export function findRecordByIdentifier(owner: Pick<HierarchyWriteOwner, 'db'>, namespace: string, value: string): { objectId: string } | { ambiguous: true } | null {
  const ns = String(namespace || '').toLowerCase(), text = String(value || '').trim();
  if (!NAMESPACE.test(ns) || !text || text.length > 120) return null;
  const registry = resolveReadWorldMemoryObjectIdentity({ db: owner.db as any }, { canonicalKey: registryCanonicalKey(ns, text) });
  if (registry && !registry.row?.deleted_at) return { objectId: registry.objectId };
  // A country is keyed by its ISO code (shared/countryIdentity.ts); its registry IDs are identifiers on that one record.
  if (COUNTRY_IDENTIFIER_NAMESPACES.has(ns)) {
    // The first condition repeats the subtype in the library index's own words, so only the few hundred countries are
    // read, not every place (37 ms for each look-up with 89,000 places).
    const countries = owner.db.prepare(`SELECT id FROM intel_world_memory_objects WHERE lower(coalesce(nullif(subtype,''),json_extract(metadata_json,'$.objectType'),'')) = 'country'
      AND kind = 'location' AND subtype = 'country' AND deleted_at IS NULL
      AND json_extract(identifiers_json, '$.' || ?) = ? LIMIT 2`).all(ns, text) as any[];
    if (countries.length > 1) return { ambiguous: true };
    if (countries.length) return { objectId: String(countries[0].id) };
  }
  if (!ANCHORED_NAMESPACES.has(ns)) return null;
  const valueKey=ns==='wikidata'||ns==='lei'?text.toUpperCase():text;
  const rows = owner.db.prepare(`SELECT DISTINCT a.object_id id FROM intel_world_memory_identity_anchors a
    JOIN intel_world_memory_objects o ON o.id = a.object_id AND o.deleted_at IS NULL
    WHERE a.scheme = ? AND a.value = ? AND o.review_status<>'rejected' AND o.quarantine_status='clear' LIMIT 2`).all(ns,valueKey) as any[];
  if (rows.length > 1) return { ambiguous: true };
  return rows.length && currentIdentityAnchor(owner.db,String(rows[0].id),{scheme:ns,value:valueKey})===true
    ? {objectId:String(rows[0].id)} : null;
}

function rememberCandidate(owner: HierarchyWriteOwner, claim: HierarchyClaim, reason: string) {
  const row = owner.db.prepare('SELECT metadata_json FROM intel_world_memory_objects WHERE id = ?').get(claim.childId) as any;
  if (!row) return;
  const metadata = JSON.parse(row.metadata_json || '{}');
  const reference = 'identifier' in claim.parent ? claim.parent.identifier : { objectId: claim.parent.objectId };
  const key = JSON.stringify([claim.scheme, reference, claim.sourceId]);
  const existing: any[] = Array.isArray(metadata.hierarchyCandidates) ? metadata.hierarchyCandidates : [];
  if (existing.some(entry => JSON.stringify([entry.scheme, entry.parent, entry.sourceId]) === key)) return;
  const candidates = [...existing, { scheme: claim.scheme, parent: reference, sourceId: claim.sourceId, reason, validFrom: claim.validFrom || null, validTo: claim.validTo || null,
    level: claim.level || null, recordedAt: new Date().toISOString() }].slice(-16);
  owner.db.prepare(`UPDATE intel_world_memory_objects SET metadata_json = json_set(COALESCE(metadata_json,'{}'), '$.hierarchyCandidates', json(?)),
    updated_at = ?, revision = revision + 1 WHERE id = ?`).run(JSON.stringify(candidates), new Date().toISOString(), claim.childId);
}

export function linkAdmittedHierarchy(owner: HierarchyWriteOwner, claims: HierarchyClaim[]): HierarchyClaimOutcome[] {
  return claims.slice(0, 2_000).map((claim): HierarchyClaimOutcome => {
    if (!hierarchySchemeSpec(claim.scheme)) return { status: 'refused', childId: claim.childId, code: 'hierarchy_unknown_scheme', reason: 'Unknown scheme.' };
    let parentId: string | null = null;
    if ('objectId' in claim.parent) parentId = owner.resolveObjectId(claim.parent.objectId);
    else {
      const found = findRecordByIdentifier(owner, claim.parent.identifier.namespace, claim.parent.identifier.value);
      if (found && 'ambiguous' in found) { rememberCandidate(owner, claim, 'parent_ambiguous'); return { status: 'unresolved', childId: claim.childId, reason: 'parent_ambiguous' }; }
      parentId = found && 'objectId' in found ? found.objectId : null;
    }
    if (!parentId) { rememberCandidate(owner, claim, 'parent_not_in_memory'); return { status: 'unresolved', childId: claim.childId, reason: 'parent_not_in_memory' }; }
    try {
      const result = linkHierarchy(owner, { childId: claim.childId, parentId, scheme: claim.scheme, originSourceId: claim.sourceId, basis: claim.basis,
        evidence: claim.evidence, validFrom: claim.validFrom, validTo: claim.validTo, level: claim.level, registryRecord: claim.registryRecord, onConflict: 'dispute' });
      return { status: result.disputed ? 'disputed' : 'linked', childId: claim.childId, parentId, relationId: result.relation.id };
    } catch (error) {
      const failure = error as { code?: string; message?: string };
      return { status: 'refused', childId: claim.childId, code: failure.code || 'hierarchy_refused', reason: String(failure.message || error).slice(0, 240) };
    }
  });
}
