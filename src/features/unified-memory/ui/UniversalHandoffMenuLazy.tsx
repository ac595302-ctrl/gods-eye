import React, { Suspense} from 'react';
import { lazy } from '../../../platform/lazyView';
import { Send } from 'lucide-react';
import type { HandoffCandidateRecord } from './UniversalHandoffMenu';
import type { UniversalHandoffDestination } from '../../../shared/universalHandoff';

const UniversalHandoffMenu = lazy(() => import('./UniversalHandoffMenu'), 0);
/** For a host whose first picture has the button: the real one is there at once, not a grey one before it. */
export const preloadHandoffMenu = () => { void UniversalHandoffMenu.preload(); };

/** The shared Handoff menu, loaded when a host first shows it, so routes do not carry the menu and its contract
 * code up front (World Map and Unified Files have tight route budgets). The placeholder is the same button,
 * disabled for the moment the menu takes to load, so the host's layout does not move. */
export default function UniversalHandoffMenuLazy(props: {
  records: readonly HandoffCandidateRecord[];
  origin: string;
  label?: string;
  className?: string;
  destinations?: readonly UniversalHandoffDestination[];
  /** Only actions that verify the pinned record revision and sources. */
  canonicalOnly?: boolean;
  onCompleted?: () => void;
  grokBotText?: () => string | Promise<string>;
  startOpen?: boolean;
}) {
  if (!props.records.length) return null;
  const label = props.label || 'Handoff';
  const placeholder = (
    <button type="button" className={props.className} disabled aria-busy="true">
      <Send size={14} aria-hidden="true" />
      {label}
      {props.records.length > 1 ? ` (${props.records.length})` : ''}
    </button>
  );
  return <Suspense fallback={placeholder}><UniversalHandoffMenu {...props} /></Suspense>;
}
