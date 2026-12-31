import type Database from 'better-sqlite3';

// An argument internal to the server. Never obtain this from a transport field.
export const editorCreation = Symbol('entity-editor-create');
type Db = Pick<Database.Database,'prepare'>;
export function editorKey(input: unknown) {
  return typeof input === 'string' &&
    (input.startsWith('operator-link:') || input.startsWith('hierarchy:operator_branch:'));
}
export function editorCollision():never {
  throw Object.assign(Error('Review this connection in Memory before changing it.'), {statusCode:409});
}

/** A correction can rebind both records and all their incident edges. Do
 * not retarget a private annotation or a named operator assertion implicitly. */
export function checkEditorOwnership(db:Db,ids:readonly string[]) {
  const annotation=db.prepare('SELECT 1 FROM intel_world_memory_entity_edits WHERE object_id=?');
  const incident=db.prepare(`SELECT 1 FROM intel_world_memory_relations
    WHERE (source_object_id=? OR target_object_id=?) AND deleted_at IS NULL
    AND (hierarchy_scheme='operator_branch' OR relation_key GLOB 'operator-link:*') LIMIT 1`);
  for(const id of ids)if(annotation.get(id)||incident.get(id,id))
    throw Object.assign(Error('An edited record or connection requires review before changing its identity.'), {statusCode:409});
}
