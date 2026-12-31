import { SquareStack } from 'lucide-react';
import { setSessionsTogether, useSessionsTogether } from './sessionLink';
import './sessionLink.css';

/** The switch for open sessions working together: Settings › Memory and the launcher's Sessions (owner, 6 Dec 2026:
 * "share data ONLY IF ALLOWED BY THE USER IN SETTINGS (IDK IF LAUNCER, SETTINGS OR BOTH)"). Off by default. */
export default function SessionsTogetherSettings({ compact = false }: { compact?: boolean }) {
  const on = useSessionsTogether();
  return (
    <section className="sessions-together" data-compact={compact || undefined} aria-labelledby="sessions-together-title">
      <SquareStack size={15} aria-hidden="true" />
      <div>
        <h3 id="sessions-together-title">Open sessions work together</h3>
        <p>{compact
          ? 'Send screens between sessions on this device. You choose what opens. Running work stays visible either way.'
          : 'Sessions open at the same time on this device can send a screen to each other. It opens there only when you choose Open. Which sessions are open and what they work on is always listed under Sessions. Saved research is in Unified Memory for every session either way.'}</p>
      </div>
      <button type="button" role="switch" aria-checked={on} aria-label="Open sessions work together" className="memory-switch" onClick={() => setSessionsTogether(!on)}><span aria-hidden="true" /></button>
    </section>
  );
}
