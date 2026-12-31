import { noJson } from '../../../shared/noJson';
import { useState } from 'react';
import { CornerDownRight } from 'lucide-react';

/** Steer a running report (news program pass 3): a short instruction to the turn's orchestrator through the same
 * coordination room Intel Search uses. It changes the current run only; it starts nothing new. */
export default function ReportSteer({ conversationId, requestKey }: { conversationId: string; requestKey: string }) {
  const [draft, setDraft] = useState(''), [state, setState] = useState<{ kind: 'idle' | 'sending' | 'sent' | 'failed'; text?: string }>({ kind: 'idle' });
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || state.kind === 'sending') return;
    setState({ kind: 'sending' });
    try {
      const response = await fetch(`/api/connectors/research/conversations/${encodeURIComponent(conversationId)}/room/messages`, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestKey, recipient: 'orchestrator', text }),
      });
      const body = await response.json().catch(noJson) as { error?: string };
      if (!response.ok) throw Error(typeof body.error === 'string' && body.error.length < 300 ? body.error : `The instruction was not delivered (HTTP ${response.status}).`);
      setDraft(''); setState({ kind: 'sent', text });
    } catch (error) { setState({ kind: 'failed', text: error instanceof Error ? error.message : 'The instruction was not delivered.' }); }
  };
  return <form className="studio-steer" onSubmit={send} aria-label="Steer the running report">
    <CornerDownRight size={14} aria-hidden="true"/>
    <input value={draft} maxLength={1000} onChange={event => setDraft(event.target.value)} placeholder="Steer this report while it runs" aria-label="Instruction for the running report"/>
    <button type="submit" disabled={!draft.trim() || state.kind === 'sending'}>{state.kind === 'sending' ? 'Sending…' : 'Steer'}</button>
    {state.kind === 'sent' && <small role="status">Sent to the running report: “{state.text}”</small>}
    {state.kind === 'failed' && <small role="alert">{state.text}</small>}
  </form>;
}
