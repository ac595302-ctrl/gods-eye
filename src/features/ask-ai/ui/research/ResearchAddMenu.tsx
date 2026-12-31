import { useEffect, useRef, useState, type ComponentType } from 'react';
import { ListChecks, Paperclip, Plug, Plus, UsersRound } from 'lucide-react';
import type { ResearchClient } from './researchClient';
import { isNode } from '../../../../platform/dom/realmSafe';
import type { ResearchEngineId } from '../../../../shared/externalResearch';

export default function ResearchAddMenu({ engine, client, busy, onFiles, onAgents, onPlugins, onPlan, plan, showExtensions = true }: {
  engine: ResearchEngineId; client: ResearchClient; busy: boolean; onFiles(): void; onAgents?(): void; onPlugins?(): void; onPlan?(): void; plan?: boolean; showExtensions?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => { if (isNode(event.target) && !ref.current?.contains(event.target)) setOpen(false); };
    const doc = ref.current?.ownerDocument ?? document;
    doc.addEventListener('pointerdown', dismiss);
    return () => doc.removeEventListener('pointerdown', dismiss);
  }, [open]);
  const action = (callback: () => void) => { setOpen(false); callback(); };
  return <div ref={ref} className="research-add-control" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); buttonRef.current?.focus(); } }}>
    <button type="button" ref={buttonRef} className="research-composer-chip research-attach-button" aria-label="Add files and harness features" aria-expanded={open} disabled={busy} onClick={() => setOpen(value => !value)}><Plus size={18} /></button>
    {/* What can be added to a question. Chats open from the title, your instructions from the settings: one place each. */}
    {open && <div className="research-add-menu" role="group" aria-label="Add to research">
      <button type="button" onClick={() => action(onFiles)}><Paperclip size={17} strokeWidth={1.7} aria-hidden="true" />Files</button>
      {onPlan && <button type="button" aria-pressed={plan} onClick={() => action(onPlan)}><ListChecks size={17} strokeWidth={1.7} aria-hidden="true" />{plan ? 'Return to chat' : 'Plan mode'}</button>}
      {engine === 'codex' && onAgents && <button type="button" onClick={() => action(onAgents)}><UsersRound size={17} strokeWidth={1.7} aria-hidden="true" />Several agents</button>}
      {onPlugins && <button type="button" onClick={() => action(onPlugins)}><Plug size={17} strokeWidth={1.7} aria-hidden="true" />Plugins</button>}
      {showExtensions && <AccountExtensions engine={engine} client={client}/>}
    </div>}
  </div>;
}

// The account catalog is useful only after opening Add. Keep its code off every
// conversation's initial path; failed imports recover within this menu.
function AccountExtensions(props: {engine:ResearchEngineId;client:ResearchClient}) {
  const [Panel,setPanel]=useState<ComponentType<typeof props>|null>(null);
  const [failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let retired=false;setFailed(false);
    import('./ResearchAccountExtensions').then(module=>{if(!retired)setPanel(()=>module.default);},()=>{if(!retired)setFailed(true);});
    return()=>{retired=true;};
  },[attempt]);
  if(Panel)return <Panel {...props}/>;
  return failed?<p role="alert">Account extensions could not load. <button type="button" onClick={()=>setAttempt(value=>value+1)}>Retry account extensions</button></p>:<p role="status">Loading account extensions…</p>;
}
