import type { AppData } from '../../../store/useAppStore';

const EMPTY_STORAGE: Record<string, AppData[]> = {};
const EMPTY_INBOX: AppData[] = [];

export function selectNeuralInbox(state: { storage: Record<string, AppData[]> }) {
  return state.storage['neural-map'] || EMPTY_INBOX;
}

// All app data remains accessible on intent, without subscribing a closed
// browser/map-only view to every unrelated storage write.
export function selectNeuralAppDataStorage(state: { storage: Record<string, AppData[]> }, hydrate: boolean) {
  return hydrate ? state.storage : EMPTY_STORAGE;
}
