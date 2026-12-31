import {DEFAULT_BACKGROUND_READER} from '../../../shared/backgroundReader';
import type { BackgroundReaderStatus, BackgroundReaderSettings as Settings } from '../../../shared/backgroundReader';

const route = '/api/connectors/research/reader-analysis';
export async function requestReaderAnalysis(path: string, signal: AbortSignal, body?: unknown, method?: string): Promise<BackgroundReaderStatus> {
  const response = await fetch(route + path, { signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error', method: method || (body ? 'POST' : 'GET'),
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const data = await response.json().catch(() => null); if (!response.ok) throw Error(data?.error || 'Background analysis is unavailable.');
  // An empty or older answer says so in the panel; it must not break the window around it.
  if (!data?.today || !data.counts || !Array.isArray(data.recent)) throw Error('The news analysis gave an answer that this window cannot read. Try again.');
  return {...data,settings:{...DEFAULT_BACKGROUND_READER,...data.settings}};
}

/** The unsaved Automatic news analysis form. It is kept here while its panel is off screen (another tab, a minimized window). */
export interface AnalysisDraft { settings: Settings; publishers: string; customLimits: boolean }
let kept: AnalysisDraft | null = null;
const changes = new Set<() => void>(), saves = new Set<(status: BackgroundReaderStatus) => void>();
export const keptAnalysisDraft = () => kept;
export function keepAnalysisDraft(draft: AnalysisDraft | null) { if (draft === kept) return; kept = draft; for (const listener of changes) listener(); }
export function subscribeAnalysisDraft(listener: () => void) { changes.add(listener); return () => { changes.delete(listener); }; }
/** A save made outside the panel tells a panel that is on screen. */
export function onAnalysisDraftSaved(listener: (status: BackgroundReaderStatus) => void) { saves.add(listener); return () => { saves.delete(listener); }; }

export const publisherList = (publishers: string) => publishers.split(',').map(value => value.trim()).filter(Boolean);
const LIMITS = [['dailyArticles','Articles per day',4000],['batchSize','Articles per request',8],['dailyCalls','Requests per day',500],['windowCalls','Requests per 5 hours',500]] as const;
/** Why the form cannot be saved, or null. The same bounds as its number fields. */
export function analysisDraftProblem(settings: Settings): string | null {
  for (const [key, label, max] of LIMITS) { const value = settings[key]; if (!Number.isInteger(value) || value! < 1 || value! > max) return `${label} must be a whole number from 1 to ${max.toLocaleString('en-US')}.`; }
  return null;
}
/** Saves the kept form, if there is one. Returns why it could not, or null. The on/off switch keeps its saved value. */
export async function saveKeptAnalysisDraft(): Promise<string | null> {
  const draft = kept;
  if (!draft) return null;
  const problem = analysisDraftProblem(draft.settings);
  if (problem) return problem;
  try {
    const signal = AbortSignal.timeout(15000), current = await requestReaderAnalysis('/status', signal);
    const saved = await requestReaderAnalysis('/settings', signal, { ...draft.settings, enabled: current.settings.enabled, publishers: publisherList(draft.publishers) }, 'PUT');
    keepAnalysisDraft(null);
    for (const listener of saves) listener(saved);
    return null;
  } catch (reason) { return reason instanceof Error ? reason.message : 'Background analysis is unavailable.'; }
}
