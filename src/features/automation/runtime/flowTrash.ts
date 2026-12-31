import { useAppStore, type AppData } from '../../../store/useAppStore';
import { isStepKind, type Flow } from './flowModel';
import { saveFlow } from './flowClient';
import { OLD_COLLECTIONS, type OldRecord } from './flowOldRecords';

/** Restore from the Recycle Bin: the workflow comes back switched off, and an old saved item gets its old record back. */
export async function restoreFlow(payload: unknown): Promise<string | null> {
  const { flow, old } = (payload && typeof payload === 'object' ? payload : {}) as { flow?: Flow; old?: OldRecord };
  if (!flow?.id || !Array.isArray(flow.steps) || !flow.steps.every(step => isStepKind(step?.kind))) return 'This workflow cannot be read any more.';
  for (const { collection, item } of old ? [...(old.copies || []), old].filter(record => record.item?.content && OLD_COLLECTIONS.includes(record.collection)) : []) {
    const { id, content } = item, type = (item as AppData).type || 'automation-scene';
    const receipt = useAppStore.getState().addAppData(collection, { id, type, content });
    if (receipt.status === 'rejected') return 'There is no room for this workflow. Delete one first.';
  }
  try { await saveFlow({ ...flow, on: false }); return null; }
  catch (error) { return (error instanceof Error && error.message) || 'The workflow could not be restored. It stays in Trash.'; }
}
