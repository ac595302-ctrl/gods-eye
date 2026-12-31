import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';

/** Copies one message. Success shows on the button itself, so the answer and its sources do not move. */
export default function CopyMessage({ text, kind }: { text: string; kind: string }) {
  const [state, setState] = useState<'' | 'copied' | 'failed'>('');
  useEffect(() => { if (state !== 'copied') return; const timer = window.setTimeout(() => setState(''), 1800); return () => window.clearTimeout(timer); }, [state]);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setState('copied'); } catch { setState('failed'); } };
  return <>
    <button type="button" className="research-end-button research-copy-message" onClick={() => void copy()} aria-label={state === 'copied' ? 'Message copied' : `Copy ${kind} message`}>
      {state === 'copied' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.7} aria-hidden="true" />}<span role="status">{state === 'copied' ? 'Copied' : 'Copy'}</span></button>
    {state === 'failed' && <p className="research-inline-notice" role="status">Clipboard unavailable. Select the message text to copy it.</p>}
  </>;
}
