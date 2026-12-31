import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { godsEyeDataPath } from '../../../../server/dataDirectory';
import type { IntelPluginChange, IntelPluginControl, IntelPluginOption } from '../../../../shared/intelCodexPlugins';
import { ResearchError } from './researchError';

const connector = z.string().regex(/^(?:connector_|asdk_app_)[A-Za-z0-9_-]{1,160}$/);
const ids = z.array(connector).max(100).refine(items => new Set(items).size === items.length);
export const intelPluginChange = z.discriminatedUnion('enabled', [
  z.object({ enabled: z.literal(false) }).strict(),
  z.object({ enabled: z.literal(true), ticket: z.string().uuid(), selected: ids }).strict(),
]);
const flags = z.object({
  version: z.literal(1), revision: z.string().uuid(), owner: z.string().regex(/^[a-f0-9]{64}$/),
  enabled: z.boolean(), selected: ids,
}).strict();
type Saved = z.infer<typeof flags>;
export type Discovery = { owner: string; items: IntelPluginOption[] };
export interface IntelPluginAccess extends IntelPluginControl {
  invalidate(): void;
  watch(listener: () => void): () => void;
  selected(binding: string, owner: string | undefined): string[];
}

/** Explicit snapshot of a person's choices. Future installs never inherit permission. */
export function createIntelPluginAccess(discover: (signal: AbortSignal) => Promise<Discovery>,
  file = godsEyeDataPath('intel-codex-access.json')): IntelPluginAccess {
  const read = (): Saved | undefined => {
    try {
      const info = fs.lstatSync(file);
      if (!info.isFile() || info.size > 24_576) return;
      return flags.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch { return undefined; }
  };
  let saved = read();
  const tickets = new Map<string, { discovery: Discovery; until: number }>();
  const watchers = new Set<() => void>();
  const state = () => ({ enabled: saved?.enabled === true, count: saved?.enabled ? saved.selected.length : 0 });
  let generation = 0;
  const invalidate = () => { generation++; tickets.clear(); for (const listener of watchers) listener(); };
  const commit = (next: Saved) => {
    const body = JSON.stringify(flags.parse(next));
    const temporary = file + '.' + randomUUID() + '.tmp';
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try {
      fs.writeFileSync(temporary, body, { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, file);
    } finally { fs.rmSync(temporary, { force: true }); }
    saved = next;
    invalidate();
    return state();
  };
  const stale = () => new ResearchError('plugin_catalog_stale', 'The Codex plugin list changed. Refresh to choose again.', 409);
  return {
    state, invalidate,
    watch(listener) { watchers.add(listener); return () => { watchers.delete(listener); }; },
    binding() { return saved?.enabled && saved.selected.length ? saved.revision : undefined; },
    selected(binding, owner) {
      return saved?.enabled && saved.revision === binding && saved.owner === owner ? saved.selected.slice() : [];
    },
    async catalog(signal) {
      const start = generation;
      const discovery = await discover(signal);
      if (start !== generation || signal.aborted) throw stale();
      const ticket = randomUUID();
      if (tickets.size >= 8) tickets.delete(tickets.keys().next().value!);
      tickets.set(ticket, { discovery, until: Date.now() + 300_000 });
      const same = saved?.owner === discovery.owner;
      const selected = discovery.items.filter(item => same && saved?.selected.includes(item.id)).map(item => item.id);
      return { enabled: same && saved?.enabled === true, count: selected.length, ticket, selected, items: discovery.items };
    },
    save(change: IntelPluginChange) {
      if (!change.enabled) {
        if (!saved?.enabled) { invalidate(); return state(); }
        return commit({ ...saved, enabled: false, revision: randomUUID() });
      }
      const snapshot = tickets.get(change.ticket);
      if (!snapshot || snapshot.until < Date.now()) throw stale();
      const choices = new Set(snapshot.discovery.items.map(item => item.id));
      if (change.selected.some(id => !choices.has(id))) throw stale();
      const result = commit({ version: 1, revision: randomUUID(), enabled: true, owner: snapshot.discovery.owner,
        selected: [...change.selected].sort() });
      // Keep just this editor's catalog valid until it expires. Other open windows must reload.
      tickets.set(change.ticket, snapshot);
      return result;
    },
  };
}
