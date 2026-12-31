import { Suspense, useEffect, useState } from 'react';
import { lazy } from '../lazyView';
import { currentFeatureLabel } from '../featureCompatibility';
import { reportOpenSession } from './openSessions';
import { runningWork, subscribeRunningWork, useStopPrompt, workStoppedBy } from './runningWork';

// The question is asked only while work runs, so its code loads when work first starts, not at start-up.
const RunningWorkPrompt = lazy(() => import('./RunningWorkPrompt'));

/** Holds a reload or a close of the app window while work runs, and shows the question before a change stops running work. */
export default function RunningWorkHost() {
  const prompt = useStopPrompt();
  const [needed, setNeeded] = useState(() => runningWork().length > 0);
  useEffect(() => {
    if (needed) { void RunningWorkPrompt.preload(); return; }
    const check = () => { if (runningWork().length) setNeeded(true); };
    check();
    return subscribeRunningWork(check);
  }, [needed]);

  // Reload or close: the browser asks; the desktop app asks in its own words (desktop/main.cjs reads the list below).
  useEffect(() => {
    const hold = (event: BeforeUnloadEvent) => { if (workStoppedBy({ kind: 'unload' }).length) { event.preventDefault(); event.returnValue = ''; } };
    const named = () => workStoppedBy({ kind: 'unload' }).map(item => `${item.label} (${currentFeatureLabel(item.feature)})`);
    window.addEventListener('beforeunload', hold);
    (globalThis as { __godsEyeRunningWork?: () => string[] }).__godsEyeRunningWork = named;
    return () => { window.removeEventListener('beforeunload', hold); delete (globalThis as { __godsEyeRunningWork?: () => string[] }).__godsEyeRunningWork; };
  }, []);

  // The other windows of the app learn what this session works on (Sessions, the sidebar's Open sessions).
  useEffect(() => reportOpenSession(), []);

  return needed || prompt ? <Suspense fallback={null}><RunningWorkPrompt /></Suspense> : null;
}
