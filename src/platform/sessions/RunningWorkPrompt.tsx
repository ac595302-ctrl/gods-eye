import React, { useEffect, useRef, useState } from 'react';
import { currentFeatureLabel } from '../featureCompatibility';
import { keepSessionWorking, sessionsHide } from './openSessions';
import { keepRunningWork, runningFor, runningWork, stopWorkAndProceed, useStopPrompt } from './runningWork';
import './runningWork.css';

const featureName = (id: string) => currentFeatureLabel(id);

/** Asks before an action stops running work (one question at a time). ./RunningWorkHost loads it when work first runs. */
export default function RunningWorkPrompt() {
  const prompt = useStopPrompt();
  const dialog = useRef<HTMLDialogElement>(null), stay = useRef<HTMLButtonElement>(null);
  const [now, setNow] = useState(() => Date.now()), [problem, setProblem] = useState('');
  const goOn = () => { const address = prompt?.elsewhere; if (!address) return; setProblem(''); void keepSessionWorking(address).then(result => { if (result.kept) keepRunningWork(); else setProblem(result.reason || 'The session could not go on in the background.'); }); };
  useEffect(() => {
    if (!prompt) return;
    if (!dialog.current?.open) dialog.current?.showModal();
    stay.current?.focus();
    setNow(Date.now()); setProblem('');
    // The running times count on while the question is open (only then).
    let timer = 0;
    const tick = () => { setNow(Date.now()); timer = window.setTimeout(tick, 1000); };
    timer = window.setTimeout(tick, 1000);
    return () => window.clearTimeout(timer);
  }, [prompt]);
  useEffect(() => { if (!prompt && dialog.current?.open) dialog.current.close(); }, [prompt]);

  const stopping = prompt?.stopping || [];
  const one = stopping.length === 1;
  return <dialog ref={dialog} className="ge-ask running-work-prompt" aria-labelledby="running-work-title" aria-describedby="running-work-detail"
    onCancel={event => { event.preventDefault(); keepRunningWork(); }}>
    {prompt && <>
      <h2 id="running-work-title">{one ? 'This work is still running' : `${stopping.length} pieces of work are still running`}</h2>
      <p id="running-work-detail">{prompt.elsewhere ? <>{sessionsHide() ? 'Keep it working and the session goes on out of sight.' : 'Keep it working and the session goes on in this tab, and a new tab opens.'} You find it under Sessions, where you can open or stop it.</> : <>{prompt.action} stops {one ? 'it' : 'them'}. Stay to let {one ? 'it' : 'them'} finish.</>}</p>
      <ul>{stopping.map(item => <li key={item.id}>
        <span className="running-work-ring" aria-hidden="true"/>
        <span><strong>{item.label}</strong><small>{featureName(item.feature)} · {now - item.startedAt < 5000 ? 'just started' : `running for ${runningFor(item.startedAt, now)}`}</small></span>
      </li>)}</ul>
      {runningWork().some(item => !stopping.includes(item)) && <p className="running-work-note">Other work keeps running.</p>}
      {problem && <p className="running-work-note" role="alert">{problem}</p>}
      <footer>
        <button type="button" className="ge-btn" onClick={stopWorkAndProceed}>{one ? 'Stop it' : 'Stop them'} and continue</button>
        {prompt.elsewhere
          ? <><button type="button" className="ge-btn" onClick={keepRunningWork}>Stay</button><button ref={stay} type="button" className="ge-btn ge-btn-primary" onClick={goOn}>Keep it working</button></>
          : <button ref={stay} type="button" className="ge-btn ge-btn-primary" onClick={keepRunningWork}>Stay</button>}
      </footer>
    </>}
  </dialog>;
}
