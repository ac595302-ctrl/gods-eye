import {sourcePolicyExpiry} from '../../adapter/sourcePolicy';
import type Database from "better-sqlite3";
import type { WorldMemoryObject } from "../../../../types/worldMemory";

export const ENTITY_IDENTITY_POLICY = "anchored-identity/v2";

/** Preserve the proposal verbatim in the admission receipt. Identity candidates
 * and conflict checks must see only the admissible namespaced identifiers. */
export function withoutIdentityAnchors(values: Record<string, string> = {}) {
  return Object.fromEntries(Object.entries(values).filter(([key]) =>
    !Object.hasOwn(schemes, key.toLowerCase().replace(/[-_]/g, ""))));
}
type EntityInput = Partial<WorldMemoryObject> &
  Pick<WorldMemoryObject, "kind" | "displayLabel">;
export type IdentityAnchor = { scheme: string; value: string };
const schemes: Record<string, [string, RegExp]> = {
  wikidata: ["wikidata", /^Q[1-9][0-9]*$/],
  wikidataid: ["wikidata", /^Q[1-9][0-9]*$/],
  lei: ["lei", /^[A-Z0-9]{20}$/],
  orcid: ["orcid", /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/],
  isni: ["isni", /^\d{15}[\dX]$/],
};
/** Identity anchors are namespaced references, never verification of source claims.
 * URLs, surnames, tickers and arbitrary model fields are not global person IDs. */
export function identityAnchors(
  identifiers: Record<string, string> = {},
): IdentityAnchor[] {
  return Object.entries(identifiers)
    .flatMap(([key, raw]) => {
      const scheme = schemes[key.toLowerCase().replace(/[-_]/g, "")];
      if (!Array.isArray(scheme) || typeof raw !== "string") return [];
      const value = raw
        .trim()
        .replace(/^https?:\/\/(?:www\.)?wikidata.org\/entity\//i, "")
        .toUpperCase();
      return scheme[1].test(value) ? [{ scheme: scheme[0], value }] : [];
    })
    .slice(0, 16);
}
export const normalizeEntityAlias = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
export function entityClass(input: EntityInput) {
  const subtype = String(
    input.subtype || input.metadata?.objectType || "",
  ).toLowerCase();
  if (/^(person|human|individual)$/.test(subtype)) return "person";
  if (/^(organization|company|corporation|agency|institution)$/.test(subtype))
    return "organization";
  return subtype;
}
function suffix(label: string) {
  return normalizeEntityAlias(label)
    .match(/(?:^| )(jr|junior|sr|senior|ii|iii|iv)$/)?.[1]
    ?.replace("junior", "jr")
    .replace("senior", "sr");
}
export function entityIdentityConflict(
  left: EntityInput,
  right: EntityInput,
): string | null {
  const a = entityClass(left),
    b = entityClass(right);
  if (a && b && a !== b) return "Entity classifications differ.";
  if (
    a === "person" &&
    suffix(left.displayLabel) !== suffix(right.displayLabel) &&
    (suffix(left.displayLabel) || suffix(right.displayLabel))
  )
    return "Person suffixes require separate identity review.";
  const anchors = identityAnchors(left.identifiers);
  for (const anchor of identityAnchors(right.identifiers)) {
    if (
      anchors.some(
        (other) =>
          other.scheme === anchor.scheme && other.value !== anchor.value,
      )
    )
      return `Conflicting ${anchor.scheme} identity anchors.`;
  }
  if ((left.projectId || null) !== (right.projectId || null))
    return "Project scope differs.";
  if ((left.datasetId || null) !== (right.datasetId || null))
    return "Dataset scope differs.";
  return null;
}
export function rowIdentity(row: any): EntityInput {
  return {
    kind: row.kind,
    subtype: row.subtype,
    displayLabel: row.display_label,
    identifiers: JSON.parse(row.identifiers_json || "{}"),
    metadata: JSON.parse(row.metadata_json || "{}"),
    projectId: row.project_id,
    datasetId: row.dataset_id,
  };
}
export function synchronizeEntityIdentity(
  db: Database.Database,
  objectId: string,
  admitted: readonly IdentityAnchor[] = [],
) {
  // Reindex only anchors with authority. The record's identifiers historically
  // also included proposals from extraction. Editing a note, restoring a split
  // or merging two records must not approve those proposals as a side effect.
  const previous = db.prepare(
    "SELECT scheme,value FROM intel_world_memory_identity_anchors WHERE object_id=? AND scheme NOT IN ('approved_alias','search_alias')",
  ).all(objectId) as IdentityAnchor[];
  const trusted = [...previous, ...admitted];
  synchronizeEntitySearchAliases(db,objectId);
  const row = db
    .prepare("SELECT * FROM intel_world_memory_objects WHERE id=?")
    .get(objectId) as any;
  db.prepare(
    "DELETE FROM intel_world_memory_identity_anchors WHERE object_id=? AND scheme NOT IN ('approved_alias','search_alias')",
  ).run(objectId);
  if (!row || row.kind !== "entity" || row.deleted_at) return;
  const put = db.prepare(
    "INSERT OR IGNORE INTO intel_world_memory_identity_anchors(object_id,scheme,value) VALUES(?,?,?)",
  );
  for (const anchor of identityAnchors(
    JSON.parse(row.identifiers_json || "{}"),
  ))
    if (trusted.some(({ scheme, value }) => anchor.scheme === scheme && anchor.value === value)) {
      put.run(objectId, anchor.scheme, anchor.value);
    }
}
/** Lexical discovery only. These terms are deliberately excluded from
 * findAnchoredEntity and never authorize identity admission or merging. */
export function synchronizeEntitySearchAliases(db:Database.Database,objectId:string){
  db.prepare("DELETE FROM intel_world_memory_identity_anchors WHERE object_id=? AND scheme='search_alias'").run(objectId);
  const row=db.prepare('SELECT kind,subtype,display_label,aliases_json,deleted_at FROM intel_world_memory_objects WHERE id=?').get(objectId) as any;
  if(!row||row.kind!=='entity'||row.deleted_at||!['person','organization','company','instrument'].includes(row.subtype))return;
  const terms=new Set<string>();
  for(const name of [row.display_label,...JSON.parse(row.aliases_json||'[]')].slice(0,32)){
    const text=normalizeEntityAlias(String(name));if(!text)continue;
    terms.add(text);for(const token of text.split(' '))if(token.length>=2)terms.add(token);
  }
  const put=db.prepare("INSERT OR IGNORE INTO intel_world_memory_identity_anchors(object_id,scheme,value) VALUES(?,'search_alias',?)");
  for(const term of [...terms].slice(0,96))put.run(objectId,term);
}
// An index hit is a candidate. Authority comes from an operator alias or
// an admitted receipt for this particular normalized identifier. A different
// source on the same record cannot keep a withdrawn identifier authoritative.
export function currentIdentityAnchor(db:Pick<Database.Database,'prepare'>,objectId:string,anchor:IdentityAnchor) {
  if(anchor.scheme==='approved_alias')return true;
  const rows=db.prepare(`SELECT a.identifiers_json,a.source_id,r.proposed,
      s.id live_id,s.sensitivity,json_extract(s.metadata_json,'$.policyEnvelope') envelope
    FROM intel_world_memory_identity_admissions a INDEXED BY idx_wm_anchor_receipt_object
    CROSS JOIN intel_world_memory_identifier_receipts r ON r.admission_key=a.admission_key AND r.proposed=0
    LEFT JOIN intel_world_memory_sources s ON s.id=a.source_id AND s.deleted_at IS NULL
      AND s.quarantine_status='clear' AND s.content_hash=r.source_version
      AND json_extract(s.metadata_json,'$.worldMemoryDelivery.generation') IS r.generation
      AND json_extract(s.metadata_json,'$.worldMemoryDelivery.policyRevision') IS r.policy_revision
      AND EXISTS(SELECT 1 FROM intel_world_memory_object_sources os
        WHERE os.object_id=a.object_id AND os.source_id=s.id)
    WHERE a.object_id=? AND a.policy='anchored-identity/v2' AND a.identifiers_json<>'{}' LIMIT 129`).all(objectId) as
    {identifiers_json:string;source_id:string|null;proposed:number|null;live_id:string|null;sensitivity:string|null;envelope:string|null}[];
  // Positive support is sufficient. An incomplete negative remains ambiguous.
  const supported=rows.slice(0,128).some(row=>{
    if(row.proposed!==0)return false;
    if(row.source_id!==null){
      if(!row.live_id||!row.envelope||!['internal','public'].includes(row.sensitivity||''))return false;
      const policy=JSON.parse(row.envelope);
      if(!policy||policy.version!==1||policy.approvedBy!=='server_policy_v1'||policy.sensitivity!==row.sensitivity
         ||!Number.isFinite(Date.parse(policy.approvedAt))||!['indefinite','30_days','1_year'].includes(policy.retention)
         ||(policy.expiresAt!=null&&!Number.isFinite(Date.parse(policy.expiresAt)))
         ||!Array.isArray(policy.allowedApplications)||!policy.allowedApplications.includes('neural-map'))return false;
      const until=sourcePolicyExpiry(policy);
      if(until&&Date.parse(until)<=Date.now())return false;
    }
    return identityAnchors(JSON.parse(row.identifiers_json)).some(hit=>hit.scheme===anchor.scheme&&hit.value===anchor.value);
  });
  return supported?true:rows.length>128?null:false;
}
export function findAnchoredEntity(db: Database.Database, input: EntityInput) {
  if (input.kind !== "entity" || input.reviewStatus === "rejected") return null;
  const anchors = identityAnchors(input.identifiers);
  if (!anchors.length) {
    const alias = normalizeEntityAlias(input.displayLabel);
    // A searchable surname is not enough context to admit a new person mention
    // into that identity, even if a unique current alias result exists.
    if (entityClass(input) === "person" && alias.split(" ").length < 2)
      return null;
    anchors.push({ scheme: "approved_alias", value: alias });
  }
  // From the anchors to the records. Left to choose, the planner went the other way for a mention with two or more
  // identifiers: it opened every entity in the store and asked each one for its anchors (21 Dec 2026).
  const rows = db
    .prepare(
      `WITH wanted(scheme,value) AS (VALUES ${anchors.map(() => "(?,?)").join(",")}),
    hits(id,scheme,value) AS MATERIALIZED (SELECT DISTINCT a.object_id,a.scheme,a.value FROM wanted w CROSS JOIN intel_world_memory_identity_anchors a INDEXED BY idx_memory_identity_anchor_lookup ON a.scheme=w.scheme AND a.value=w.value)
    SELECT o.*,hits.scheme AS matched_scheme,hits.value AS matched_value FROM hits CROSS JOIN intel_world_memory_objects o ON o.id=hits.id WHERE o.deleted_at IS NULL
    AND o.kind='entity' AND o.canonical_key NOT LIKE 'operator-entity:%' AND o.review_status!='rejected' AND o.quarantine_status='clear' LIMIT 33`,
    )
    .all(
      ...anchors.flatMap((anchor) => [anchor.scheme, anchor.value]),
    ) as any[];
  if (rows.length >= 33) return null;
  // Conflicts and ambiguous clusters do not pick a winner by score or row order.
  const candidates=new Map<string,any>();
  for(const row of rows){
    if(candidates.has(row.id))continue;
    const current=currentIdentityAnchor(db,row.id,{scheme:row.matched_scheme,value:row.matched_value});
    if(current===null)return null;
    if(current)candidates.set(row.id,row);
  }
  const eligible = [...candidates.values()].filter(
    (row) => !entityIdentityConflict(rowIdentity(row), input),
  );
  return eligible.length === 1 ? eligible[0] : null;
}
