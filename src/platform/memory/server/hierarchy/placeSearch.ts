import type Database from 'better-sqlite3';
import { ARTICLE_PLACE_RESOLVER_VERSION, isCurrentArticlePlace, type ArticlePlaceResult } from '../../../../features/world-map/runtime/geographic-data/articlePlace';
import { countryPlaceId, isPlacePath, normalizePlaceName } from '../../../../shared/placePath';
export { isPlaceQuery } from '../../../../shared/placePath';

/** A derived index of the primary reported place held in revision metadata.
 * No profile scan on migration. The existing resumable maintenance pass fills
 * at most four steps per revision, atomically with the versioned result.
 * No source text, copy of the article, person association or event assertion.
 * A future resolver invalidates earlier steps until the sweep replaces them. */
export function createPlaceIndex(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS intel_news_place_index(
      revision_id TEXT NOT NULL REFERENCES intel_news_article_revisions(id) ON DELETE CASCADE,
      depth INTEGER NOT NULL CHECK(depth BETWEEN 0 AND 3),
      place_key TEXT NOT NULL, term TEXT NOT NULL, resolver TEXT NOT NULL,
      PRIMARY KEY(revision_id, depth)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_news_place_term ON intel_news_place_index(term);
    CREATE INDEX IF NOT EXISTS idx_news_place_key ON intel_news_place_index(place_key);
  `);
}

/** The regular bounded sweep can repair a partial restore even when the
 * resolver version did not change. The primary key limits this to four rows. */
export function placeIndexCurrent(db: Database.Database) {
  const read = db.prepare('SELECT depth, place_key, term, resolver FROM intel_news_place_index WHERE revision_id=? ORDER BY depth');
  return (revisionId:string, result:unknown):boolean => {
    if (!isCurrentArticlePlace(result)) return false;
    const expected = result.place?.placePath ?? [];
    const rows = read.all(revisionId) as Array<{depth:number;place_key:string;term:string;resolver:string}>;
    return rows.length === expected.length && expected.every((step,i) => rows[i].depth === i &&
      rows[i].resolver === result.resolverVersion && rows[i].place_key === step.id && rows[i].term === normalizePlaceName(step.label));
  };
}

export function placeIndexWriter(db: Database.Database) {
  const clear = db.prepare('DELETE FROM intel_news_place_index WHERE revision_id=?');
  const insert = db.prepare('INSERT INTO intel_news_place_index(revision_id,depth,place_key,term,resolver) VALUES(?,?,?,?,?)');
  return (revisionId:string, result:ArticlePlaceResult) => {
    clear.run(revisionId);
    if (!isCurrentArticlePlace(result) || !result.place?.spans.length || !isPlacePath(result.place.placePath)) return;
    // Broad labels are known as mentions at their named level only. An
    // uncertain city match is never silently made a trusted country match.
    if (result.status !== 'resolved' && result.place.placePath[0].level === 'locality') return;
    result.place.placePath.forEach((step, depth) => {
      insert.run(revisionId, depth, step.id, normalizePlaceName(step.label), result.resolverVersion);
    });
  };
}

/** Deliberately separate from text: and from entity alias matching. A plain
 * place label can have several namesakes. A comma adds a required ancestor
 * on the very same path. The registry key selects one specific identity. */
export function placeRevisionPredicate(params:unknown[], query:string) {
  const terms = query.slice(query.indexOf(':') + 1).split(',').map(term => term.trim());
  if (terms.length > 4 || terms.some(term => !normalizePlaceName(term) || term.length > 160)) {
    return '0';
  }
  const compare = (alias:string, term:string) => {
    const key = term.startsWith('registry:') ? term : countryPlaceId(term.toUpperCase());
    if (key) {
      params.push(key);
      return alias + '.place_key=?';
    }
    const normalized = normalizePlaceName(term);
    const shorthand = new Map([['usa','united states'],['us','united states'],['uk','united kingdom'],['la habana','havana'],['bahia de guantanamo','guantanamo bay']]);
    params.push(shorthand.get(normalized) ?? normalized);
    return alias + '.term=?';
  };
  const matches = [compare('geo', terms[0])];
  params.push(ARTICLE_PLACE_RESOLVER_VERSION);
  matches.push('geo.resolver=?');
  if (query.startsWith('place-exact:')) matches.push('geo.depth=0');
  for (const term of terms.slice(1)) {
    matches.push(`EXISTS(SELECT 1 FROM intel_news_place_index parent WHERE parent.revision_id=geo.revision_id
      AND parent.depth>geo.depth AND parent.resolver=geo.resolver AND ${compare('parent',term)})`);
  }
  return matches.join(' AND ');
}

export function pushPlaceQuery(clauses:string[], params:unknown[], query:string) {
  const condition = placeRevisionPredicate(params,query);
  // Match a live, admitted publication's own presented revision. A previous
  // receipt for the same URL, a mention on a person, or a withdrawn projection
  // cannot contribute. The enclosing catalog adds operator/model policy,
  // provenance, exact IDs, kinds and pagination to this ID set.
  clauses.push(`o.id IN (
    SELECT publication.id FROM intel_news_place_index geo
    CROSS JOIN intel_news_memory_projections projection ON projection.revision_id=geo.revision_id AND projection.projection_policy='candidate_only'
    CROSS JOIN intel_world_memory_sources receipt ON receipt.id=projection.world_memory_source_id
    CROSS JOIN intel_world_memory_promotion_decisions decision INDEXED BY idx_memory_promotion_batch_target
      ON decision.batch_id=projection.promotion_batch_id AND decision.candidate_type='object'
    CROSS JOIN intel_world_memory_objects publication ON publication.id=decision.canonical_target_id
    WHERE ${condition}
      AND projection.status='projected' AND projection.review_status='approved' AND projection.promoted_at IS NOT NULL
      AND receipt.deleted_at IS NULL AND receipt.quarantine_status='clear'
      AND coalesce(julianday(json_extract(receipt.metadata_json,'$.policyEnvelope.expiresAt'))<=julianday('now'),0)=0
      AND publication.kind='evidence' AND publication.deleted_at IS NULL AND publication.review_status<>'rejected'
      AND coalesce(publication.quarantine_status,'clear')='clear'
      AND json_extract(publication.metadata_json,'$.canonicalRevisionId')=geo.revision_id
      AND json_extract(publication.metadata_json,'$.upstreamId') IN ('canonical-news-revision:'||geo.revision_id,
        'canonical-news-article:'||json_extract(publication.metadata_json,'$.canonicalArticleId'))
      AND json_extract(receipt.metadata_json,'$.canonicalRevisionId')=geo.revision_id
  )`);
}
