import React, { Suspense, useState } from 'react';
import { Mic } from 'lucide-react';
import { lazy } from '../../platform/lazyView';

export type DictationProps = { active?: boolean; disabled?: boolean; sessionKey?: string; onTranscript(text: string): void; onBusyChange?(busy: boolean): void };
/** Capture, speech check and transcription load with the first press; pointing at the button already asks for them. */
const DictationSession = lazy<DictationProps & { begin: boolean }>(() => import('./DictationSession'), 0);

export function MicButton({ disabled, onPress }: { disabled: boolean; onPress(): void }) {
  return <button type="button" className="ai-dictation-mic" disabled={disabled} onPointerEnter={() => void DictationSession.preload()} onFocus={() => void DictationSession.preload()} onClick={onPress}
    aria-label="Dictate message" title="Dictate · review the transcript before sending"><Mic size={19} aria-hidden="true" /></button>;
}

/** The microphone of every question field. */
export default function DictationControl(props: DictationProps) {
  const [asked, setAsked] = useState(false), { active = true, disabled = false } = props;
  const waiting = <div className="ai-dictation" data-state="idle"><MicButton disabled={disabled || !active} onPress={() => setAsked(true)} /></div>;
  return asked ? <Suspense fallback={waiting}><DictationSession {...props} begin /></Suspense> : waiting;
}
