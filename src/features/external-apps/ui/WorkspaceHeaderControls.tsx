import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/** Presentation only: provider workspaces still own consent and request state. */
export function WorkspaceHeaderControls({ target, children }: { target?: HTMLElement | null; children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!target) return;
    const close = (event: PointerEvent | KeyboardEvent) => {
      const details = root.current?.querySelector<HTMLDetailsElement>('details[open]');
      if (!details) return;
      const escape = event.type === 'keydown' && (event as KeyboardEvent).key === 'Escape';
      const outside = event.type === 'pointerdown' && event.target !== null && !details.contains(event.target as Node);
      if (!escape && !outside) return;
      details.open = false;
      if (escape) {
        event.preventDefault();
        details.querySelector<HTMLElement>('summary')?.focus();
      }
    };
    const doc = root.current?.ownerDocument ?? document;
    doc.addEventListener('pointerdown', close);
    doc.addEventListener('keydown', close);
    return () => {
      doc.removeEventListener('pointerdown', close);
      doc.removeEventListener('keydown', close);
    };
  }, [target]);
  const controls = <div ref={root} className={`external-workspace-controls${target ? ' external-workspace-controls-header' : ''}`}>{children}</div>;
  return target ? createPortal(controls, target) : controls;
}
