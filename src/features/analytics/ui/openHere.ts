import {createContext, useContext} from 'react';
import {useAppStore} from '../../../store/useAppStore';

type Launch = Record<string, unknown>;
/** `back` offers the way back to the source; without it "All outputs" is the way back. */
type OpenHere = (data: Launch, back?: boolean) => void;

/** Opens a result, or the source of one, inside the Analytics that shows it. A feature has one place, so a launch through
 * the store moved Analytics into a floating window and left an empty page behind it. */
export const OpenInAnalytics = createContext<OpenHere | null>(null);

export function useOpenAnalytics() {
  const here = useContext(OpenInAnalytics);
  return (title: string, data: Launch, back?: boolean) => {
    if (here) here(data, back);
    else useAppStore.getState().openWindow('analytics', title, data);
  };
}
