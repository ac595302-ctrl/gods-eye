import React, { useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import { UNSAFE_LocationContext as LocationContext, UNSAFE_NavigationContext as NavigationContext, useOutlet } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/useAppStore';
import { FeatureHostProvider, useRunningWorkList, type FeatureHost } from '../../platform/sessions/runningWork';
import { endRest, keptScreens, restEnds } from '../../platform/sessions/keptScreens';
import { onPresenceChange, personIsAway } from '../../utils/visibilityScheduler';
import { ScreenShownContext } from '../../platform/sessions/screenShown';

type LocationValue = React.ContextType<typeof LocationContext>;
type NavigationValue = React.ContextType<typeof NavigationContext>;
interface Slot { element: React.ReactNode; location: LocationValue }

// A kept screen keeps the size it had on view (the main area's box), so nothing in it measures again, and draws nothing.
const KEPT: React.CSSProperties = { position: 'absolute', inset: 0, padding: 'inherit', boxSizing: 'border-box', overflow: 'hidden', visibility: 'hidden', contentVisibility: 'hidden', pointerEvents: 'none' };
const SHOWN: React.CSSProperties = { display: 'contents' };

/**
 * The routed screens of the dashboard: the one on view, and screens kept open out of sight while their work runs, or for a
 * short rest when they are a map (platform/sessions/keptScreens.ts; owner, 6 Dec 2026: "I was referring to changing
 * sessions not simple app switches").
 *
 * Every screen is a keyed child of one list, so a screen that goes out of sight keeps its React state and its work: it is
 * not mounted again. A kept screen sees the place it was left (its own location) and cannot change the address (its
 * navigation does nothing), so finishing work out of sight never moves the person. It is inert: no focus, no pointer,
 * not read by screen readers; useScreenShown() is false there, so drawing can pause.
 */
export default function RouteSlots({ current, poppedOut }: { current: string; poppedOut: boolean }) {
  const outlet = useOutlet();
  const location = useContext(LocationContext), navigation = useContext(NavigationContext);
  const running = useRunningWorkList();
  const windowTypes = useAppStore(useShallow(state => state.windows.map(window => window.type)));
  const slots = useRef(new Map<string, Slot>());
  const hosts = useRef(new Map<string, FeatureHost>());
  // Navigation from a screen out of sight does nothing: a hidden feature must not change what is on view.
  const still = useMemo<NavigationValue>(() => ({ ...navigation, navigator: { ...navigation.navigator, push() {}, replace() {}, go() {} } }), [navigation]);

  if (poppedOut) slots.current.delete(current);
  else slots.current.set(current, { element: outlet, location });
  const kept = new Set(keptScreens(current, running, new Set(windowTypes)));
  for (const feature of [...slots.current.keys()]) if (feature !== current && !kept.has(feature)) slots.current.delete(feature);

  // A resting map is let go when its time is over, or when the person leaves the computer.
  const [, look] = useReducer((times: number) => times + 1, 0), ends = restEnds();
  useEffect(() => {
    if (ends === null) return;
    // The screen was still on its way out when the person left: the rest ends as it begins.
    if (personIsAway()) { endRest(); look(); return; }
    const timer = window.setTimeout(look, Math.max(0, ends - Date.now()) + 20);
    const stop = onPresenceChange(() => { if (personIsAway()) { endRest(); look(); } });
    return () => { window.clearTimeout(timer); stop(); };
  }, [ends]);

  const hostOf = (feature: string) => {
    let host = hosts.current.get(feature);
    if (!host) hosts.current.set(feature, host = { kind: 'route', feature });
    return host;
  };
  return <>{[...slots.current].map(([feature, slot]) => {
    const shown = feature === current;
    return <div key={feature} data-route-screen={feature} data-kept={shown ? undefined : ''} style={shown ? SHOWN : KEPT} inert={!shown} aria-hidden={shown ? undefined : true}>
      <NavigationContext.Provider value={shown ? navigation : still}>
        <LocationContext.Provider value={slot.location}>
          <ScreenShownContext.Provider value={shown}><FeatureHostProvider host={hostOf(feature)}>{slot.element}</FeatureHostProvider></ScreenShownContext.Provider>
        </LocationContext.Provider>
      </NavigationContext.Provider>
    </div>;
  })}</>;
}
