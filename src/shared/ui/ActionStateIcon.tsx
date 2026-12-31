import React from 'react';

export type ActionState = 'idle' | 'busy' | 'done' | 'error';

/**
 * An action's icon that follows its work (reference: the action button in the owner's 6 Dec 2026 examples): the action's
 * own icon, a turning ring while the work runs, then a check that draws itself when the work is done. The button's label
 * says the same in words; this icon adds nothing a screen reader needs (liquidGlass.css, "Action states").
 */
export default function ActionStateIcon({ state, children }: { state: ActionState; children: React.ReactNode }) {
  return (
    <span className="ge-action-icon" data-state={state} aria-hidden="true">
      {state === 'busy' ? <span className="ge-action-ring" />
        : state === 'done' ? <svg viewBox="0 0 16 16" width="13" height="13"><path d="M3.2 8.6 6.4 11.7 12.8 4.6" pathLength={1} /></svg>
          : children}
    </span>
  );
}
