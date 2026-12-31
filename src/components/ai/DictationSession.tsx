import React, { Suspense, useEffect, useRef, useState } from 'react';
import { Check, LoaderCircle, X } from 'lucide-react';
import { MicButton, type DictationProps } from './DictationControl';
import { DictationCapture } from './dictationCapture';
import { useOwnerWindow } from '../../platform/windows/ownerWindow';
import type { DictationTransport } from './dictationTransport';
import { needsSpeechModel } from '../../platform/speech/client/speechProblem';
import { lazy } from '../../platform/lazyView';

const SpeechPopover = lazy(() => import('../../platform/speech/client/SpeechPopover'));

type State = 'idle' | 'checking' | 'requesting' | 'listening' | 'transcribing';
type Owner = { id: string; capture: DictationCapture; controller: AbortController; transport?: DictationTransport; seconds: number; timer?: ReturnType<typeof setTimeout> };
let activeOwner: Owner | undefined;

function Waveform({ capture }: { capture: DictationCapture }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let frame = 0, last = 0; const levels = Array.from({ length: 28 }, () => 0);
    const draw = (now: number) => {
      if (now - last > 65) {
        last = now; levels.shift(); levels.push(Math.min(1, capture.level * 5));
        const ctx = canvas.current?.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, 168, 32); ctx.fillStyle = '#aac8e5';
          levels.forEach((level, index) => { const height = 2 + level * 28; ctx.fillRect(index * 6 + 1, (32 - height) / 2, 3, height); });
        }
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw); return () => cancelAnimationFrame(frame);
  }, [capture]);
  return <canvas ref={canvas} width={168} height={32} aria-hidden="true" />;
}

/** Shared across Ask AI surfaces. A transcript is a draft, never an automatic send. `begin`: the press that loaded this
 * code also starts the first recording. */
export default function DictationSession({ active = true, disabled = false, sessionKey, onTranscript, onBusyChange, begin }: DictationProps & { begin: boolean }) {
  const [state, setState] = useState<State>('idle'), [error, setError] = useState(''), [provider, setProvider] = useState('');
  // Set while the speech model is missing: the reason to show above its download button.
  const [setup, setSetup] = useState<string | null>(null);
  const owner = useRef<Owner | undefined>(undefined);
  const container = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onTranscript, onBusyChange }); callbacks.current = { onTranscript, onBusyChange };
  const cancel = () => {
    const current = owner.current; owner.current = undefined;
    if (current) {
      current.controller.abort(); current.capture.dispose(); clearTimeout(current.timer);
      void current.transport?.cancel(current.id).catch(() => {});
      if (activeOwner === current) activeOwner = undefined;
      callbacks.current.onBusyChange?.(false);
    }
    setState('idle');
  };
  const cancelRef = useRef(cancel); cancelRef.current = cancel;
  const ownerWindow = useOwnerWindow();
  useEffect(() => {
    const doc = ownerWindow.document;
    const hide = () => { if (doc.visibilityState === 'hidden') cancelRef.current(); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && owner.current) { event.preventDefault(); event.stopPropagation(); cancelRef.current(); } };
    doc.addEventListener('visibilitychange', hide); ownerWindow.addEventListener('keydown', escape, true);
    return () => { doc.removeEventListener('visibilitychange', hide); ownerWindow.removeEventListener('keydown', escape, true); cancelRef.current(); };
  }, [ownerWindow]);
  useEffect(() => { if (!active || disabled) cancelRef.current(); }, [active, disabled]);
  useEffect(() => { cancelRef.current(); }, [sessionKey]);
  useEffect(() => {
    if (state === 'idle' || !container.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => !entry.isIntersecting)) cancelRef.current(); });
    observer.observe(container.current); return () => observer.disconnect();
  }, [state]);
  const finish = async () => {
    const current = owner.current;
    if (!current?.transport || state === 'transcribing') return;
    setState('transcribing'); clearTimeout(current.timer);
    try {
      const audio = await current.capture.finish();
      if (owner.current !== current) return;
      current.timer = setTimeout(() => { cancelRef.current(); setError('Transcription timed out. Try a shorter recording.'); }, current.seconds > 60 ? 420_000 : 130_000);
      const result = await current.transport.transcribe(current.id, audio);
      if (owner.current !== current) return;
      if (!result.text.trim()) throw Error('No speech recognized. Try again, closer to the microphone.');
      callbacks.current.onTranscript(result.text);
      cancelRef.current();
    } catch (failure) {
      if (owner.current !== current) return;
      cancelRef.current();
      if (needsSpeechModel(failure)) setSetup(failure.message); else setError(failure instanceof Error ? failure.message : 'Dictation failed. Try again.');
    }
  };
  const finishRef = useRef(finish); finishRef.current = finish;
  const start = async () => {
    setError(''); setSetup(null);
    if (activeOwner) { setError('Another microphone is active. Stop it first.'); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') { setError('Microphone capture requires the desktop app or a secure browser connection.'); return; }
    const controller = new AbortController();
    const current: Owner = { id: crypto.randomUUID(), controller, capture: new DictationCapture(), seconds: 60 };
    owner.current = activeOwner = current; setState('checking'); callbacks.current.onBusyChange?.(true);
    current.timer = setTimeout(() => { cancelRef.current(); setError('Microphone setup timed out. Try again when permissions are ready.'); }, 60000);
    try {
      const { dictationTransport } = await import('./dictationTransport');
      if (owner.current !== current) return;
      current.transport = dictationTransport(controller.signal);
      const prepared = await current.transport.prepare(current.id);
      if (owner.current !== current) return;
      current.seconds = prepared.seconds ?? 60;
      setProvider(prepared.provider); setState('requesting');
      await current.capture.start(() => { void finishRef.current(); }, current.seconds);
      if (owner.current !== current) return;
      clearTimeout(current.timer); setState('listening'); current.timer = setTimeout(() => { void finishRef.current(); }, current.seconds * 1000);
    } catch (failure) {
      if (owner.current !== current) return;
      cancelRef.current();
      if (needsSpeechModel(failure)) { setSetup(failure.message); return; }
      setError(failure instanceof Error && failure.name === 'NotAllowedError'
        ? 'Microphone access was denied. Allow it in your browser or system privacy settings, then try again.'
        : failure instanceof Error && failure.name === 'NotFoundError' ? 'No microphone was found. Connect one, then try again.'
        : failure instanceof Error ? failure.message : 'Could not start dictation.');
    }
  };
  const startRef = useRef(start); startRef.current = start;
  // After the effects above, which end a recording whenever the field or its place changes.
  useEffect(() => { if (begin && active && !disabled) void startRef.current(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  return <div ref={container} className="ai-dictation" data-state={state}>
    {state === 'idle' ? <MicButton disabled={disabled || !active} onPress={() => void start()} />
      : <div className="ai-dictation-listening" aria-label="Dictation controls">
        <button type="button" onClick={cancel} aria-label="Cancel dictation" title="Cancel recording"><X size={17} /></button>
        {state === 'listening' && owner.current ? <Waveform capture={owner.current.capture} /> : <LoaderCircle size={18} className="ai-dictation-spin" />}
        <span role="status">{state === 'listening' ? 'Listening' : state === 'checking' ? 'Checking speech support…' : state === 'requesting' ? 'Preparing microphone…' : 'Writing…'}</span>
        {state === 'listening' && <button type="button" onClick={() => void finish()} aria-label="Finish dictation" title="Stop and transcribe"><Check size={18} /></button>}
        <small>{provider}</small>
      </div>}
    {error && <div className="ai-dictation-error" role="alert"><span>{error}</span><button type="button" onClick={() => setError('')} aria-label="Dismiss dictation error"><X size={13} /></button></div>}
    {/* A boundary of its own: a slow load must not blank the view around the button. */}
    {setup !== null && <Suspense fallback={null}><SpeechPopover anchor={container} reason={setup || undefined} onClose={() => setSetup(null)} /></Suspense>}
  </div>;
}
