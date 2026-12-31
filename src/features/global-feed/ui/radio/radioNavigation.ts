import type { NavigateFunction } from 'react-router-dom';
import { useAppStore } from '../../../../store/useAppStore';
import { requestRadioView } from './radioPlayback';

/** Opens Global Feed on Radio: its floating window when one is open, otherwise the page. */
export function showGlobalFeedRadio(navigate: NavigateFunction) {
  requestRadioView();
  const { windows, restoreWindow, focusWindow } = useAppStore.getState();
  const floating = windows.find((window) => window.type === 'global-feed');
  if (floating) { restoreWindow(floating.id); focusWindow(floating.id); }
  else navigate('/dashboard/global-feed');
}
