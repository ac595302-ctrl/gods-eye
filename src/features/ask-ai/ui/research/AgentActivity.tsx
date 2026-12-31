import React, { useId } from 'react';
import { ChevronDown } from 'lucide-react';

export interface AgentActivityItem {
  id: string;
  name: string;
  task: string;
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  summary?: string;
}

interface AgentActivityProps {
  agents: AgentActivityItem[];
  running: boolean;
}

const STATE_LABELS: Record<AgentActivityItem['state'], string> = {
  queued: 'Queued',
  running: 'Working',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

function pluralizeAgent(count: number) {
  return count === 1 ? 'agent' : 'agents';
}

function activityOutcome(agents: AgentActivityItem[]) {
  if (!agents.length) return 'No agent activity';
  if (agents.some((agent) => agent.state === 'failed')) return 'Needs attention';
  if (agents.some((agent) => agent.state === 'cancelled')) return 'Stopped';
  if (agents.every((agent) => agent.state === 'completed')) return 'Complete';
  if (agents.some((agent) => agent.state === 'running')) return 'Finishing';
  return agents.some(agent => agent.state === 'queued') ? 'Queued' : 'Finished';
}

export default function AgentActivity({ agents, running }: AgentActivityProps) {
  const contentId = useId();
  const workingCount = agents.filter((agent) => agent.state === 'running').length;
  const overview = running
    ? `${workingCount} ${pluralizeAgent(workingCount)} working`
    : agents.length
      ? `${agents.length} ${pluralizeAgent(agents.length)} · ${activityOutcome(agents)}`
      : 'No agent activity';

  return (
    <details className="agent-activity" aria-label="Agent activity" data-running={running ? 'true' : 'false'}>
      <summary className="agent-activity-summary" aria-controls={contentId}>
        <span className="agent-activity-indicator" aria-hidden="true" />
        <span className="agent-activity-overview">{overview}</span>
        <ChevronDown className="agent-activity-chevron" size={14} aria-hidden="true" />
      </summary>
      <div className="agent-activity-content" id={contentId}>
        {agents.length ? (
          <ul className="agent-activity-list" aria-label="Agent details">
            {agents.map((agent) => (
              <li className="agent-activity-card" data-state={agent.state} key={agent.id}>
                <article aria-label={`${agent.name}: ${STATE_LABELS[agent.state]}`}>
                  <div className="agent-activity-card-heading">
                    <h3>{agent.name}</h3>
                    <span className="agent-activity-state" data-state={agent.state}>
                      {STATE_LABELS[agent.state]}
                    </span>
                  </div>
                  <p className="agent-activity-task">{agent.task}</p>
                  {agent.summary && <p className="agent-activity-note">{agent.summary}</p>}
                </article>
              </li>
            ))}
          </ul>
        ) : (
          <p className="agent-activity-empty">No individual agents to display.</p>
        )}
      </div>
    </details>
  );
}
