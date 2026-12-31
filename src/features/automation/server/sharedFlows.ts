import { getIntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import { resolveUniversalHandoff } from '../../../platform/memory/server/universalHandoff';
import type { Express, RequestHandler } from 'express';
import type { OneAnswerService } from '../../ask-ai/server/research/oneAnswer';
import { sharedAlerts } from '../../alerts/server/sharedAlerts';
import { onNewsRevisionCreated } from '../../../platform/memory/server/newsRevisionSignal';
import { getWorkspaceDb } from '../../../platform/workspace/server/workspaceStore';
import { sharedMemoryReads } from '../../../platform/memory/server/sharedMemoryReads';
import { godsEyeDataPath } from '../../../server/dataDirectory';
import { registerFlowRoutes } from './flowRoutes';
import { createFlowScheduler, type FlowScheduler } from './flowScheduler';
import { createFlowStore, type FlowStore } from './flowStore';
import { takeOverOldSchedules } from './flowTakeOver';

/** One store and one scheduler for each server. The routes, the event line of the app windows and Quit share them. */
let store: FlowStore | null = null, scheduler: FlowScheduler | null = null;
const sharedFlowStore = () => (store ??= createFlowStore(getWorkspaceDb()));

export function startFlows(app: Express, deps: { read: RequestHandler; mutate: RequestHandler; models: OneAnswerService }) {
  registerFlowRoutes(app, { ...deps, store: sharedFlowStore,
    eligible: records => {
      const checked = resolveUniversalHandoff(getIntelRuntimeStore(), {
        version: 1, origin: 'tools', destination: 'intel-search', intent: 'send', records,
      });
      return checked.ok && checked.value.items.every(item => !item.promptReferenceOnly);
    },
    preview: (ask, signal) => sharedMemoryReads().flowPreview(godsEyeDataPath('feed-research.sqlite'), ask, signal) });
  try { takeOverOldSchedules(sharedFlowStore(), godsEyeDataPath('workflow-runtime.sqlite')); } catch (error) { console.error('An old schedule could not be taken over:', error instanceof Error ? error.message : error); }
  scheduler ??= createFlowScheduler({ store: sharedFlowStore(), stories: onNewsRevisionCreated, alerts: listener => sharedAlerts().onEvent(listener), wake: process });
  scheduler.start();
}
/** The messages for one app window, on the event line that it keeps open for Alerts. */
export function onFlowSignals(send: (signal: object) => void): () => void {
  if (!scheduler || !store) return () => undefined;
  const stops = [store.onSignal(send), scheduler.onDue(waiting => send({ type: 'due', waiting }))], ready = scheduler.ready();
  // A window that has nothing to do gets no message.
  if (ready.on || ready.waiting) send({ type: 'ready', ...ready });
  return () => stops.forEach(stop => stop());
}
/** At Quit: working runs are given back, so they go on at the next start. */
export function stopFlows() { try { scheduler?.stop(); } catch (error) { console.error('Workflows could not be closed at shutdown:', error instanceof Error ? error.message : error); } }
