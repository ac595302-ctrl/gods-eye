import { applyRuntimeEnv } from '../features/settings/runtime/environment/runtimeEnv';
import { notifyCredentialChanges } from '../platform/connectorChanges';
import { noJson } from '../shared/noJson';
/** Setup's reads and writes. Reads carry saved or not saved and labels: a saved value never comes back. */
export interface KeyStatus { key: string; group: string; label: string; configured: boolean }
export interface EngineStatus { id: EngineId; label: string; installed: boolean; authenticated: boolean; disabled: boolean; account: string; models: number; error: string }
export interface EngineLogin { status: string; code: string; message: string; url: string }
export type EngineId = 'codex' | 'opencode';

const ENGINES: Record<EngineId, string> = { codex: 'Codex', opencode: 'OpenCode' };

async function call(route: string, init: RequestInit = {}) {
  const response = await fetch(route, {
    ...init,
    credentials: 'same-origin',
    headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const payload = await response.json().catch(noJson);
  if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error.slice(0, 200) : 'The local service refused this request.');
  return payload;
}

function engineId(id: string): EngineId {
  if (id !== 'codex' && id !== 'opencode') throw new Error('Choose Codex or OpenCode.');
  return id;
}

export async function readKeyStatus(signal?: AbortSignal): Promise<KeyStatus[]> {
  const payload = await call('/api/config/keys', { signal });
  return (Array.isArray(payload.keys) ? payload.keys : []).map((item: Record<string, unknown>) => ({
    key: String(item.key), group: String(item.group), label: String(item.label), configured: item.configured === true,
  }));
}

export async function saveKeys(updates: Record<string, string>) {
  const entries = Object.entries(updates);
  if (!entries.length || entries.length > 80) throw new Error('Enter at least one key.');
  for (const [key, value] of entries) {
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(key) || typeof value !== 'string' || !value.trim() || value.length > 8192) throw new Error('A key could not be accepted.');
  }
  const payload = await call('/api/config/keys', { method: 'POST', body: JSON.stringify({ updates }) });
  // Publish public client settings as soon as the write succeeds. Resume can
  // happen before the separate key-status list returns.
  applyRuntimeEnv(updates);
  notifyCredentialChanges(Object.keys(updates));
  return { saved: Array.isArray(payload.updated) ? payload.updated.length as number : entries.length, keys: await readKeyStatus() };
}

/** Takes a saved key off this computer. */
export async function removeKey(key: string): Promise<KeyStatus[]> {
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(key)) throw new Error('That key is not one of the app\'s.');
  await call('/api/config/keys', { method: 'POST', body: JSON.stringify({ updates: {}, removals: [key] }) });
  applyRuntimeEnv({ [key]: '' });
  notifyCredentialChanges([key]);
  return readKeyStatus();
}

/** Without refresh=1, so opening Setup never forces engine discovery. Read one at a time, so one engine failing does not hide the other. */
export function readEngineStatus(signal?: AbortSignal): Promise<EngineStatus[]> {
  return Promise.all((Object.keys(ENGINES) as EngineId[]).map(async (id): Promise<EngineStatus> => {
    try {
      const payload = await call(`/api/connectors/research/engines?engine=${id}`, { signal });
      const item = (Array.isArray(payload.engines) ? payload.engines : []).find((entry: { id?: string }) => entry.id === id) || {};
      return {
        id, label: ENGINES[id], installed: item.installed === true, authenticated: item.authenticated === true, disabled: item.disabled === true,
        account: typeof item.accountLabel === 'string' ? item.accountLabel.slice(0, 120) : '',
        models: Array.isArray(item.models) ? item.models.length : 0, error: typeof item.error === 'string' ? item.error.slice(0, 200) : '',
      };
    } catch (error) {
      return { id, label: ENGINES[id], installed: false, authenticated: false, disabled: false, account: '', models: 0, error: error instanceof Error ? error.message : 'Status could not be read.' };
    }
  }));
}

export async function startEngineLogin(id: string): Promise<EngineLogin> {
  const { status, code, message, url } = await call(`/api/connectors/research/engines/${engineId(id)}/login`, { method: 'POST', body: '{}' });
  return {
    status: String(status), code: typeof code === 'string' ? code : '', message: typeof message === 'string' ? message.slice(0, 300) : '',
    url: typeof url === 'string' && url.startsWith('https://') ? url : '',
  };
}

export async function cancelEngineLogin(id: string) {
  await call(`/api/connectors/research/engines/${engineId(id)}/login/cancel`, { method: 'POST', body: '{}' });
}
