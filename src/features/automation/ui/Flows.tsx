import './flows.css';
import { useCallback, useEffect, useState } from 'react';
import { readPlace, writePlace } from '../../../platform/rememberedPlace';
import { isStepKind, lookAtFlows, useFlows, type FlowListItem } from '../runtime/flowClient';
import { takeFlowRequest, useFlowRequest } from '../runtime/flowHandover';
import { Editor, type Opened } from './Editor';
import { restStories } from './flowLocal';
import { Start } from './Start';

/**
 * Workflows and automations (22 Dec 2026): one place for what a person starts and what starts by itself, because people
 * did not understand two names for it. The start screen asks what they want at the end; the editor shows the steps as
 * sentences beside their live result. `slot` is the free end of the tab row, so the screen adds no header of its own;
 * `home` counts the presses on the tab that is open already, which go back to the start screen.
 */
const PLACE = 'flows';
const isOpened = (value: unknown): value is Opened => { const opened = value as Opened | null; return Boolean(opened?.flow?.id && Array.isArray(opened.flow.steps) && opened.flow.steps.every(step => isStepKind(step?.kind))); };

export default function Flows({ first, slot, home = 0 }: { first?: 'workflow' | 'automation'; slot: HTMLElement | null; home?: number }) {
  const { flows, state } = useFlows(), request = useFlowRequest();
  // The workflow in hand comes back after a visit to another feature, a draft that is not kept yet included.
  const [hand, setHand] = useState<{ opened: Opened | null; key: number }>(() => ({ opened: home ? null : readPlace(PLACE, isOpened) || null, key: 0 }));
  const [toast, setToast] = useState<{ text: string; action?: { label: string; run(): void } } | null>(null);
  const open = useCallback((opened: Opened | null) => { writePlace(PLACE, opened ? { flow: opened.flow, saved: opened.saved } : undefined); setHand(old => ({ opened, key: old.key + 1 })); }, []);
  const keep = useCallback((flow: FlowListItem) => writePlace(PLACE, { flow, saved: true }), []);
  useEffect(() => { const leave = lookAtFlows(); return () => { leave(); restStories(); }; }, []);
  useEffect(() => { if (home) open(null); }, [home]);
  useEffect(() => { if (request) { open({ flow: request.flow, saved: flows.some(flow => flow.id === request.flow.id) || Boolean(request.runId), ...(request.runId ? { runId: request.runId } : {}) }); takeFlowRequest(request.sequence); } }, [request?.sequence]);
  // It was changed or deleted in another window since this one kept its place.
  useEffect(() => {
    const held = state === 'ready' ? readPlace(PLACE, isOpened) : undefined;
    if (!held?.saved) return;
    const now = flows.find(flow => flow.id === held.flow.id);
    if (!now) open(null); else if (now.updatedAt > held.flow.updatedAt) open({ ...held, flow: now });
  }, [state]);
  return (
    <div className="flows">
      {hand.opened ? <Editor key={hand.key} opened={hand.opened} slot={slot} onAll={() => open(null)} onOpen={open} onKeep={keep} offer={(text, action) => setToast({ text, ...(action ? { action } : {}) })} />
        : <Start first={first} flows={flows} listState={state} slot={slot} onOpen={open} />}
      {toast && <Toast key={toast.text} text={toast.text} action={toast.action} onDone={() => setToast(null)} />}
    </div>
  );
}
function Toast({ text, action, onDone }: { text: string; action?: { label: string; run(): void }; onDone(): void }) {
  useEffect(() => { const timer = setTimeout(onDone, 9_000); return () => clearTimeout(timer); }, []);
  return <div className="flow-toast" role="status"><span>{text}</span>{action && <button type="button" className="flow-quiet" onClick={() => { action.run(); onDone(); }}>{action.label}</button>}</div>;
}
