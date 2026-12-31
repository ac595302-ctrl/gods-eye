/** Lightweight navigation projection. Evidence and saved constructs stay with their
 * existing owners; this module never copies or writes workspace contents. */
export const NEURAL_WORKSPACES_STORAGE_KEY = 'neural-map-workspaces-v1';
export interface NeuralWorkspaceSummary { id: string; name: string; updatedAt?: number; hasConstruct: boolean }
export function readNeuralWorkspaceIndex(storage: Pick<Storage, 'getItem'>): { workspaces: NeuralWorkspaceSummary[]; activeId?: string; error?: string } {
  try {
    const raw = storage.getItem(NEURAL_WORKSPACES_STORAGE_KEY);
    if (!raw) return { workspaces: [] };
    if (raw.length > 4_000_000) return { workspaces: [], error: 'Open Neural Map to browse this large workspace collection.' };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.workspaces)) return { workspaces: [], error: 'Saved map workspaces could not be listed. Open Neural Map to inspect them.' };
    const seen = new Set<string>();
    const workspaces: NeuralWorkspaceSummary[] = parsed.workspaces.flatMap((item: any) => {
      if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 200 || typeof item.name !== 'string' || !item.name.trim() || seen.has(item.id)) return [];
      seen.add(item.id);
      return [{ id: item.id, name: item.name.slice(0, 240), ...(Number.isFinite(item.updatedAt) && item.updatedAt > 0 ? { updatedAt: item.updatedAt } : {}), hasConstruct: Boolean(item.nodeConstruct) }];
    });
    return { workspaces, ...(workspaces.some(item => item.id === parsed.activeId) ? { activeId: parsed.activeId } : {}) };
  } catch { return { workspaces: [], error: 'Saved map workspaces could not be read. No saved work was changed.' }; }
}

/** A new map's default name: one past the highest "Investigation N" in use. Naming by list length
 * repeated a name after a map was deleted (two maps both called "Investigation 5"). */
export function nextInvestigationName(names: readonly string[]) {
  const taken = new Set(names.map(name => name.trim().toLowerCase()));
  let next = 1 + names.reduce((max, name) => { const match = /^investigation\s+(\d+)$/i.exec(name.trim()); return match ? Math.max(max, Number(match[1])) : max; }, 0);
  if (next < names.length + 1) next = names.length + 1;
  while (taken.has(`investigation ${next}`)) next += 1;
  return `Investigation ${next}`;
}

/** Labels that tell maps with the same name apart ("Investigation 5", "Investigation 5 · 2"), in list
 * order, without renaming the saved workspaces. */
export function workspaceDisplayNames(workspaces: ReadonlyArray<{ id: string; name: string }>) {
  const seen = new Map<string, number>(), labels = new Map<string, string>();
  for (const workspace of workspaces) {
    const key = workspace.name.trim().toLowerCase(), count = (seen.get(key) || 0) + 1;
    seen.set(key, count);
    labels.set(workspace.id, count > 1 ? `${workspace.name} · ${count}` : workspace.name);
  }
  return labels;
}

/** Renames one saved map in its own index. Contents are not read or written; an open map hears about it. */
export function renameNeuralWorkspace(storage: Pick<Storage, 'getItem' | 'setItem'>, id: string, name: string) {
  const next = name.replace(/\s+/g, ' ').trim().slice(0, 240);
  if (!next) return false;
  try {
    const parsed = JSON.parse(storage.getItem(NEURAL_WORKSPACES_STORAGE_KEY) || '{}');
    const item = Array.isArray(parsed.workspaces) ? parsed.workspaces.find((value: any) => value?.id === id) : undefined;
    if (!item) return false;
    item.name = next;
    storage.setItem(NEURAL_WORKSPACES_STORAGE_KEY, JSON.stringify(parsed));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('neural-map:workspace-renamed', { detail: { id, name: next } }));
    return true;
  } catch { return false; }
}
