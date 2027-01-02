import { useAppStore, type AppData } from '../../../store/useAppStore';
import { isStepKind, type Flow, type FlowListItem } from './flowModel';
import { flowRequest, restoreSavedFlow } from './flowClient';
import { OLD_COLLECTIONS, type OldRecord } from './flowOldRecords';

/** Restore only into unused identities; an uncertain or refused restore keeps its Trash copy. */
export async function restoreFlow(payload: unknown): Promise<string | null> {
  const { flow, old } = (payload && typeof payload === 'object' ? payload : {}) as { flow?: Flow; old?: OldRecord };
  if (!flow?.id || !Array.isArray(flow.steps) || !flow.steps.every(step => isStepKind(step?.kind))) return 'This workflow cannot be read any more.';
  try {
    const { flows } = await flowRequest<{flows: FlowListItem[]}>('/api/tools/flows');
    if (flows.some(item => item.id === flow.id)) return 'A workflow with this identity already exists. It was not replaced; the copy stays in Trash.';
    const records = old ? [...(old.copies || []), old].filter(record => record.item?.content && OLD_COLLECTIONS.includes(record.collection)) : [];
    // Preflight every legacy copy before writing any. Identical copies from an interrupted restore are safe to keep.
    for (const {collection,item} of records) {
      const existing = (useAppStore.getState().storage[collection] || []).find(value => value.id === item.id);
      if (existing && (JSON.stringify(existing.content) !== JSON.stringify(item.content) || existing.type !== ((item as AppData).type || 'automation-scene'))) return 'An older workflow with this identity already exists. It was not replaced; the copy stays in Trash.';
    }
    for (const { collection, item } of records) {
      if ((useAppStore.getState().storage[collection] || []).some(value => value.id === item.id)) continue;
      const { id, content } = item, type = (item as AppData).type || 'automation-scene';
      const receipt = useAppStore.getState().addAppData(collection, { id, type, content });
      if (receipt.status === 'rejected') return 'There is no room for this workflow. Delete one first.';
    }
    await restoreSavedFlow({ ...flow, on: false }); return null;
  } catch (error) { return (error instanceof Error && error.message) || 'The workflow could not be restored. It stays in Trash.'; }
}
