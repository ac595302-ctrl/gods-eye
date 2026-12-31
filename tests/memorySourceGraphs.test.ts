import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Per-source graph values (storage/sourceGraphs.ts, 27 Nov 2026). Synthetic, isolated store: no operator data, no
// network, no model. Expectations come from the fixture (titles, apps, the legacy row values written by hand) and
// from the store's own answers before conversion, compared with its answers after.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-source-graphs-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'source-graphs-disposable-world-memory-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const graphs = await import('../src/platform/memory/server/storage/sourceGraphs');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
const db = store.db;
const count = (sql: string, ...args: unknown[]) => Number(db.prepare(sql).get(...args).n);
try {
  const ingest = (id: string, title: string, text: string, extra: Record<string, unknown> = {}) => store.ingestWorldMemoryPacket({ id, title, sourceApp: 'global-feed', sourceKind: 'news_article',
    scopeKey: 'graph-fixture', text, tags: ['energy', 'ports'], entities: ['Port of Rotterdam', 'Shell'], sensitivity: 'public', ...extra });
  const first = ingest('wm_graph_one', 'Rotterdam port expands LNG terminal', 'The Port of Rotterdam and Shell agreed to expand the LNG terminal.');
  const second = ingest('wm_graph_two', 'Hamburg port opens rail link', 'Hamburg opened a rail link to the port.', { entities: ['Hamburg'] });

  // 1. A new ingest keeps one value per source and no per-row graph rows.
  assert.equal(count('SELECT COUNT(*) n FROM intel_world_memory_source_graphs'), 2);
  assert.equal(count('SELECT COUNT(*) n FROM intel_world_memory_nodes') + count('SELECT COUNT(*) n FROM intel_world_memory_edges'), 0);
  const one = graphs.readSourceGraphs(db, [first.source.id]).get(first.source.id)!;
  const sourceNode = one.nodes.find(node => node.kind === 'source')!;
  assert.equal(sourceNode.source_id, first.source.id);
  assert.equal(sourceNode.label, 'Rotterdam port expands LNG terminal');
  assert.ok(one.nodes.some(node => node.kind === 'app' && node.label === 'global-feed'));
  assert.ok(one.nodes.some(node => node.kind === 'tag' && node.label === 'energy'));
  assert.ok(one.edges.some(edge => edge.relation === 'from_app' && edge.source_node_key === sourceNode.node_key));
  // The value holds exactly the rows the build returned (ids and keys), with the ingest's own time on every row.
  assert.deepEqual(one.nodes.map(node => node.id).sort(), first.nodes.map((node: any) => node.id).sort());
  assert.equal(new Set(one.nodes.map(node => node.created_at)).size, 1);

  // 2. An unchanged re-ingest replies from the stored value: the same nodes and edges as the first reply.
  const replay = ingest('wm_graph_one', 'Rotterdam port expands LNG terminal', 'The Port of Rotterdam and Shell agreed to expand the LNG terminal.');
  const key = (items: any[]) => items.map(item => JSON.stringify([item.id, item.label ?? item.relation, item.weight, item.metadata])).sort();
  assert.deepEqual(key(replay.nodes), key(first.nodes));
  assert.deepEqual(key(replay.edges), key(first.edges));

  // 3. Legacy rows (a source ingested before this change) read back unchanged, from the old tables.
  const legacyId = second.source.id;
  db.prepare('DELETE FROM intel_world_memory_source_graphs WHERE source_id = ?').run(legacyId);
  const at = '2026-11-20T10:00:00.000Z', later = '2026-11-21T10:00:00.000Z';
  const insertNode = db.prepare('INSERT INTO intel_world_memory_nodes (id, source_id, node_key, label, kind, weight, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const insertEdge = db.prepare('INSERT INTO intel_world_memory_edges (id, source_id, source_node_key, target_node_key, relation, weight, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insertNode.run('wmnode_legacy_source', legacyId, 'source:' + legacyId, 'Hamburg port opens rail link', 'source', 1, '{"sourceKind":"news_article"}', at, later);
  insertNode.run('wmnode_legacy_entity', legacyId, 'entity:hamburg', 'Hamburg', 'entity', 0.85, '{"inferredType":"location","note":"ü \\u2028 \\"quoted\\""}', at, at);
  insertNode.run('wmnode_legacy_scope', legacyId, 'scope:graph-fixture', 'graph-fixture', 'scope', 0.6, '{}', at, at);
  insertEdge.run('wmedge_legacy_mentions', legacyId, 'source:' + legacyId, 'entity:hamburg', 'mentions', 0.85, '{"reason":"Hamburg port opens rail link mentions Hamburg."}', at, at);
  insertEdge.run('wmedge_legacy_scope', legacyId, 'source:' + legacyId, 'scope:graph-fixture', 'in_scope', 0.6, '{}', at, at);
  const legacy = graphs.readSourceGraphs(db, [legacyId]).get(legacyId)!;
  assert.deepEqual(legacy.nodes.map(node => [node.id, node.label, node.weight, node.created_at, node.updated_at]), [
    ['wmnode_legacy_source', 'Hamburg port opens rail link', 1, at, later],
    ['wmnode_legacy_entity', 'Hamburg', 0.85, at, at],
    ['wmnode_legacy_scope', 'graph-fixture', 0.6, at, at],
  ]);
  assert.equal(legacy.nodes[1].metadata_json, '{"inferredType":"location","note":"ü \\u2028 \\"quoted\\""}');
  assert.equal(legacy.edges.length, 2);

  // The store's answers while the source is still in the old tables.
  const before = {
    status: store.getWorldMemoryStatus(),
    exported: store.exportWorldMemoryBundle({}),
    graph: store.getWorldMemoryGraph({ includeInfrastructure: true, limit: 200 }),
    searched: store.getWorldMemoryGraph({ includeInfrastructure: true, query: 'hamburg', limit: 200 }),
  };
  assert.equal(before.status.nodeCount, one.nodes.length + 3);
  assert.ok(before.graph.nodes.some((node: any) => node.label === 'Hamburg'), 'the legacy read path sees legacy rows');
  assert.ok(before.searched.nodes.some((node: any) => node.label === 'Hamburg'));

  // 4. Conversion: lossless, checked, and the old rows are removed.
  const run = await graphs.migrateSourceGraphs(db, { pauseMs: 0 });
  assert.equal(run.converted, 1);
  assert.equal(run.kept, 0);
  assert.equal(run.rowsRemoved, 5);
  assert.equal(run.complete, true);
  assert.equal(count('SELECT COUNT(*) n FROM intel_world_memory_nodes') + count('SELECT COUNT(*) n FROM intel_world_memory_edges'), 0);
  const converted = graphs.readSourceGraphs(db, [legacyId]).get(legacyId)!;
  assert.ok(graphs.sameRows(converted, legacy), 'the stored value decodes to the exact legacy rows');
  assert.deepEqual(store.getWorldMemoryStatus().nodeCount, before.status.nodeCount);
  assert.deepEqual(store.getWorldMemoryStatus().edgeCount, before.status.edgeCount);
  const { exportedAt: _a, ...exportedBefore } = before.exported, { exportedAt: _b, ...exportedAfter } = store.exportWorldMemoryBundle({});
  assert.deepEqual(exportedAfter, exportedBefore, 'the v1 export is unchanged');
  assert.deepEqual(store.getWorldMemoryGraph({ includeInfrastructure: true, limit: 200 }), before.graph, 'the legacy graph read is unchanged');
  assert.deepEqual(store.getWorldMemoryGraph({ includeInfrastructure: true, query: 'hamburg', limit: 200 }), before.searched);
  // Running again finds nothing to do.
  assert.equal((await graphs.migrateSourceGraphs(db, { pauseMs: 0 })).converted, 0);

  // 5. A row JSON cannot hold (an infinite weight) keeps its source in the old tables, readable as before.
  const third = ingest('wm_graph_three', 'Antwerp port dredging', 'Antwerp dredging continues.', { entities: ['Antwerp'] });
  db.prepare('DELETE FROM intel_world_memory_source_graphs WHERE source_id = ?').run(third.source.id);
  insertNode.run('wmnode_inf', third.source.id, 'source:' + third.source.id, 'Antwerp port dredging', 'source', Infinity, '{}', at, at);
  const stopped = await graphs.migrateSourceGraphs(db, { pauseMs: 0 });
  assert.equal(stopped.kept, 1);
  assert.equal(stopped.converted, 0);
  assert.equal(graphs.readSourceGraphs(db, [third.source.id]).get(third.source.id)!.nodes[0].weight, Infinity);

  // 5b. With the connection's automatic checkpoint off, the caller's checkpoint runs between transactions every
  // `checkpointEverySources` converted sources and once at the end; a stop by signal does not call it.
  const extra = ['wm_graph_four', 'wm_graph_five', 'wm_graph_six'].map((id, index) => ingest(id, `Port ${index} report`, `Port ${index} text.`).source.id as string);
  const legacyRows = (id: string) => { const rows = graphs.readSourceGraphs(db, [id]).get(id)!; db.prepare('DELETE FROM intel_world_memory_source_graphs WHERE source_id = ?').run(id);
    for (const node of rows.nodes) insertNode.run(node.id, id, node.node_key, node.label, node.kind, node.weight, node.metadata_json, node.created_at, node.updated_at);
    for (const edge of rows.edges) insertEdge.run(edge.id, id, edge.source_node_key, edge.target_node_key, edge.relation, edge.weight, edge.metadata_json, edge.created_at, edge.updated_at); };
  extra.forEach(legacyRows);
  let calls = 0;
  const checkpointed = await graphs.migrateSourceGraphs(db, { pauseMs: 0, batchSources: 1, checkpointEverySources: 2, checkpoint: async () => { calls++; } });
  assert.equal(checkpointed.converted, 3);
  assert.equal(checkpointed.checkpoints, 2, 'after the second source, and once at the end for the third');
  assert.equal(calls, 2);
  legacyRows(extra[0]);
  const aborted = new AbortController(); aborted.abort();
  assert.equal((await graphs.migrateSourceGraphs(db, { signal: aborted.signal, checkpoint: async () => { calls++; } })).stoppedBy, 'signal');
  assert.equal(calls, 2, 'a stop by signal does not start a checkpoint');
  await graphs.migrateSourceGraphs(db, { pauseMs: 0 });

  // 6. A bounded run stops at its deadline and resumes from its cursor.
  assert.equal((await graphs.migrateSourceGraphs(db, { deadline: Date.now() - 1 })).stoppedBy, 'deadline');

  // 7. Deleting a source removes its graph value (foreign-key cascade, as for the old rows).
  db.prepare('DELETE FROM intel_world_memory_sources WHERE id = ?').run(first.source.id);
  assert.equal(count('SELECT COUNT(*) n FROM intel_world_memory_source_graphs WHERE source_id = ?', first.source.id), 0);

  // 8. A damaged value fails visibly rather than reading as an empty graph.
  db.prepare("UPDATE intel_world_memory_source_graphs SET graph_z = X'475A3100000000' WHERE source_id = ?").run(legacyId);
  assert.throws(() => graphs.readSourceGraphs(db, [legacyId]));
  console.log('Source graphs: one value per source, exact legacy reads, lossless checked conversion, unchanged export, status and graph read, cascade and visible damage.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
