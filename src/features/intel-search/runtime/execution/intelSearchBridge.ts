import { useAppStore } from '../../../../store/useAppStore';
import { isPrivateMailHandoff, clearIntelPendingContext, readIntelPendingContext, writeIntelPendingContext } from './intelPendingContext';

export type IntelSessionScope = 'general' | 'tactical' | 'alco' | 'feature' | 'news-reader';
export type IntelSearchLaunchMode = 'standard' | 'deep_think' | 'max_thinking';
export type IntelSearchLaunchStatus =
  | 'injected'
  | 'profiling'
  | 'searching'
  | 'reasoning'
  | 'completed'
  | 'cancelled'
  | 'error'
  | 'degraded';

export interface IntelSearchLaunchStatusUpdate {
  sessionId: string;
  runId?: string;
  status: IntelSearchLaunchStatus;
  detail: string;
  timestamp: string;
  title: string;
  mode: IntelSearchLaunchMode;
  runtimeAuthority?: 'fast_lane' | 'alco_harness';
}

export interface IntelSearchLaunchInput {
  /** This app's own files to attach before the question is asked (shared/lensLaunch). */
  files?: Array<{ url: string; name: string }>;
  scope?: IntelSessionScope;
  source: string;
  title: string;
  prompt: string;
  mode?: IntelSearchLaunchMode;
  targetImages?: Array<{ name?: string; base64: string; mimeType: string }>;
  onStatus?: (update: IntelSearchLaunchStatusUpdate) => void;
  onComplete?: (result: {
    sessionId: string;
    runId: string;
    response: string;
    mode: IntelSearchLaunchMode;
    runtimeAuthority: 'fast_lane' | 'alco_harness';
  }) => void;
  onError?: (result: {
    sessionId: string;
    runId?: string;
    error: string;
    mode: IntelSearchLaunchMode;
  }) => void;
}

export type IntelBackgroundJobStatus = IntelSearchLaunchStatus;
export type IntelBackgroundJobStatusUpdate = IntelSearchLaunchStatusUpdate;
export type IntelBackgroundJobInput = IntelSearchLaunchInput;

function normalizeMode(mode?: IntelSearchLaunchMode): IntelSearchLaunchMode {
  return mode === 'deep_think' || mode === 'max_thinking' ? mode : 'standard';
}

function handoffSessionId() {
  const suffix = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `intel-search-handoff-${suffix}`;
}

function dispatchStatus(update: IntelSearchLaunchStatusUpdate) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('intel-search-launch-status', { detail: update }));
  window.dispatchEvent(new CustomEvent('intel-background-status', { detail: update }));
}

/**
 * Reviewable compatibility handoff. This performs no model, search, browser, memory, Swarm
 * or background execution. The shared Codex Research panel owns submission.
 * A handoff is NOT a completed investigation; never fabricate completion callbacks.
 */
export function launchIntelSearchInvestigation(input: IntelSearchLaunchInput) {
  if (isPrivateMailHandoff({ source: input.source })) throw new Error('Open Gmail in External Apps to discuss this message.');
  const sessionId = handoffSessionId();
  const mode = normalizeMode(input.mode);
  const handoff = { source: input.source, title: input.title, prompt: input.prompt, scope: input.scope,
    sessionId, requestedMode: mode, createdAt: Date.now(), ...(input.files?.length ? { pictures: input.files } : {}) };
  if (typeof window !== 'undefined') {
    writeIntelPendingContext(handoff);
    useAppStore.getState().openWindow('intel-search', 'Intel Search', handoff,
    { width: Math.min(1180, Math.max(420, typeof window === 'undefined' ? 1180 : window.innerWidth - 72)),
      height: Math.min(820, Math.max(420, window.innerHeight - 72)) });
  }
  const update: IntelSearchLaunchStatusUpdate = {
    sessionId,
    status: typeof window === 'undefined' ? 'error' : 'injected',
    detail: typeof window === 'undefined' ? 'Intel Search handoffs require the app browser.' : 'Ready in Intel Search. Review the context and send to begin research.',
    timestamp: new Date().toISOString(),
    title: input.title,
    mode,
  };
  input.onStatus?.(update);
  dispatchStatus(update);
  if (update.status === 'error') input.onError?.({ sessionId, error: update.detail, mode });
  return sessionId;
}

export function cancelIntelSearchInvestigation(sessionId: string, _reason?: string) {
  if (readIntelPendingContext()?.sessionId !== sessionId) return false;
  clearIntelPendingContext();
  return true;
}

export const startIntelBackgroundInvestigation = launchIntelSearchInvestigation;
