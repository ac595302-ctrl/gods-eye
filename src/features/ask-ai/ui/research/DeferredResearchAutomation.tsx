import React, { useState } from 'react';
import { Bot } from 'lucide-react';
import { deferredResearchFeature } from './DeferredResearchFeature';

const Automation = deferredResearchFeature<React.ComponentProps<typeof import('./AutomationPanel').default>>(
  () => import('./AutomationPanel'), 'Tasks',
);

export default function DeferredResearchAutomation() {
  const [requested, setRequested] = useState(false);
  if (requested) return <Automation initialOpen onLoadClose={() => setRequested(false)} />;
  return <div className="automation-panel" data-open={false}>
    <button type="button" className="automation-trigger" aria-label="Tasks and schedules" aria-expanded={false}
      aria-controls="research-automations-drawer" title="Tasks & schedules" onClick={() => setRequested(true)}>
      <Bot size={14} aria-hidden="true" /><span className="automation-trigger-label">Tasks</span>
    </button>
  </div>;
}

/** Tasks as a place of its own (Intel Search). */
export function ResearchAutomationPage({ shown }: { shown: boolean }) {
  return <Automation page={shown ? 'shown' : 'hidden'} />;
}
