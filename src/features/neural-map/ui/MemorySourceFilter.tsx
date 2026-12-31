import { useEffect, useRef, useState, type RefObject } from "react";
import {RECENT_WINDOWS,recentWindowRange} from '../../../shared/newsDays';
import { X } from "lucide-react";
import { memoryProvenanceSchema, type MemoryProvenanceFilter } from "../../../shared/memoryProvenance";
import "./memorySourceFilter.css";
import NeuralRecordFilter from './NeuralRecordFilter';
import type {WorldMemoryNode} from '../../../types/worldMemory';
import {memoryOriginLabel} from '../../../shared/memoryOriginLabel';
import {groupMemoryOrigins} from '../../../shared/memoryOriginGroups';
import DateField from '../../../components/ui/DateField';
export default function MemorySourceFilter({
  value,
  onApply,
  onClose, nodes=[], excluded=[], returnFocus,
}: {
  value?: MemoryProvenanceFilter;
  onApply(value?: MemoryProvenanceFilter, excluded?:string[]): void;
  nodes?:WorldMemoryNode[]; excluded?:string[];
  returnFocus?:RefObject<HTMLElement|null>;
  onClose(): void;
}) {
  const panel=useRef<HTMLElement>(null);
  useEffect(()=>{const previous=(panel.current?.ownerDocument??document).activeElement as HTMLElement|null;panel.current?.querySelector<HTMLButtonElement>('button')?.focus();return()=>{const target=returnFocus?.current||previous;if(target?.isConnected)target.focus();};},[]);
  const [draft, setDraft] = useState<MemoryProvenanceFilter>(value || {}),
    [rows, setRows] = useState<any[]>([]),
    [after, setAfter] = useState<string | undefined>(),
    [next, setNext] = useState<string | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const [reset, setReset] = useState(0);
  const [tab,setTab]=useState<'apps'|'keywords'|'records'>('apps');
  const [hidden,setHidden]=useState(excluded);
  const [origins,setOrigins]=useState<string[]>([]),[originError,setOriginError]=useState('');
  const [originAttempt,setOriginAttempt]=useState(0),[appQuery,setAppQuery]=useState(''),[originAfter,setOriginAfter]=useState(''),[originNext,setOriginNext]=useState<string|null>(null);
  const [counts,setCounts]=useState<Record<string,number>>(()=>Object.create(null));
  useEffect(()=>{
    const owner=new AbortController();setOriginError('');
    const timeout=setTimeout(()=>owner.abort(new DOMException('App origins timed out. Retry origins.','TimeoutError')),15000);
    const params=new URLSearchParams({counts:'1'});if(originAfter)params.set('after',originAfter);
    fetch('/api/world-memory/library/origins?'+params,{signal:owner.signal,credentials:'same-origin'}).then(async response=>{if(!response.ok)throw Error('App origins could not be read.');return response.json();}).then(data=>{
      if(owner.signal.aborted)return;
      const apps=Array.isArray(data.origins)?data.origins.filter((id:unknown):id is string=>typeof id==='string').slice(0,60):[];
      setOrigins(apps);setOriginNext(typeof data.next==='string'?data.next:null);
      const totals:Record<string,number>=Object.create(null);for(const id of apps)if(Number.isSafeInteger(data.counts?.[id])&&data.counts[id]>=0)totals[id]=data.counts[id];setCounts(totals);
    }).catch(error=>{if(!owner.signal.aborted||owner.signal.reason?.name==='TimeoutError')setOriginError(error.message);}).finally(()=>clearTimeout(timeout));
    return()=>{clearTimeout(timeout);owner.abort();};
  },[originAttempt,originAfter]);
  const appOptions=[...new Set([...origins,...(draft.apps||[]),...(draft.app?[draft.app]:[])])].sort((a,b)=>memoryOriginLabel(a).localeCompare(memoryOriginLabel(b)));
  const chosen=draft.apps||(draft.app?[draft.app]:undefined);
  const setApps=(apps:string[]|undefined)=>setDraft(current=>{const next={...current};delete next.app;if(apps===undefined)delete next.apps;else next.apps=apps;return next;});
  const [openGroups,setOpenGroups]=useState<string[]>([]);
  const toggleOrigins=(ids:string[],include:boolean)=>{
    if(chosen===undefined&&(originNext||originAfter)){setOriginError('There are more app pages than this one. Choose Select none, then tick the apps you want, so no app is left out without notice.');return;}
    const next=new Set(chosen||appOptions);for(const id of ids){if(include)next.add(id);else next.delete(id);}setApps([...next]);
  };
  const [advanced,setAdvanced]=useState(Boolean(value?.app||value?.connector||value?.kind||value?.topic||value?.query));
  const valid=memoryProvenanceSchema.safeParse(draft).success;
  const key = JSON.stringify(draft);
  const updateTerms = (field: 'containsAll' | 'excludes' | 'publishers' | 'topics', text: string) => setDraft(current => {
    const next = {...current};
    const values = [...new Set(text.split(',').map(term => term.trim()).filter(Boolean))];
    if(values.length) next[field] = values; else delete next[field];
    return next;
  });
  useEffect(() => {
    setAfter(undefined);
  }, [key]);
  useEffect(() => {
    if(!valid){setRows([]);setNext(null);setLoading(false);setError('Use up to 8 entries per phrase, publisher or topic field, each at most 120 characters, and valid dates.');return;}
    setRows([]);setNext(null);setError('');
    const controller = new AbortController();
    const deadline = setTimeout(
      () =>
        controller.abort(
          new DOMException(
            "Source preview timed out. Retry by changing a criterion.",
            "TimeoutError",
          ),
        ),
      15000,
    );
    const timer = setTimeout(() => {
      setLoading(true);
      setRows([]);
      setNext(null);
      setError("");
      const params = new URLSearchParams({ provenance: key });
      if (after) params.set("after", after);
      fetch((draft.connector === "gmail" ? "/api/connectors/gmail/neural?" : "/api/world-view/sources?") + params, {
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) throw Error("Source preview unavailable.");
          return response.json();
        })
        .then((data) => {
          if (!controller.signal.aborted) {
            setRows(data.records || []);
            setNext(data.next || null);
          }
        })
        .catch((e) => {
          if (
            !controller.signal.aborted ||
            controller.signal.reason?.name === "TimeoutError"
          )
            setError(
              controller.signal.aborted
                ? controller.signal.reason.message
                : e.message,
            );
        })
        .finally(() => {
          if (
            !controller.signal.aborted ||
            controller.signal.reason?.name === "TimeoutError"
          )
            setLoading(false);
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      clearTimeout(deadline);
      controller.abort();
    };
  }, [key, after, valid]);
  const update = (field: keyof MemoryProvenanceFilter, value: string) =>
    setDraft((current) => {
      const next = { ...current };
      if (value.trim()) Object.assign(next, { [field]: value });
      else delete next[field];
      return next;
    });
  return (
    <section
      ref={panel}
      className="memory-source-filter"
      aria-modal="true"
      onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onClose();}if(event.key==='Tab'){const elements=[...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary')||[])].filter(element=>element.getClientRects().length);const first=elements[0],last=elements.at(-1);if(event.shiftKey&&event.currentTarget.ownerDocument.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&event.currentTarget.ownerDocument.activeElement===last){event.preventDefault();first?.focus();}}}}
      role="dialog"
      data-html2canvas-ignore={draft.connector === "gmail" ? "true" : undefined}
      aria-label="Filter Neural Map"
    >
      <header>
        <div>
          <h3>Filter Neural Map</h3>
          <p>
            Choose what appears in this map and its research.
          </p>
        </div>
        <button aria-label="Close filters" onClick={onClose}>
          <X size={16} />
        </button>
      </header>
      <nav className="memory-filter-tabs" aria-label="Filter sections">{([['apps','Apps & sources'],['keywords','Keywords & dates'],['records','Loaded records']] as const).map(([id,label])=><button key={id} type="button" aria-pressed={tab===id} onClick={()=>setTab(id)}>{label}{id==='records'&&hidden.length?` · ${hidden.length} hidden`:''}</button>)}</nav>
      <div className="memory-filter-body">
      <section hidden={tab!=='apps'}>
        <div className="memory-app-heading"><strong>Include apps</strong><button type="button" onClick={()=>setApps(undefined)}>Select all</button><button type="button" onClick={()=>setApps([])}>Select none</button></div>
        <p>{chosen===undefined?'All eligible apps, including new origins.':chosen.length?(()=>{const apps=groupMemoryOrigins(chosen).length;return `${apps===1?'1 app':`${apps} apps`} selected. New origins are not included.`;})():'No apps selected. The map and Memory retrieval will be empty.'}</p>
        {originError&&<p role="alert">{originError} <button type="button" onClick={()=>setOriginAttempt(value=>value+1)}>Retry origins</button></p>}
        <label className="memory-app-search">Find an app<input aria-label="Find an app" placeholder="Search origin apps" value={appQuery} onChange={event=>setAppQuery(event.target.value)}/></label>
        <div className="memory-app-options">{groupMemoryOrigins(appOptions,counts).filter(group=>{const query=appQuery.trim().toLocaleLowerCase();return !query||[group.label,...group.parts.map(part=>part.label),...group.ids].join(' ').toLocaleLowerCase().includes(query);}).map(group=>{
          // One row per feature (F-175): its older origin names and subsections are parts of it, not rows of their own.
          const every=chosen===undefined||group.ids.every(id=>chosen.includes(id)),some=chosen===undefined||group.ids.some(id=>chosen.includes(id));
          const expanded=openGroups.includes(group.label);
          return <div className="memory-app-group" key={group.label}>
            <label><input type="checkbox" aria-label={'Include '+group.label} checked={every} ref={element=>{if(element)element.indeterminate=some&&!every;}} onChange={()=>toggleOrigins(group.ids,!every)}/><span>{group.label}{group.count!==undefined&&<small>{group.count.toLocaleString()} retained {group.count===1?'source':'sources'}</small>}</span></label>
            {group.parts.length>1&&<button type="button" className="memory-app-parts-toggle" aria-expanded={expanded} onClick={()=>setOpenGroups(current=>expanded?current.filter(label=>label!==group.label):[...current,group.label])}>{expanded?'Hide parts':`${group.parts.length} parts`}</button>}
            {expanded&&group.parts.length>1&&<div className="memory-app-parts">{group.parts.map(part=>{const on=chosen===undefined||part.ids.every(id=>chosen.includes(id));return <label key={part.label}><input type="checkbox" aria-label={'Include part '+part.label} checked={on} onChange={()=>toggleOrigins(part.ids,!on)}/><span>{part.label}{part.count!==undefined&&<small>{part.count.toLocaleString()}</small>}</span></label>;})}</div>}
          </div>;
        })}</div>
        <small>Counts show retained sources before filtering.</small>
        <div className="memory-app-heading">{originAfter&&<button type="button" onClick={()=>setOriginAfter('')}>First app page</button>}{originNext&&<button type="button" onClick={()=>setOriginAfter(originNext)}>Next app page</button>}</div>
      </section>
      <div className="memory-source-fields" key={reset} hidden={tab!=='keywords'}>
        <label className="memory-filter-wide">Must contain every phrase<input aria-label="Must contain every phrase" placeholder="Elon Musk, Tesla" maxLength={960} defaultValue={draft.containsAll?.join(', ') || ''} onChange={e=>updateTerms('containsAll',e.target.value)}/><small>Separate up to 8 phrases with commas. Searches article text and retained source previews.</small></label>
        <label className="memory-filter-wide">Exclude any phrase<input aria-label="Exclude any phrase" placeholder="e.g. cryptocurrency, election" maxLength={960} defaultValue={draft.excludes?.join(', ') || ''} onChange={e=>updateTerms('excludes',e.target.value)}/></label>
        <label>Publishers<input aria-label="Publishers" list="memory-publisher-options" placeholder="e.g. Reuters, BBC News" maxLength={960} defaultValue={draft.publishers?.join(', ') || ''} onChange={e=>updateTerms('publishers',e.target.value)}/><small>Retained publisher names; comma separated.</small><datalist id="memory-publisher-options">{[...new Set(rows.map(row=>row.publisher).filter(Boolean))].slice(0,100).map(publisher=><option key={publisher} value={publisher}/>)}</datalist></label>
        <label>Any topic<input aria-label="Any topic" placeholder="e.g. finance, sports" maxLength={960} defaultValue={draft.topics?.join(', ') || ''} onChange={e=>updateTerms('topics',e.target.value)}/><small>Recorded classifications; comma separated.</small></label>
        <label>Published from<DateField aria-label="Published from" value={draft.publishedFrom || ''} onValueChange={value=>update('publishedFrom',value)}/></label>
        <label>Published through<DateField aria-label="Published through" value={draft.publishedTo || ''} onValueChange={value=>update('publishedTo',value)}/><small>UTC dates; undated sources are excluded.</small></label>
        <div className="memory-filter-wide memory-date-presets" role="group" aria-label="Published within">{RECENT_WINDOWS.map(window=>{const range=recentWindowRange(window.days);const active=draft.publishedFrom===range.publishedFrom&&draft.publishedTo===range.publishedTo;return <button key={window.id} type="button" aria-pressed={active} onClick={()=>{update('publishedFrom',range.publishedFrom);update('publishedTo',range.publishedTo);}}>{window.label}</button>;})}<button type="button" aria-pressed={!draft.publishedFrom&&!draft.publishedTo} onClick={()=>{update('publishedFrom','');update('publishedTo','');}}>Any date</button></div>
      </div>
      <details hidden={tab!=='apps'} className="memory-filter-more" open={advanced} onToggle={event=>setAdvanced(event.currentTarget.open)}><summary>Subsection, connector & import scope</summary><div className="memory-source-fields">
        <label>
          Connected source
          <select
            aria-label="Connected source"
            value={draft.connector || ""}
            onChange={(e) => update("connector", e.target.value)}
          >
            <option value="">All eligible connectors</option>
            <option value="gmail">Saved Gmail evidence</option>
            <option value="x">Saved X evidence</option>
            <option value="reddit">Saved Reddit evidence</option>
          </select>
        </label>
        <label>
          Required topic / category
          <input
            aria-label="Topic / category"
            list="memory-source-topics"
            placeholder="e.g. finance, sports, cybersecurity"
            value={draft.topic || ""}
            onChange={(e) => update("topic", e.target.value)}
          />
          <datalist id="memory-source-topics">
            {[...new Set(rows.flatMap((row) => row.topics || []))]
              .slice(0, 100)
              .map((topic) => (
                <option key={topic} value={topic} />
              ))}
          </datalist>
        </label>
        <label>
          Source type
          <input
            aria-label="Source type"
            list="memory-source-kinds"
            placeholder="All types"
            value={draft.kind || ""}
            onChange={(e) => update("kind", e.target.value)}
          />
          <datalist id="memory-source-kinds">
            {[...new Set(rows.map((row) => row.sourceKind))].map((kind) => (
              <option key={kind} value={kind} />
            ))}
          </datalist>
        </label>
        <label>
          Source or import name
          <input
            aria-label="Source or import name"
            placeholder="Search retained source titles"
            value={draft.query || ""}
            maxLength={200}
            onChange={(e) => update("query", e.target.value)}
          />
        </label>
        </div></details>
      <div hidden={tab!=='records'}><NeuralRecordFilter nodes={nodes} excluded={hidden} onChange={setHidden}/></div>
      {draft.publishedFrom && draft.publishedTo && draft.publishedFrom > draft.publishedTo && <p role="alert">The end date must be on or after the start date.</p>}
      {draft.connector === "gmail" && <p>Gmail searches only individually granted labels and topics. Publisher and publication-date filters do not apply. Message bodies stay in Gmail and are excluded from Neural Research and exports.</p>}
      {error && <p role="alert">{draft.apps&&draft.apps.length>64?'Select up to 64 individual apps, or use Select all.':error}</p>}
      <details className="memory-source-preview" hidden={tab!=='apps'}><summary>Preview matching sources{loading?' · checking…':''}</summary><div>

        {rows.slice(0, 12).map((row) => (
          <button
            key={row.sourceId}
            aria-pressed={draft.sourceId === row.sourceId}
            onClick={() =>
              update(
                "sourceId",
                draft.sourceId === row.sourceId ? "" : row.sourceId,
              )
            }
          >
            <span>{row.label}</span>
            <small>
              {memoryOriginLabel(row.sourceApp)}
            </small>
          </button>
        ))}
        {!loading && !rows.length && (
          <p>
            No preview matches. Restricted connector content requires its
            existing grant; filters do not expand access.
          </p>
        )}
        {draft.sourceId && (
          <button onClick={() => update("sourceId", "")}>
            Clear selected source
          </button>
        )}
        {next && (
          <button onClick={() => setAfter(next)}>Next source page</button>
        )}
        <small>
          First {Math.min(12, rows.length)} of this bounded source page. The
          applied predicate covers all matching eligible records, not just this
          preview.
        </small>
      </div></details>
      </div>
      <footer>
        <button
          onClick={() => {
            setDraft({}); setHidden([]); setReset(value=>value+1);
          }}
        >
          Reset filters
        </button>
        <button onClick={onClose}>Cancel</button>
        <button
          disabled={!valid||Boolean(draft.publishedFrom && draft.publishedTo && draft.publishedFrom > draft.publishedTo)||Boolean(draft.connector==='gmail'&&(draft.publishers?.length||draft.publishedFrom||draft.publishedTo))}
          onClick={() => {
            onApply(Object.keys(draft).length ? draft : undefined,hidden);
            onClose();
          }}
        >
          {draft.connector === "gmail" ? "Show private references" : "Apply filters"}
        </button>
      </footer>
    </section>
  );
}
