const LEGACY_STRATEGIES_KEY = 'saved_strategies';
export const SAVED_STRATEGIES_STORAGE_KEY = 'saved_strategies_v1';

export type SavedStrategyRecord = {
  id: string;
  name?: string;
  title?: string;
  createdAt?: number;
  [key: string]: unknown;
};

export function readSavedStrategies(): SavedStrategyRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const versioned = localStorage.getItem(SAVED_STRATEGIES_STORAGE_KEY);
    if (versioned) {
      const parsed = JSON.parse(versioned);
      return Array.isArray(parsed) ? parsed : [];
    }
    const legacy = localStorage.getItem(LEGACY_STRATEGIES_KEY);
    if (!legacy) return [];
    const parsed = JSON.parse(legacy);
    if (!Array.isArray(parsed)) return [];
    localStorage.setItem(SAVED_STRATEGIES_STORAGE_KEY, JSON.stringify(parsed));
    localStorage.removeItem(LEGACY_STRATEGIES_KEY);
    return parsed;
  } catch {
    return [];
  }
}

export function writeSavedStrategies(strategies: SavedStrategyRecord[]) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(SAVED_STRATEGIES_STORAGE_KEY, JSON.stringify(strategies));
}
