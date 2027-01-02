import type { Flow } from '../runtime/flowModel';

/** Do not remove the last saved copy when the editor could not save its current changes. */
export async function deleteEditedFlow(latest: {current: Flow}, save: () => Promise<boolean>, remove: (flow: Flow) => Promise<void>, saved: () => Flow = () => latest.current): Promise<Flow> {
  const gone = latest.current;
  if (!(await save())) throw new Error('This workflow could not be saved, so it was not deleted. Try again.');
  if (latest.current !== gone) throw new Error('This workflow changed while it was saving. Try deleting it again.');
  const stored = saved();
  if (stored.id !== gone.id) throw new Error('This workflow changed identity. Refresh and try again.');
  await remove(stored);
  return stored;
}
