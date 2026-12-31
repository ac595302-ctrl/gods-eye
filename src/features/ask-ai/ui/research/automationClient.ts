import type { AutomationCreateInput, ResearchAutomationTaskDto } from '../../server/research/automationStore';

const base = '/api/connectors/research/automations';
const MAX_ERROR_CHARS = 2_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJson(response: Response): Promise<unknown> {
  let value: unknown;
  try { value = await response.json() as unknown; }
  catch { throw new Error('The automation server returned invalid JSON.'); }
  if (!response.ok) {
    const message = isRecord(value) && typeof value.error === 'string' ? value.error.slice(0, MAX_ERROR_CHARS) : `Automation request failed (HTTP ${response.status}).`;
    throw new Error(message);
  }
  return value;
}

function taskResponse(value: unknown): ResearchAutomationTaskDto {
  if (!isRecord(value) || !isRecord(value.task) || typeof value.task.id !== 'string' || typeof value.task.status !== 'string') {
    throw new Error('The automation server returned an invalid task.');
  }
  return value.task as unknown as ResearchAutomationTaskDto;
}

export interface AutomationClient {
  list(signal?: AbortSignal): Promise<ResearchAutomationTaskDto[]>;
  create(input: AutomationCreateInput, signal?: AbortSignal): Promise<ResearchAutomationTaskDto>;
  setAction(id: string, action: 'pause' | 'resume', signal?: AbortSignal): Promise<ResearchAutomationTaskDto>;
  cancel(id: string, signal?: AbortSignal): Promise<ResearchAutomationTaskDto>;
}

export function createAutomationClient(fetcher: typeof fetch = fetch): AutomationClient {
  const request = async (url: string, init: RequestInit = {}) => readJson(await fetcher(url, {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', ...init,
    headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
  }));
  return {
    async list(signal) {
      const value = await request(base, { method: 'GET', signal: signal ?? AbortSignal.timeout(10_000) });
      if (!isRecord(value) || !Array.isArray(value.tasks)) throw new Error('The automation server returned an invalid list.');
      return value.tasks as ResearchAutomationTaskDto[];
    },
    async create(input, signal) {
      return taskResponse(await request(base, { method: 'POST', signal: signal ?? AbortSignal.timeout(10_000), body: JSON.stringify(input) }));
    },
    async setAction(id, action, signal) {
      return taskResponse(await request(`${base}/${encodeURIComponent(id)}`, { method: 'PATCH', signal: signal ?? AbortSignal.timeout(10_000), body: JSON.stringify({ action }) }));
    },
    async cancel(id, signal) {
      return taskResponse(await request(`${base}/${encodeURIComponent(id)}`, { method: 'DELETE', signal: signal ?? AbortSignal.timeout(10_000) }));
    },
  };
}

export const automationClient = createAutomationClient();
