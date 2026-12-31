import React, { useEffect, useMemo, useState } from 'react';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { agentClock } from '../../../shared/agentTimes';
import type { AgentRoomMessage } from '../../../shared/agentCoordinationRoom';
import type { ResearchAgentActivity } from '../../../shared/externalResearch';
import { formatClock, formatDuration } from '../../ask-ai/ui/research/runCardModel';

const WORDS: Record<ResearchAgentActivity['state'], string> = { queued: 'Waiting', running: 'Works now', completed: 'Done', failed: 'Did not finish', cancelled: 'Stopped' };

/** Who worked when: every expert as a row on one clock, with the messages it received as marks (owner, 23 Dec 2026). A row
 * opens its task and what it found. Chats without times show the same rows without a clock. */
export default function ExpertClock({ agents, messages, running, nameOf }: { agents: ResearchAgentActivity[]; messages: AgentRoomMessage[]; running: boolean; nameOf(id: string): string }) {
  const works = running && agents.some((agent) => agent.state === 'running'), [now, setNow] = useState(Date.now), [open, setOpen] = useState('');
  const ownerWindow = useOwnerWindow();
  useEffect(() => { if (!works) return; setNow(Date.now()); const timer = startVisibilityOwnedInterval(() => setNow(Date.now()), 1000, { ownerWindow }); return () => timer.stop(); }, [works]);
  const clock = useMemo(() => agentClock(agents, now), [agents, now]), rows = new Map(clock?.rows.map((row) => [row.agent.id, row]));
  const share = (value: number) => `${(Math.min(1, Math.max(0, value)) * 100).toFixed(2)}%`;
  return <div className="expert-clock">
    <ol aria-label="Experts on one clock">{agents.map((agent) => {
      const row = rows.get(agent.id), received = clock ? messages.filter((message) => message.recipient === agent.id && Date.parse(message.createdAt) >= clock.start) : [];
      return <li key={agent.id} data-state={agent.state}><button type="button" aria-expanded={open === agent.id} onClick={() => setOpen((current) => current === agent.id ? '' : agent.id)}>
        <span className="expert-clock-words"><strong>{agent.name}</strong><small>{WORDS[agent.state]}{row ? ` · ${formatDuration(row.ms)}` : ''}</small></span>
        {clock && <span className="expert-clock-track" aria-hidden="true">{row && <i style={{ left: share(row.from), width: `max(6px, ${share(row.width)})` }} />}
          {received.map((message) => <b key={message.id} title={`Message from ${nameOf(message.sender)}`} style={{ left: share((Date.parse(message.createdAt) - clock.start) / clock.total) }} />)}</span>}</button>
        {open === agent.id && <div className="expert-clock-in"><p>{agent.task}</p>{agent.summary && <p>{agent.summary}</p>}</div>}</li>;
    })}</ol>
    {clock && <p className="expert-clock-scale" aria-hidden="true"><span>0:00</span><span>{formatClock(clock.total / 2)}</span><span>{formatClock(clock.total)}</span></p>}
  </div>;
}
