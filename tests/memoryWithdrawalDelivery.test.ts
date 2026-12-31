import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// F-020: a failed DELETE resolved after a console warning, so a removed file stayed live in
// canonical Memory with no durable record of the removal. The removal is now journaled before
// the request, completed only on confirmation (or 404: nothing retained), retried after a
// later success or by the Memory Recover action, and superseded by a newer capture.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-withdrawal-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'withdrawal-disposable-world-memory-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { WorldMemoryWithdrawalDelivery } = await import('../src/features/unified-memory/runtime/worldMemoryWithdrawalDelivery');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;

// Same contract as EncryptedDeliveryJournal: one row per source, token-guarded completion.
const rows = new Map<string, { token: string; packet: any; updatedAt: number; failureCode?: string }>();
const journal = {
  async stage(packet: any, token: string) { rows.set(packet.id, { token, packet, updatedAt: Date.now() + rows.size }); return true; },
  async complete(id: string, token: string) { if (rows.get(id)?.token !== token) return false; rows.delete(id); return true; },
  async cancel(id: string) { return rows.delete(id); },
  async status() { const failureCounts: Record<string, number> = {}; for (const row of rows.values()) if (row.failureCode) failureCounts[row.failureCode] = (failureCounts[row.failureCode] || 0) + 1; return { items: rows.size, bytes: 0, ids: [...rows.keys()], failureCounts }; },
  async requireRecovery(id: string, token: string, failureCode: string) { const row = rows.get(id); if (row?.token !== token) return false; row.failureCode = failureCode; return true; },
  async recover(limit = 20, pendingOnly = false) { return [...rows.values()].filter((row) => !pendingOnly || !row.failureCode).sort((a, b) => a.updatedAt - b.updatedAt).slice(0, limit).map((row) => ({ id: row.packet.id, token: row.token, packet: row.packet, state: row.failureCode ? 'recovery' as const : 'pending' as const })); },
};
let available = false, refuse = false;
const send = async (sourceId: string, options: { reason: string; hard: boolean }) => {
  if (!available) throw Object.assign(new Error('World memory request failed (503)'), { status: 503 });
  if (refuse) throw Object.assign(new Error('Removal refused by policy (403)'), { status: 403 });
  if (!store.deleteWorldMemorySource(sourceId, options)) throw Object.assign(new Error('World memory source not found.'), { status: 404 });
  return { ok: true };
};
const live = (id: string) => Boolean(store.getWorldMemorySourceById(id) && !store.getWorldMemorySourceById(id).deletedAt);
const retain = (id: string) => store.ingestWorldMemoryPacket({ id, title: 'Saved ' + id, sourceApp: 'files', sourceKind: 'app_data', scopeKey: 'fixture', text: 'Synthetic saved file ' + id, sensitivity: 'internal' });
try {
  const delivery = new WorldMemoryWithdrawalDelivery(journal as any, send);
  retain('wm_a'); retain('wm_b'); retain('wm_c');

  assert.equal(await delivery.withdraw('wm_a', 'client_source_removed', false), 'pending', 'Memory unavailable: the removal is held, not forgotten');
  assert.ok(live('wm_a'), 'the canonical record is still live');
  const held = await delivery.status();
  assert.equal(held.waiting, 1); assert.match(held.error || '', /kept on this device and will be retried/);
  assert.equal(await delivery.withdraw('wm_b', 'client_source_removed', false), 'pending');

  available = true;
  assert.equal(await delivery.withdraw('wm_c', 'client_source_removed', false), 'withdrawn');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(live('wm_a') || live('wm_b') || live('wm_c'), false, 'a later success retries every held removal');
  assert.deepEqual(await delivery.status(), { waiting: 0, held: 0, failureCounts: {}, error: null });

  assert.equal(await delivery.withdraw('wm_never_retained', 'client_source_removed', false), 'withdrawn', '404: nothing retained, nothing left to withdraw');

  // A newer capture of the same source supersedes an unsent removal.
  available = false; retain('wm_d');
  await delivery.withdraw('wm_d', 'client_source_removed', false);
  await delivery.supersede('wm_d');
  available = true;
  assert.equal(await delivery.recover(), 0);
  assert.ok(live('wm_d'), 'the newer capture is not withdrawn by the stale removal');

  // Explicit Recover action.
  available = false; retain('wm_e');
  await delivery.withdraw('wm_e', 'client_source_removed', false);
  available = true;
  assert.equal(await delivery.recover(), 1); assert.equal(live('wm_e'), false);

  // A refused removal (403) is held with its reason, not retried forever; automatic retries skip it; Recover retries it.
  retain('wm_g'); refuse = true;
  assert.equal(await delivery.withdraw('wm_g', 'client_source_removed', false), 'held');
  let refused = await delivery.status();
  assert.deepEqual([refused.waiting, refused.held, refused.failureCounts], [0, 1, { 'removal-refused-403': 1 }]);
  assert.match(refused.error || '', /Memory refused a removal/);
  retain('wm_h'); assert.equal(await delivery.withdraw('wm_h', 'client_source_removed', false), 'held');
  refuse = false; retain('wm_i');
  assert.equal(await delivery.withdraw('wm_i', 'client_source_removed', false), 'withdrawn');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(live('wm_g') && live('wm_h'), 'automatic retries leave held removals for the operator');
  assert.equal(await delivery.recover(), 2); assert.equal(live('wm_g') || live('wm_h'), false);
  refused = await delivery.status(); assert.deepEqual([refused.waiting, refused.held, refused.error], [0, 0, null]);

  // Without durable storage the failure is reported, never silent.
  const fragile = new WorldMemoryWithdrawalDelivery({ ...journal, stage: async () => { throw new Error('unavailable'); } } as any, async () => { throw Object.assign(new Error('503'), { status: 503 }); });
  assert.equal(await fragile.withdraw('wm_f', 'client_source_removed', false), 'failed');
  assert.match((await fragile.status()).error || '', /could not be kept on this device/);
  console.log('Memory removals are journaled, retried and confirmed; a newer capture supersedes an unsent removal.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
