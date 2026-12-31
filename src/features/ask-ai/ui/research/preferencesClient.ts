import type { ResearchPreferences } from '../../../../shared/researchControls';
async function request(workspace: string, value?: ResearchPreferences, signal?: AbortSignal) {
  const response = await fetch(`/api/connectors/research/preferences/${encodeURIComponent(workspace)}`, {
    method: value ? 'PUT' : 'GET', credentials: 'same-origin', signal,
    headers: { Accept: 'application/json', ...(value ? { 'Content-Type': 'application/json' } : {}) },
    ...(value ? { body: JSON.stringify(value) } : {}),
  });
  if (!response.ok) throw new Error('Workspace instructions could not be loaded or saved.');
  const saved = await response.json() as Partial<ResearchPreferences> | null;
  if (!saved || typeof saved.text !== 'string' || saved.text.length > 6000 || typeof saved.enabled !== 'boolean') throw new Error('Workspace instructions could not be loaded or saved.');
  return { text: saved.text, enabled: saved.enabled };
}
export const preferencesClient = { read: (workspace: string, signal?: AbortSignal) => request(workspace, undefined, signal), save: (workspace: string, value: ResearchPreferences, signal?: AbortSignal) => request(workspace, value, signal) };
