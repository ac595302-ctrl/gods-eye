import { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../../../../store/useAppStore';
type Mention = {
    key: string;
    rawText: string;
    context: string;
    field: string;
    reason: string;
    status: string;
    subtype?: string;
};
type Review = {
    projectionId: string;
    title: string;
    sourceId: string;
    url: string | null;
    publisher: string;
    mentions: Mention[];
};
type Target = {
    id: string;
    label: string;
    subtype: string;
    description: string;
    identifiers: Record<string, string>;
};
async function request<T>(url: string, signal: AbortSignal, body?: unknown): Promise<T> {
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]), cache: 'no-store', ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    if (!response.ok)
        throw Error(result.error || 'News identity review is unavailable.');
    return result;
}
export default function NewsActorRepairPanel({ onChanged,initialQuery }: {
    initialQuery?:string;
    onChanged: () => Promise<void>;
}) {
    const [records, setRecords] = useState<Review[]>([]), [cursor, setCursor] = useState<string | null>(null), [busy, setBusy] = useState(''), [notice, setNotice] = useState(''), [error, setError] = useState('');
    const [reading,setReading]=useState(true),[retry,setRetry]=useState(0);
    const [allMentions,setAllMentions]=useState(false),[recordQuery,setRecordQuery]=useState(initialQuery||'');
    const [selected, setSelected] = useState<{
        record: Review;
        mention: Mention;
    } | null>(null), [query, setQuery] = useState(''), [targets, setTargets] = useState<Target[]>([]), [targetId, setTargetId] = useState(''), [reason, setReason] = useState('');
    const [approveFullName,setApproveFullName]=useState(false);
    const [targetLoading,setTargetLoading]=useState(false);
    const owner = useRef<AbortController | null>(null), mounted = useRef(true);
    const editor=useRef<HTMLFormElement>(null),panel=useRef<HTMLElement>(null);
    useEffect(()=>{if(selected){editor.current?.scrollIntoView({block:'nearest'});editor.current?.querySelector<HTMLInputElement>('input[aria-label="Find canonical actor"]')?.focus({preventScroll:true});}},[selected]);
    const openWindow = useAppStore(state => state.openWindow);
    const load = async (signal: AbortSignal, next?: string) => {
        const result = await request<{
            records: Review[];
            nextCursor: string | null;
        }>('/api/news/canonical/actors/review?limit=8&includeResolved='+allMentions+'&query='+encodeURIComponent(recordQuery.trim()) + (next ? '&cursor=' + encodeURIComponent(next) : ''), signal);
        if (!signal.aborted) {
            setRecords(result.records);
            setCursor(result.nextCursor);
        }
    };
    useEffect(() => { mounted.current=true;return()=>{mounted.current=false;owner.current?.abort();};},[]);
    useEffect(() => {
        const controller = new AbortController();
        setSelected(null);setError('');setReading(true);setRecords([]);setCursor(null);
        const timer=setTimeout(()=>void load(controller.signal).catch(e => {
          if (!controller.signal.aborted) setError(e.message);
        }).finally(()=>{if(!controller.signal.aborted)setReading(false);}),recordQuery.trim()?180:0);
        return () => {clearTimeout(timer);controller.abort();};
    }, [allMentions,recordQuery,retry]);
    useEffect(() => {
        setTargets([]);
        setTargetId('');
        setTargetLoading(false);
        if (!selected || query.trim().length < 2)
            return;
        const controller = new AbortController();
        setTargetLoading(true);
        const timer = setTimeout(() => {
            void request<{
                targets: Target[];
            }>(`/api/news/canonical/actors/${encodeURIComponent(selected.record.projectionId)}/targets?query=${encodeURIComponent(query.trim())}`, controller.signal).then(result => { if (!controller.signal.aborted)
                setTargets(result.targets); }).catch(e => { if (!controller.signal.aborted)
                setError(e.message); }).finally(()=>{if(!controller.signal.aborted)setTargetLoading(false);});
        }, 250);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [query, selected]);
    const repair = async (dryRun: boolean) => {
        const controller = new AbortController();
        owner.current = controller;
        setBusy(dryRun ? 'preview' : 'repair');
        setError('');
        setNotice('');
        let processed = 0, resolved = 0, pending = 0, remaining = 0;
        try {
            // Eight independently committed pages cap each run at 200 publications.
            // Stop/reopen resumes from durable receipts, without revisiting completed pages.
            for (let page = 0; page < (dryRun ? 1 : 8); page++) {
                const result = await request<{
                    processed: number;
                    resolved: number;
                    pending: number;
                    remaining: number;
                }>('/api/news/canonical/actors/repair', controller.signal, { dryRun, limit: 25 });
                processed += result.processed;
                resolved += result.resolved;
                pending += result.pending;
                remaining = result.remaining;
                if (!controller.signal.aborted)
                    setNotice(`${dryRun ? 'Preview' : 'Repaired'}: ${processed} publications · ${resolved} actor links · ${pending} mentions need review. ${remaining} publications ${dryRun ? 'await repair' : 'remain'}.`);
                if (dryRun || !remaining || !result.processed)
                    break;
            }
            if (!controller.signal.aborted)
                await load(controller.signal);
        }
        catch (e) {
            if (!controller.signal.aborted && mounted.current)
                setError(e instanceof Error ? e.message : 'Repair failed.');
        }
        finally {
            if (mounted.current) {
                if (controller.signal.aborted)
                    setNotice('Stopped. Run repair again to resume from saved receipts.');
                setBusy('');
            }
            if (!dryRun && processed && mounted.current)
                try {
                    await onChanged();
                }
                catch (e) {
                    if (mounted.current)
                        setError(e instanceof Error ? e.message : 'Catalog refresh failed; the completed repair receipts are saved.');
                }
            if (owner.current === controller)
                owner.current = null;
        }
    };
    const review = async (decision: 'resolve' | 'reject' | 'create') => {
        if (!selected)
            return;
        if(!reason.trim() || decision==='resolve'&&!targetId){setError('Add a review reason and choose an existing entity when linking.');return;}
        const controller = new AbortController();
        owner.current = controller;
        setBusy('review');
        setError('');
        try {
            await request(`/api/news/canonical/actors/${encodeURIComponent(selected.record.projectionId)}/${decision==='create'?'person':'review'}`, controller.signal, { approveFullName:decision==='create'?approveFullName:undefined, mentionKey: selected.mention.key, decision, objectId: decision === 'resolve' ? targetId : undefined, reason });
            if (!controller.signal.aborted) {
                setSelected(null);
                setReason('');
                setQuery('');
                await load(controller.signal);
                await onChanged();
            }
        }
        catch (e) {
            if (!controller.signal.aborted)
                setError(e instanceof Error ? e.message : 'Review failed.');
        }
        finally {
            if (mounted.current)
                setBusy('');
            if (owner.current === controller)
                owner.current = null;
        }
    };
    return <section ref={panel} className="ge-card news-identity-review my-4 p-4" aria-label="News identity repair">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold text-(--ge-ink)">Names in the news</h3><p className="mt-1 max-w-2xl text-xs leading-5 text-(--ge-ink-3)">Say who a name in an article is. Names with more than one possible match appear here.</p></div><div className="flex flex-wrap gap-2"><button className="neural-command-button" disabled={reading||!!busy} onClick={() => void repair(true)}>Preview repair</button><button className="neural-command-button" disabled={reading||!!busy} onClick={() => void repair(false)}>Repair retained News</button>{busy && <button className="neural-command-button" onClick={() => owner.current?.abort()}>Stop</button>}</div></div>
  <p className="mt-2 text-xs text-(--ge-ink-3)">Up to 200 articles at a time. The articles do not change, and no AI runs.</p>
  <div className="mt-3 flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 text-xs text-(--ge-ink-3)"><input type="checkbox" checked={allMentions} disabled={!!busy} onChange={e=>setAllMentions(e.target.checked)}/>Include linked and excluded mentions</label><input aria-label="Search recorded News mentions" placeholder="Find an article or recorded name" maxLength={120} disabled={!!busy} value={recordQuery} onChange={e=>setRecordQuery(e.target.value)} className="min-w-0 flex-1 rounded-xl border border-(--ge-hair) bg-transparent px-3 py-2 text-xs outline-none"/></div>
  {notice && <p role="status" className="mt-3 text-xs text-(--ge-accent)">{notice}</p>}{error && <p role="alert" className="mt-3 text-xs text-rose-200">{error} {!selected&&<button type="button" className="neural-command-button" onClick={()=>setRetry(value=>value+1)}>Try again</button>}</p>}
  {reading && <p role="status" className="mt-3 text-xs text-(--ge-ink-3)">Reading recorded names…</p>}
  {!selected&&<div className="mt-4 space-y-2">{records.map(record => <div key={record.projectionId} className="rounded-xl border border-(--ge-hair) p-3"><div className="flex flex-wrap items-start justify-between gap-3"><strong className="min-w-0 flex-1 basis-52 text-sm leading-5 text-(--ge-ink-2)">{record.title}</strong><button className="neural-command-button shrink-0" onClick={() => openWindow('reader', 'Article Reader', { title: record.title, link: record.url || undefined, source: record.publisher, worldMemorySourceId: record.sourceId }, { width: 1000, height: 760 })}>Read source</button></div><div className="mt-2 flex flex-wrap gap-2">{record.mentions.map(mention => <button key={mention.key} disabled={!!busy} onClick={() => { setSelected({ record, mention }); setQuery(mention.rawText); setReason(''); setApproveFullName(false); }} className="neural-command-button">Review “{mention.rawText}”</button>)}</div></div>)}</div>}
  {!selected&&!records.length&&!reading&&!error && <p className="mt-3 text-xs text-(--ge-ink-3)">{allMentions?'No matching recorded mentions.':'No unresolved mentions in the repaired sources.'} Press Preview repair to check older articles too.</p>}
  {!selected&&cursor && <button disabled={!!busy} className="neural-command-button mt-3" onClick={() => { const controller = new AbortController(); owner.current = controller; setBusy('page');setError('');void load(controller.signal,cursor).then(()=>{if(!controller.signal.aborted)panel.current?.scrollIntoView({block:'start'});}).catch(e => { if (!controller.signal.aborted)
        setError(e.message); }).finally(() => { if (mounted.current)
        setBusy(''); }); }}>Next review page</button>}
  {selected && <form ref={editor} aria-label="Review selected source mention" className="mt-4 space-y-3 border-t border-(--ge-hair) pt-4" onSubmit={e => { e.preventDefault(); void review('resolve'); }}>
   <div className="flex flex-wrap justify-between gap-3"><strong className="text-sm">Review “{selected.mention.rawText}”</strong><button type="button" className="neural-command-button" disabled={!!busy} onClick={() => setSelected(null)} aria-label="Close mention review">Back to mentions</button></div>
   <p className="text-xs text-(--ge-ink-3)">Check the article before linking this name to a record or excluding it. Give a reason for your decision.</p>
   <p className="text-xs text-(--ge-ink-3)">{selected.record.title} · {selected.record.publisher}</p>
   <button type="button" className="neural-command-button" onClick={()=>openWindow('reader','Article Reader',{title:selected.record.title,link:selected.record.url||undefined,source:selected.record.publisher,worldMemorySourceId:selected.record.sourceId},{width:1000,height:760})}>Read selected source</button>
   <blockquote className="text-sm leading-6 text-(--ge-ink-2)">{selected.mention.context}</blockquote><p className="text-xs text-(--ge-ink-3)">{selected.mention.reason} · Retained {selected.mention.field}</p>
   <label className="block text-xs text-(--ge-ink-3)">Find an existing entity<input aria-label="Find canonical actor" className="mt-1 block w-full rounded-xl border border-(--ge-hair) bg-transparent px-3 py-2 text-sm text-(--ge-ink-2) outline-none" value={query} onChange={e => setQuery(e.target.value)} maxLength={120}/></label>
   <div className="space-y-1">{targets.map(target => <label key={target.id} className="flex items-start gap-3 rounded-lg px-2 py-2 text-sm hover:bg-white/[0.06]"><input type="radio" name="canonical-actor-target" checked={targetId === target.id} onChange={() => setTargetId(target.id)}/><span><strong>{target.label}</strong> <small className="text-(--ge-ink-3)">{target.subtype}{target.identifiers.wikidata ? ' · ' + target.identifiers.wikidata : ''}</small><small className="mt-1 block text-(--ge-ink-3)">{target.description}</small></span></label>)}{targetLoading&&<p className="text-xs text-(--ge-ink-3)" role="status">Searching retained people and organizations…</p>}{!targetLoading&&query.length >= 2 && !targets.length && <p className="text-xs text-(--ge-ink-3)">No existing entity found. You can create a person after checking this source mention below. Namesakes must stay separate.</p>}</div>
   {selected.mention.status==='review'&&selected.mention.subtype==='person'&&selected.mention.rawText.trim().split(/\s+/).length>=2&&<label className="flex items-center gap-2 text-xs text-(--ge-ink-3)"><input type="checkbox" checked={approveFullName} onChange={e=>setApproveFullName(e.target.checked)}/>Also approve this full name for future reporting. Leave off for ambiguous names.</label>}
   <label className="block text-xs text-(--ge-ink-3)">Review reason<textarea aria-label="Mention review reason" maxLength={500} rows={2} className="mt-1 block w-full rounded-xl border border-(--ge-hair) bg-transparent px-3 py-2 text-sm text-(--ge-ink-2) outline-none" value={reason} onChange={e => setReason(e.target.value)}/></label>
   {(!targetId||!reason.trim())&&<p className="text-xs text-(--ge-ink-3)">Choose an existing record to link this mention. Every decision needs a reason.</p>}
   <div className="mention-decision-actions flex flex-wrap gap-2"><button type="submit" className="neural-command-button" disabled={!!busy || !targetId || !reason.trim()}>Link this mention</button>{selected.mention.status==='review'&&selected.mention.subtype==='person'&&selected.mention.rawText.trim().split(/\s+/).length>=2&&<button type="button" className="neural-command-button" disabled={!!busy||!reason.trim()} onClick={()=>void review('create')}>Create person from this mention</button>}<button type="button" className="neural-command-button" disabled={!!busy || !reason.trim()} onClick={() => void review('reject')}>Exclude this mention</button></div>
  </form>}
 </section>;
}
