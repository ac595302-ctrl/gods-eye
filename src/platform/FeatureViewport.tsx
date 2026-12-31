import { createContext, useContext } from 'react';

export function createFeatureViewport(width: number | null) {
  let value = width;
  const listeners = new Set<() => void>();
  return {
    getWidth: () => value,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    update(next: number | null) { if (value === next) return; value = next; listeners.forEach(listener => listener()); },
  };
}

/** A floating feature lays out against its host, not the full desktop window. */
export const FeatureViewportContext = createContext<ReturnType<typeof createFeatureViewport> | null>(null);
export const useFeatureViewportWidth = () => useContext(FeatureViewportContext);
