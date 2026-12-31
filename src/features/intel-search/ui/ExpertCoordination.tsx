import { noJson } from '../../../shared/noJson';
import React, { useState } from 'react';
import type { ResearchAgentActivity } from '../../../shared/externalResearch';
import type { IntelWorkflow } from '../../../shared/intelWorkflow';
import type { AgentRoomMessage } from '../../../shared/agentCoordinationRoom';
import ExpertClock from './ExpertClock';

const DELIVERY_LABELS: Record<AgentRoomMessage['deliveryMode'], string> = {
  'direct-steer': 'Received',
  'parent-mediated': 'Received by the main model',
  'native-child-reply': '',
};

/** Bounded receipt graph + live agent coordination room (directed messages, replies, @mentions).
 * No shadow store, no fabricated chatter, and mentioning an agent never spawns one or expands grants. */
export default function ExpertCoordination({
  agents,
  roomMessages = [],
  conversationId,
  activeRequestKey,
  graph,
  running,
}: {
  agents: ResearchAgentActivity[];
  roomMessages?: AgentRoomMessage[];
  conversationId?: string;
  activeRequestKey?: string;
  graph: IntelWorkflow;
  running: boolean;
}) {
  const [recipient, setRecipient] = useState<string>('orchestrator');
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<AgentRoomMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [localDelivered, setLocalDelivered] = useState<AgentRoomMessage[]>([]);

  const rows = agents.slice(0, 10);
  const admittedRunningAgents = rows.filter((a) => a.state === 'running');
  const open = Boolean(running && conversationId && activeRequestKey), canSendLive = open && !sending;
  const stateWords: Record<string, string> = { queued: 'Waiting', running: 'Working', completed: 'Done', failed: 'Did not finish', cancelled: 'Stopped' };
  const nameOf = (id: string) => id === 'operator' ? 'You' : id === 'orchestrator' ? 'the main model' : agents.find(agent => agent.id === id)?.name || id;

  // Merge streamed roomMessages with any immediate POST acknowledgements without duplicating IDs.
  const mergedMessages = React.useMemo(() => {
    const map = new Map<string, AgentRoomMessage>();
    for (const msg of roomMessages) map.set(msg.id, msg);
    for (const msg of localDelivered) if (!map.has(msg.id)) map.set(msg.id, msg);
    return [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [roomMessages, localDelivered]);

  const sendRoomMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSendLive || !draft.trim() || !conversationId || !activeRequestKey) return;
    setSending(true);
    setError('');
    try {
      const response = await fetch(
        `/api/connectors/research/conversations/${encodeURIComponent(conversationId)}/room/messages`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestKey: activeRequestKey,
            recipient,
            text: draft.trim(),
            ...(replyTo ? { replyToId: replyTo.id } : {}),
          }),
        },
      );
      const body = await response.json().catch(noJson);
      if (!response.ok) {
        throw Error(body.error || 'The message was not sent.');
      }
      if (body.message) {
        setLocalDelivered((prev) => [...prev.filter((m) => m.id !== body.message.id), body.message]);
      }
      setDraft('');
      setReplyTo(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The message was not sent.');
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="intel-coordination" aria-label="Agent coordination">
      {rows.length ? (
        <ExpertClock agents={rows} messages={mergedMessages} running={running} nameOf={nameOf} />
      ) : (
        <p className="intel-state-empty">{running ? 'No expert has started yet.' : graph.deepThink?.enabled || graph.nativeExperts ? 'No expert has worked on this question.' : 'Experts are off. Switch them on under Workflow, Who works on it.'}</p>
      )}

      {/* Messages to the experts can be sent while they work; afterwards the ones that were sent can still be read. */}
      {(open || mergedMessages.length > 0) && <section
        className="intel-state-card intel-room"
        aria-label="Messages to the experts"
        data-testid="agent-coordination-room"
      >
        <h4>Messages to the experts</h4>
        {mergedMessages.length > 0 && (
          <ol className="intel-room-messages" aria-label="Messages">
            {mergedMessages.map((msg) => {
              const parentMsg = msg.replyToId ? mergedMessages.find((m) => m.id === msg.replyToId) : undefined;
              return (
                <li key={msg.id} data-own={msg.sender === 'operator' || undefined}>
                  <small>{nameOf(msg.sender)} to {nameOf(msg.recipient)}{DELIVERY_LABELS[msg.deliveryMode] && ` · ${DELIVERY_LABELS[msg.deliveryMode]}`}</small>
                  {parentMsg && <small>Answer to {nameOf(parentMsg.sender)}: “{parentMsg.text}”</small>}
                  <p>{msg.text}</p>
                  {canSendLive && (
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTo(msg);
                        if (msg.sender !== 'operator') setRecipient(msg.sender);
                      }}
                      className="ge-btn ge-btn-small"
                    >
                      Reply
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        {error && (
          <p role="alert">
            {error}
          </p>
        )}

        {open && <form onSubmit={sendRoomMessage}>
          {replyTo && (
            <div className="intel-room-row">
              <span>Answer to {nameOf(replyTo.sender)}: “{replyTo.text}”</span>
              <button type="button" className="ge-btn ge-btn-small" onClick={() => setReplyTo(null)}>Cancel</button>
            </div>
          )}
          <label className="intel-room-to">
            <span>To</span>
            <select aria-label="Who gets the message" disabled={!canSendLive} value={recipient} onChange={(e) => setRecipient(e.target.value)}>
              <option value="orchestrator">Main model</option>
              {admittedRunningAgents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
            </select>
          </label>
          <div className="intel-room-send">
            <input type="text" className="ge-field" aria-label="Message to the experts" disabled={!canSendLive} maxLength={2000} placeholder="Tell them what to look at…" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <button type="submit" disabled={!canSendLive || !draft.trim()} className="ge-btn">Send</button>
          </div>
        </form>}
      </section>}
    </section>
  );
}
