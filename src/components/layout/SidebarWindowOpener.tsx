import React, { useCallback, useEffect, useRef, useState } from 'react';
import { WindowGlyph } from '../../shared/ui/WindowGlyph';
import './sidebarWindowOpener.css';

/** Opening a feature in a window, built into its sidebar row (owner, 6 Dec 2026: the row icon as the window opener "is
 * not intuitive for new users ... It must look gorgeous, be clear what it does, take up little space, and ideally be
 * built into the sidebar/feature buttons in both expanded and collapsed view").
 *
 * Expanded sidebar: a small glass bead peels out of the row's right end when the row is hovered or focused; pointing at
 * it widens it to say "Open in window", and its window mark (WindowGlyph) lifts the feature's sheet out of the app's
 * pane. Collapsed sidebar: pointing at a row shows its name in a glass label beside the rail, with the same action in
 * it. A feature whose window is open keeps its bead with the sheet out; pointing at it slides the sheet back in (Close
 * window). Motion is transform and opacity only, so it costs no layout, and it is still under reduced motion. The
 * collapsed rail's label is in SidebarRailLabel.tsx and loads only when the sidebar collapses. */

export function SidebarWindowBead({ name, open, onToggle, onIntent }: { name: string; open: boolean; onToggle: (event: React.MouseEvent) => void; onIntent?: () => void }) {
  // The accessible name keeps the words the app has always used for this action.
  const label = `${open ? 'Close' : 'Open'} ${name} in Window`;
  return (
    <button type="button" className="sidebar-window-bead ge-window-glyph-host" data-open={open || undefined} aria-label={label} onClick={onToggle} onPointerEnter={onIntent} onFocus={onIntent}>
      <span className="sidebar-window-bead-pill" aria-hidden="true"><span>{open ? 'Close window' : 'Open in window'}</span></span>
      <span className="sidebar-window-bead-icon" aria-hidden="true"><WindowGlyph out={open} /></span>
    </button>
  );
}

export interface RailLabelTarget { key: string; name: string; open: boolean; row: HTMLElement; onToggle: (event: React.MouseEvent) => void; onNavigate: () => void; onIntent?: () => void }

const LEAVE_GRACE_MS = 140;

/** The collapsed rail's label: one element, moved to the row being pointed at or focused. The pointer can travel from
 * the row onto it; it leaves a moment after the pointer leaves both. */
export function useRailLabel(enabled: boolean) {
  const [target, setTarget] = useState<RailLabelTarget | null>(null);
  const leave = useRef(0);
  const show = useCallback((next: RailLabelTarget) => { window.clearTimeout(leave.current); setTarget(next); }, []);
  const hide = useCallback((now = false) => {
    window.clearTimeout(leave.current);
    if (now) { setTarget(null); return; }
    leave.current = window.setTimeout(() => setTarget(null), LEAVE_GRACE_MS);
  }, []);
  const hold = useCallback(() => window.clearTimeout(leave.current), []);
  useEffect(() => { if (!enabled) { window.clearTimeout(leave.current); setTarget(null); } }, [enabled]);
  useEffect(() => () => window.clearTimeout(leave.current), []);
  return { target: enabled ? target : null, show, hide, hold };
}
