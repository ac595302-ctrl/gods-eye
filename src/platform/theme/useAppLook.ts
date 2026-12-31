import { useSyncExternalStore } from 'react';
import { onAppLookChange, readAppLook } from './appLook';
import type { ThemeName } from './themeColour';

/** The app's look, for components that draw with their own colours (canvas, charts): they redraw when it changes. */
export function useAppLook(): ThemeName {
  return useSyncExternalStore(onAppLookChange, readAppLook, () => 'blue');
}
