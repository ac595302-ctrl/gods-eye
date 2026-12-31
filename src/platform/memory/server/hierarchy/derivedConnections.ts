import type Database from 'better-sqlite3';

/** Derived connections between organisations through their people (news program pass 2, 4 Dec 2026).
 *
 * Example: Jensen Huang is affiliated with NVIDIA, Donald Trump holds an office in the US government, and Memory records
 * a relation between Huang and Trump. NVIDIA's record then shows "US government, through Huang - Trump".
 *
 * Computed when read, never stored: the result names every recorded relation it rests on, so the operator can open the
 * evidence. It is an association through people, not a relation between the organisations, and not causation. */

/** Ordinary relations that say a person belongs to an organisation (the person record type's affiliation slot). */
export const AFFILIATION_RELATION_TYPES = ['member_of', 'works_for', 'employed_by', 'affiliated_with', 'leads'] as const;
export const AFFILIATION_SCHEMES = ['affiliation', 'government_office'] as const;
export const DERIVED_CONNECTION_LIMITS = { members: 120, peerRelations: 600, connections: 12, viaPerConnection: 6 } as const;

export interface DerivedConnectionVia { memberId: string; memberLabel: string; peerId: string; peerLabel: string; relationId: string; relationType: string; relationLabel: string }
export interface DerivedConnection {
  kind: 'derived_member_connection';
  /** The other organisation. */
  objectId: string;
  label: string;
  /** Recorded person-to-person relations the connection rests on (the first few). */
  via: DerivedConnectionVia[];
  viaCount: number;
}
export interface DerivedConnections { connections: DerivedConnection[]; members: number; membersComplete: boolean; relationsComplete: boolean }

const LIVE_RELATION = `r.deleted_at IS NULL AND r.status <> 'rejected' AND COALESCE(r.epistemic_status,'provisional') NOT IN ('disputed','rejected','superseded') AND COALESCE(r.quarantine_status,'clear') = 'clear'`;
const LIVE_OBJECT = (alias: string) => `${alias}.deleted_at IS NULL AND COALESCE(${alias}.quarantine_status,'clear') = 'clear' AND COALESCE(${alias}.review_status,'') <> 'rejected'`;
const affiliationFilter = `((r.hierarchy_scheme IN (${AFFILIATION_SCHEMES.map(s => `'${s}'`).join(',')})) OR (r.hierarchy_scheme IS NULL AND r.relation_type IN (${AFFILIATION_RELATION_TYPES.map(t => `'${t}'`).join(',')})))`;

/** The organisations an organisation is connected to through relations between their people. Empty for a person or
 * a record without affiliated people. Bounded; the flags say when a limit was reached. */
export function readDerivedConnections(db: Database.Database, objectId: string): DerivedConnections {
  const limits = DERIVED_CONNECTION_LIMITS;
  const root = db.prepare(`SELECT o.id, o.subtype FROM intel_world_memory_objects o WHERE o.id = ? AND ${LIVE_OBJECT('o')}`).get(objectId) as { id: string; subtype: string | null } | undefined;
  if (!root || root.subtype === 'person') return { connections: [], members: 0, membersComplete: true, relationsComplete: true };
  const memberRows = db.prepare(`SELECT DISTINCT o.id, o.display_label label FROM intel_world_memory_relations r INDEXED BY idx_world_memory_relations_target
    JOIN intel_world_memory_objects o ON o.id = r.source_object_id
    WHERE r.target_object_id = ? AND ${affiliationFilter} AND ${LIVE_RELATION} AND o.subtype = 'person' AND ${LIVE_OBJECT('o')}
    LIMIT ?`).all(objectId, limits.members + 1) as Array<{ id: string; label: string }>;
  const members = memberRows.slice(0, limits.members);
  if (!members.length) return { connections: [], members: 0, membersComplete: true, relationsComplete: true };
  const memberIds = new Set(members.map(member => member.id));
  const memberLabel = new Map(members.map(member => [member.id, member.label]));
  // Person-to-person relations of these members, in either direction. Affiliation and hierarchy edges are not peers.
  const json = JSON.stringify(members.map(member => member.id));
  const notAffiliation = `r.hierarchy_scheme IS NULL AND r.relation_type NOT IN (${AFFILIATION_RELATION_TYPES.map(t => `'${t}'`).join(',')}) AND ${LIVE_RELATION} AND p.subtype = 'person' AND ${LIVE_OBJECT('p')}`;
  const peerRows = db.prepare(`SELECT * FROM (
      SELECT r.id, r.relation_type type, r.label rlabel, r.source_object_id a, r.target_object_id b, p.id peer, p.display_label peerLabel
      FROM json_each(@members) m CROSS JOIN intel_world_memory_relations r INDEXED BY idx_world_memory_relations_source ON r.source_object_id = m.value
      JOIN intel_world_memory_objects p ON p.id = r.target_object_id WHERE ${notAffiliation}
    UNION ALL
      SELECT r.id, r.relation_type type, r.label rlabel, r.source_object_id a, r.target_object_id b, p.id peer, p.display_label peerLabel
      FROM json_each(@members) m CROSS JOIN intel_world_memory_relations r INDEXED BY idx_world_memory_relations_target ON r.target_object_id = m.value
      JOIN intel_world_memory_objects p ON p.id = r.source_object_id WHERE ${notAffiliation}
    ) LIMIT @limit`).all({ members: json, limit: limits.peerRelations + 1 }) as Array<{ id: string; type: string; rlabel: string; a: string; b: string; peer: string; peerLabel: string }>;
  const peers = peerRows.slice(0, limits.peerRelations).filter(row => !memberIds.has(row.peer));
  if (!peers.length) return { connections: [], members: members.length, membersComplete: memberRows.length <= limits.members, relationsComplete: peerRows.length <= limits.peerRelations };
  // The peers' organisations, other than this one.
  const peerJson = JSON.stringify([...new Set(peers.map(row => row.peer))]);
  const orgRows = db.prepare(`SELECT DISTINCT r.source_object_id person, o.id org, o.display_label label
    FROM json_each(?) m CROSS JOIN intel_world_memory_relations r INDEXED BY idx_world_memory_relations_source ON r.source_object_id = m.value
    JOIN intel_world_memory_objects o ON o.id = r.target_object_id
    WHERE ${affiliationFilter} AND ${LIVE_RELATION}
      AND o.id <> ? AND COALESCE(o.subtype,'') <> 'person' AND ${LIVE_OBJECT('o')}`).all(peerJson, objectId) as Array<{ person: string; org: string; label: string }>;
  const orgsByPerson = new Map<string, Array<{ org: string; label: string }>>();
  for (const row of orgRows) orgsByPerson.set(row.person, [...(orgsByPerson.get(row.person) || []), { org: row.org, label: row.label }]);
  const byOrg = new Map<string, DerivedConnection>();
  for (const row of peers) {
    const member = memberIds.has(row.a) ? row.a : row.b;
    for (const { org, label } of orgsByPerson.get(row.peer) || []) {
      const connection = byOrg.get(org) || { kind: 'derived_member_connection' as const, objectId: org, label, via: [], viaCount: 0 };
      connection.viaCount += 1;
      if (connection.via.length < limits.viaPerConnection) connection.via.push({ memberId: member, memberLabel: memberLabel.get(member) || member, peerId: row.peer, peerLabel: row.peerLabel, relationId: row.id, relationType: row.type, relationLabel: row.rlabel });
      byOrg.set(org, connection);
    }
  }
  const connections = [...byOrg.values()].sort((a, b) => b.viaCount - a.viaCount || a.label.localeCompare(b.label)).slice(0, limits.connections);
  return { connections, members: members.length, membersComplete: memberRows.length <= limits.members, relationsComplete: peerRows.length <= limits.peerRelations };
}
