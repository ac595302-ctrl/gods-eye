import { isDeskTicket,dropDeskOffer } from '../../unified-memory/runtime/deskDocumentClient';
import { dismissDisplayGraph } from '../../unified-memory/runtime/graphArrival';
import GraphReportArrival from './GraphReportArrival';
import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import { FileText, PanelLeft, Maximize2, Minimize2, ChevronRight } from 'lucide-react';
import { bringsMaterial } from '../runtime/reportContext';
import { readRetainedStudioReport } from '../runtime/reportMemory';
import { useReportStudioStore } from '../runtime/reportStore';
import { useDossierStore } from '../../../store/useDossierStore';
import { useAppStore } from '../../../store/useAppStore';
import type { StudioReport } from '../contracts/report';
import ReportSession from './ReportSession';
import MemoryReportView from './MemoryReportView';
import MemoryReports from './MemoryReports';
import { importReportText, MAX_REPORT_IMPORT_BYTES } from '../runtime/importReport';
import { ReportStorageError } from '../runtime/reportStore';
import { readPlace, writePlace, type Accept } from '../../../platform/rememberedPlace';
import './reportStudio.css';
import { MemoryControl, RelatedMemoryDisclosure } from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import { lazy } from '../../../platform/lazyView';
import type { SheetOpen } from '../../../platform/sheets/ui/SheetWorkspace';
import type { DocumentOpen } from '../../../platform/documents/ui/DocumentWorkspace';
import type { DeckOpen } from '../../../platform/decks/ui/DeckWorkspace';
import type { SheetDatasetRequest } from '../../../platform/sheets/shared/sheetUseIn';
import { sheetReportHost } from '../runtime/sheetReportHost';
import { forgetReportSession } from '../runtime/heldReportSessions';
import { askFirst } from '../../../shared/ui/askFirst';
import ReportTabs, { type ReportTabView } from './ReportTabs';
import ReportNewMenu from './ReportNewMenu';
import { StudioWorkspace, StudioWorkspaceProvider } from '../../../platform/studio-ai/ui/studioWorkspace';
// The Sheet, Document and Deck editors load lazily when first opened, so reports stay as light as before.
const AccountFilesDialog = lazy(() => import('../../../platform/studio/originals/ui/AccountFilesDialog'));
const JoinTogetherDialog = lazy(() => import('../../../platform/studio/together/ui/TogetherDialogs').then(module => ({ default: module.JoinTogetherDialog })));
const SheetWorkspace = lazy(() => import('../../../platform/sheets/ui/SheetWorkspace'));
const DocumentWorkspace = lazy(() => import('../../../platform/documents/ui/DocumentWorkspace'));
const DeckWorkspace = lazy(() => import('../../../platform/decks/ui/DeckWorkspace'));
const ReportSheetLibrary = lazy(() => import('./ReportSheetLibrary'));

type TabStatus = { running: boolean; pending: boolean; dirty: boolean };
type ReportTab = { id: string; title: string; reportId?: string; legacyId?: string; restoreLast: boolean;
  /** The tab's name for its chat and unsent work. Unlike `id`, it stays the same when the tab is drawn again: after
   * another feature was open, or in Report Studio's own OS window and back (F-466). */
  chat?: string;
  /** Open before this visit. */
  returning?: boolean; context?: unknown; status: TabStatus; reveal?: number;
  /** A Sheet (F-407 C1c) in this tab instead of a report. */
  sheet?: SheetOpen;
  /** A Document (F-407 C2) in this tab instead of a report. */
  doc?: DocumentOpen;
  /** A Deck (F-407 C3) in this tab instead of a report. */
  deck?: DeckOpen; graphArrival?: {kind: 'report' | 'sheet';ticket:unknown} };
const MAX_OPEN_REPORTS = 8;
const chatOf = (tab: ReportTab) => tab.chat ?? (tab.restoreLast ? 'report-studio' : 'report-studio:tab:' + tab.id);
const CHAT_NAME = /^report-studio(?::tab:[a-f0-9-]{36})?$/;
/** Each tab's last chat is remembered under this name (ResearchPanel); a closed tab's name leaves with it. */
const CHAT_STORE = 'intel-research-last-chat:';
const idle = (): TabStatus => ({ running: false, pending: false, dirty: false });
/** A blank report is "New report"; a second blank one open beside it is "New report 2", and so on. The number counts
 * the open tabs, never the tabs closed before (owner, 11 Dec 2026: closing the last tab again and again reached "37"). */
const blankReportTitle = (open: ReportTab[]) => {
  const taken = new Set(open.map(tab => tab.title));
  if (!taken.has('New report')) return 'New report';
  for (let number = 2; ; number++) if (!taken.has('New report ' + number)) return 'New report ' + number;
};
/** A report tab that holds nothing yet: no saved report, no draft, nothing running. */
const isBlankReport = (tab: ReportTab) => !tab.graphArrival && !tab.reportId && !tab.legacyId && !tab.sheet && !tab.doc && !tab.deck && !tab.context && !tab.status.dirty && !tab.status.running && !tab.status.pending;
const FILE_KINDS = { sheet: /\.(xlsx|xlsm|xltx|xltm|ods|csv|tsv|txt)$/i, doc: /\.(docx|odt)$/i, deck: /\.(pptx|odp)$/i, report: /\.json$/i };
const documentTabTitle = (report?: StudioReport) => report ? report.title + (report.importedAt !== undefined ? ' · Imported' : '') : undefined;

/** The open tabs, for this window: they come back after another feature was open (owner, 6 Dec 2026: every feature keeps
 * its last view). A blank tab stays blank, so a closed report never comes back. */
type HeldTabs = { open: Array<{ chat?: string; reportId?: string; legacyId?: string; sheetId?: string; docId?: string; deckId?: string; title: string }>; active: number; activeChat?:string };
const TABS_PLACE = 'report-studio:tabs';
const isHeldTabs: Accept<HeldTabs> = (value): value is HeldTabs => {
  const held = value as Partial<HeldTabs> | null;
  return !!held && typeof held === 'object' && Array.isArray(held.open) && held.open.length > 0 && held.open.length <= MAX_OPEN_REPORTS && Number.isInteger(held.active)
    && held.open.every(tab => !!tab && typeof tab.title === 'string' && (tab.chat === undefined || (typeof tab.chat === 'string' && CHAT_NAME.test(tab.chat))) && (tab.reportId === undefined || typeof tab.reportId === 'string') && (tab.legacyId === undefined || typeof tab.legacyId === 'string') && (tab.sheetId === undefined || typeof tab.sheetId === 'string') && (tab.docId === undefined || typeof tab.docId === 'string') && (tab.deckId === undefined || typeof tab.deckId === 'string'));
};
// A floating host can be drawn again in the app or in its own OS
// window. Keep its chat keys separate from the route and other hosts.
const floatingPlaces=new Map<string,HeldTabs>();
const readers=new Map<string,Set<string>>();
function heldTabs(held?:HeldTabs): ReportTab[] {
  if (!held) return [];
  const reports = useReportStudioStore.getState().reports;
  // A missing local copy does not imply a deleted report.
  return held.open
    .map(tab => tab.sheetId
      // A sheet comes back from this device or from Memory.
      ? { id: crypto.randomUUID(), title: tab.title, sheet: { kind: 'stored' as const, id: tab.sheetId, title: tab.title }, restoreLast: false, status: idle() }
      : tab.docId
        ? { id: crypto.randomUUID(), title: tab.title, doc: { kind: 'stored' as const, id: tab.docId, title: tab.title }, restoreLast: false, status: idle() }
        : tab.deckId
          ? { id: crypto.randomUUID(), title: tab.title, deck: { kind: 'stored' as const, id: tab.deckId, title: tab.title }, restoreLast: false, status: idle() }
          : { id: crypto.randomUUID(), title: tab.reportId ? documentTabTitle(reports.find(report => report.id === tab.reportId)) || 'Saved report' : tab.title, reportId: tab.reportId, legacyId: tab.legacyId, chat: tab.chat, returning: true, restoreLast: false, status: idle() });
}

/** A sheet another feature asks to open, such as the sheet a live dataset follows (Analytics): `{ sheet: { id, title } }`. */
function graphRequest(launch:unknown):ReportTab['graphArrival'] {
  if(!launch||typeof launch!=='object'||!('graphConsumer' in launch || 'graphTicket' in launch))return undefined;
  const value=launch as Record<string,unknown>;
  return {kind:value.graphConsumer==='sheet'?'sheet':'report',ticket:value.graphConsumer==='report'||value.graphConsumer==='sheet'?value.graphTicket:undefined};
}
// On Accept or Cancel the owner removes only the ticket. The remaining
// consumer marker prevents legacy launch handling and is not another offer.
// An initially missing ticket still opens the unavailable state.
function graphDismissed(previous:unknown, current:object) {
  if ('graphTicket' in current || !('graphConsumer' in current)) return false;
  const prior=graphRequest(previous);
  return typeof prior?.ticket==='string' && prior.kind===current.graphConsumer;
}
function graphTab(arrival:NonNullable<ReportTab['graphArrival']>):ReportTab {
  const title=isDeskTicket(arrival.ticket)?'Desk evidence':'Graph evidence';
  return {id:crypto.randomUUID(),title,restoreLast:false,status:idle(),graphArrival:arrival,
    ...(arrival.kind==='sheet'?{sheet:{kind:'new' as const,id:crypto.randomUUID(),title}}:{})};
}
function sheetRequest(launch: unknown): { id: string; title: string } | undefined {
  const sheet = launch && typeof launch === 'object' && 'sheet' in launch ? (launch as { sheet?: unknown }).sheet : undefined;
  if (!sheet || typeof sheet !== 'object') return undefined;
  const { id, title } = sheet as { id?: unknown; title?: unknown };
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) return undefined;
  return { id, title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 200) : 'Sheet' };
}

/**
 * What a window was opened with is taken once. Report Studio is drawn again when it moves to its own OS window or back;
 * the material it was opened with then made one more "Unsent draft" tab in front of the report in view (F-466).
 */
const takenLaunches = new WeakSet<object>();
const alreadyTaken = (launch: unknown) => Boolean(launch && typeof launch === 'object' && takenLaunches.has(launch));
function releaseGraph(ticket:unknown) {
  if(isDeskTicket(ticket))dropDeskOffer(ticket);else dismissDisplayGraph(ticket);
}
function incomingTab(data:unknown):ReportTab|undefined {
  if(!data||typeof data!=='object')return;
  const arrival=graphRequest(data);
  if(arrival)return graphTab(arrival);
  const tab={id:crypto.randomUUID(),restoreLast:false,status:idle()};
  const sheet=sheetRequest(data);
  if(sheet)return {...tab,title:sheet.title,sheet:{kind:'stored',...sheet}};
  if('reportId' in data&&typeof data.reportId==='string'&&data.reportId){
    const reportId=data.reportId;
    const report=useReportStudioStore.getState().reports.find(item=>item.id===reportId);
    return {...tab,title:documentTabTitle(report)||'Saved report',reportId};
  }
  if('legacyReportId' in data&&typeof data.legacyReportId==='string'&&data.legacyReportId){
    const legacyId=data.legacyReportId;
    const legacy=useDossierStore.getState().sessions.find(item=>item.id===legacyId);
    return {...tab,title:legacy?.targetName||legacy?.title||'Legacy report',legacyId};
  }
  if(bringsMaterial(data))return {...tab,title:'New report',context:data};
}
function targetTab(tabs:ReportTab[],incoming:ReportTab) {
  if(incoming.graphArrival)return -1;
  return tabs.findIndex(tab=>!!(incoming.sheet&&incoming.sheet.id===tab.sheet?.id||
    incoming.reportId&&incoming.reportId===tab.reportId||incoming.legacyId&&incoming.legacyId===tab.legacyId));
}
function MissingReport({id,visible}:{id:string;visible:boolean}){
  const revoked=useReportStudioStore(state=>state.retiredIds.includes(id));
  const [tryAgain,retry]=useState(0),[failed,setFailed]=useState(false);
  useEffect(()=>{
    if(!visible)return;
    if(revoked&&!tryAgain){setFailed(true);return;}
    const abort=new AbortController();
    const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(20_000)]);
    setFailed(false);
    void (async()=>{
      try{
        const report=await readRetainedStudioReport(id,undefined,signal);
        if(!report||signal.aborted)throw Error('Unavailable');
        // Another tab may have saved while the catalog or the original was loading.
        const store=useReportStudioStore.getState();
        if(store.refresh().some(item=>item.id===id))return;
        store.mergeRetained([report]);
      }catch{if(!abort.signal.aborted)setFailed(true);}
    })();
    return ()=>abort.abort();
  },[id,visible,tryAgain,revoked]);
  return failed?<div className="studio-notice" role="alert">This saved report could not be opened. Review access for Report Studio and its sources in Unified Files. Your device drafts are unchanged.
    <button type="button" onClick={()=>retry(n=>n+1)}>Retry report</button></div>:
    <div className="studio-notice" role="status">Checking the saved report…</div>;
}
/** Each open document keeps its own mounted session. Closing a tab never deletes a saved report. */
export default function ReportStudio({ launchData,windowId }: { launchData?: unknown;windowId?:string }) {
  const incoming=useMemo(()=>incomingTab(launchData),[launchData]);
  const [opening] = useState<{tabs:ReportTab[];active:number;isolated?:boolean;blocked?:boolean}>(() => {
    const place=windowId?floatingPlaces.get(windowId):readPlace(TABS_PLACE,isHeldTabs),held=heldTabs(place);
    const index=place?.activeChat?held.findIndex(tab=>chatOf(tab)===place.activeChat):-1;
    const old=index>=0?index:Math.min(Math.max(0,place?.active??0),held.length-1);
    if(incoming&&!alreadyTaken(launchData)){
      // Keep a graph recipient isolated from any prior unsent work. A
      // disposable host also must not overwrite another host's saved place.
      if(incoming.graphArrival)return {tabs:[incoming],active:0,isolated:held.length>0};
      const at=targetTab(held,incoming);
      if(at>=0)return {tabs:held,active:at};
      if(held.length<MAX_OPEN_REPORTS)return {tabs:[...held,incoming],active:held.length};
      return {tabs:held,active:old,blocked:true};
    }
    if(held.length)return {tabs:held,active:old};
    // A display offer is never a reason to restore an unrelated report
    // when this host remounts. The checked consumer decides availability.
    if(incoming?.graphArrival)return {tabs:[incoming],active:0};
    const store=useReportStudioStore.getState(),report=store.reports.find(item=>item.id===store.selected);
    const tab:ReportTab={id:crypto.randomUUID(),title:documentTabTitle(report)||'New report',reportId:report?.id,restoreLast:true,...(windowId?{chat:'report-studio:tab:'+crypto.randomUUID()}:{}),status:idle()};
    return {tabs:[tab],active:0};
  });
  const [tabs, setTabs] = useState<ReportTab[]>(opening.tabs);
  // The open items, for AI Assist in any tab to offer the others to read (F-407 C4).
  const [readerId]=useState(()=>crypto.randomUUID());
  React.useLayoutEffect(()=>{
    const ids=new Set(tabs.flatMap(tab=>tab.reportId?[tab.reportId]:[]));
    for(const id of ids){
      const owners=readers.get(id)??new Set<string>();
      owners.add(readerId);readers.set(id,owners);
    }
    return ()=>{for(const id of ids){
      const owners=readers.get(id);owners?.delete(readerId);
      if(!owners?.size){
        readers.delete(id);
        // Let a synchronous remount or a second host claim the same edition.
        queueMicrotask(()=>{if(!readers.has(id))useReportStudioStore.getState().releaseRetained(id);});
      }
    }};
  },[readerId,tabs]);
  const [workspace] = useState(() => new StudioWorkspace());
  const [activeId, setActiveId] = useState(opening.tabs[opening.active].id), [libraryOpen, setLibraryOpen] = useState(false), [notice, setNotice] = useState('');
  const [focused,setFocused]=useState(false);
  const importInput = useRef<HTMLInputElement>(null), sheetInput = useRef<HTMLInputElement>(null), docInput = useRef<HTMLInputElement>(null), deckInput = useRef<HTMLInputElement>(null), anyInput = useRef<HTMLInputElement>(null), mounted = useRef(true), importOwner = useRef(0);
  const [importing, setImporting] = useState(false), [joining, setJoining] = useState(false), [choosing, setChoosing] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; importOwner.current++; }; }, []);
  const persistenceError = useReportStudioStore(state => state.persistenceError);
  // A floating Report Studio and the route may coexist. Refresh shared saved
  // work on entry/focus without replacing an active draft or running session.
  const readWarning=useReportStudioStore(state=>state.readWarning);
  useEffect(()=>{
    const owner=importInput.current?.ownerDocument.defaultView??window;
    const refresh=(event?:Event)=>{
      if(event?.type==='storage'&&(event as StorageEvent).key!=null&&(event as StorageEvent).key!=='gods-eye:report-studio:v1')return;
      try{useReportStudioStore.getState().refresh();}catch{/* owner displays the storage warning */}
    };
    refresh();owner.addEventListener('focus',refresh);owner.addEventListener('storage',refresh);
    return()=>{owner.removeEventListener('focus',refresh);owner.removeEventListener('storage',refresh);};
  },[]);
  useEffect(()=>{
    if(opening.isolated||tabs.some(tab=>tab.graphArrival))return;
    const active=Math.max(0,tabs.findIndex(tab=>tab.id===activeId));
    const place:HeldTabs={open:tabs.map(tab=>({chat:chatOf(tab),reportId:tab.reportId,legacyId:tab.legacyId,
      sheetId:tab.sheet?.id,docId:tab.doc?.id,deckId:tab.deck?.id,title:tab.reportId&&!useReportStudioStore.getState().reports.some(report=>report.id===tab.reportId)?'Saved report':tab.title})),active,activeChat:chatOf(tabs[active])};
    if(!windowId){writePlace(TABS_PLACE,place);return;}
    const windows=useAppStore.getState().windows;
    for(const id of floatingPlaces.keys())if(!windows.some(win=>win.id===id))floatingPlaces.delete(id);
    if(windows.some(win=>win.id===windowId))floatingPlaces.set(windowId,place);
  },[tabs,activeId,opening.isolated,windowId]);
  const active = tabs.find(tab => tab.id === activeId)!;
  const hostActive=useAppStore(state=>windowId?state.activeWindowId===windowId:!state.activeWindowId);
  const savedReports = useReportStudioStore(state => state.reports);
  const retainedReports=useReportStudioStore(state=>state.retainedReports);
  const activeRetained=retainedReports.find(item=>item.id===active.reportId);
  // Local reports are available synchronously. A change to another
  // window's selection must never populate a blank tab in this host.
  const locked = active.status.running || active.status.pending || importing;
  // Only accepted or explicitly dismissed launches are consumed. Keep the
  // blocked intent across a prop change, never the contents in sessionStorage.
  const first=useRef<unknown>(launchData);
  const [waiting,queue]=useState<Array<{key:object;tab:ReportTab}>>([]);
  useEffect(()=>{
    if(!opening.blocked&&first.current&&typeof first.current==='object')takenLaunches.add(first.current);
    first.current=undefined;
  },[opening]);
  const seen=useRef<unknown>(opening.blocked?undefined:launchData);
  useEffect(()=>{
    const previous=seen.current;
    if(previous===launchData)return;
    seen.current=launchData;
    if(!incoming||!launchData||typeof launchData!=='object'||alreadyTaken(launchData)||waiting.some(entry=>entry.key===launchData))return;
    if(graphDismissed(previous,launchData)){
      takenLaunches.add(launchData);
      return;
    }
    if(waiting.length>=2){
      if(incoming.graphArrival)releaseGraph(incoming.graphArrival.ticket);
      setNotice('Two requests are already waiting. Send the latest request again when a tab is available.');
      return;
    }
    queue(items=>[...items,{key:launchData,tab:incoming}]);
  },[launchData,incoming,waiting]);
  const next=waiting[0];
  const cancel=()=>{
    if(!next)return;
    takenLaunches.add(next.key);
    if(next.tab.graphArrival)releaseGraph(next.tab.graphArrival.ticket);
    queue(items=>items.filter(item=>item!==next));
  };
  useEffect(()=>{
    if(!next||!hostActive||locked||choosing||joining)return;
    if(alreadyTaken(next.key)){queue(items=>items.filter(item=>item!==next));return;}
    const at=targetTab(tabs,next.tab);
    if(at<0&&tabs.length>=MAX_OPEN_REPORTS)return;
    takenLaunches.add(next.key);
    if(at>=0){
      const existing=tabs[at];
      setActiveId(existing.id);
      if(!existing.status.dirty&&!existing.status.pending&&!existing.status.running)setTabs(current=>current.map(tab=>tab.id===existing.id?{...tab,reveal:(tab.reveal||0)+1}:tab));
    }else{
      setTabs(current=>[...current,next.tab]);
      setActiveId(next.tab.id);
    }
    setLibraryOpen(false);
    queue(items=>items.filter(item=>item!==next));
  },[next,hostActive,locked,tabs,choosing,joining]);
  useEffect(()=>{
    if(!active.reportId)return;
    const title=documentTabTitle(savedReports.find(item=>item.id===active.reportId)??retainedReports.find(item=>item.id===active.reportId));
    if((title||'Saved report')!==active.title)setTabs(current=>current.map(tab=>tab.id===active.id?{...tab,title:title||'Saved report'}:tab));
  },[savedReports,retainedReports,active.id,active.title,active.reportId]);
  const updateStatus = useCallback((id: string, status: TabStatus) => setTabs(current => current.map(tab => tab.id !== id || (tab.status.running === status.running && tab.status.pending === status.pending && tab.status.dirty === status.dirty) ? tab : { ...tab, status })), []);
  const finishSheetGraph=(tab:ReportTab,retained:boolean)=>{
    // An approved, saved sheet is a usable first visit to Studio, just like
    // the selected report. Never replace existing tabs with a floating host.
    if(retained&&windowId&&tab.sheet?.id&&!readPlace(TABS_PLACE,isHeldTabs)){
      writePlace(TABS_PLACE,{open:[{sheetId:tab.sheet.id,title:'Saved worksheet'}],active:0});
    }
    finishGraph(tab.id);
  };
  const finishGraph=(id:string,report?:StudioReport)=>setTabs(current=>current.map(tab=>tab.id===id?{
    ...tab,graphArrival:undefined,...(report?{reportId:report.id,title:documentTabTitle(report)!}:{}),
  }:tab));
  const saved = useCallback((id: string, report: StudioReport) => setTabs(current => current.map(tab => tab.id === id ? { ...tab, reportId: report.id, title: documentTabTitle(report)! } : tab)), []);
  const open = (reportId?: string, legacyId?: string) => {
    if (locked) return;
    setLibraryOpen(false);
    const existing = tabs.find(tab => reportId ? tab.reportId === reportId : legacyId ? tab.legacyId === legacyId : false);
    if (existing) { setActiveId(existing.id); setTabs(current => current.map(tab => tab.id === existing.id ? { ...tab, reveal: (tab.reveal || 0) + 1 } : tab)); return; }
    if (tabs.length >= MAX_OPEN_REPORTS) { setNotice('Eight reports are open. Close a tab to open another; saved reports stay in Reports.'); return; }
    const report = useReportStudioStore.getState().reports.find(item => item.id === reportId);
    const legacy = useDossierStore.getState().sessions.find(item => item.id === legacyId);
    const tab: ReportTab = { id: crypto.randomUUID(), title: documentTabTitle(report) || legacy?.targetName || legacy?.title || blankReportTitle(tabs), reportId, legacyId, restoreLast: false, status: idle() };
    setTabs(current => [...current, tab]); setActiveId(tab.id); setNotice('');
  };
  /** A Sheet in its own tab: blank, from the library (one tab each) or from a file. */
  const openSheet = (sheet: SheetOpen, title: string) => {
    if (locked) return;
    setLibraryOpen(false);
    const existing = sheet.kind === 'stored' ? tabs.find(tab => tab.sheet?.id === sheet.id) : undefined;
    if (existing) { setActiveId(existing.id); return; }
    if (tabs.length >= MAX_OPEN_REPORTS) { setNotice('Eight tabs are open. Close a tab to open another; saved reports and sheets stay in the library.'); return; }
    const tab: ReportTab = { id: crypto.randomUUID(), title, sheet, restoreLast: false, status: idle() };
    setTabs(current => [...current, tab]); setActiveId(tab.id); setNotice('');
  };
  const newSheet = () => openSheet({ kind: 'new', id: `sheet-${crypto.randomUUID()}`, title: 'Untitled sheet' }, 'Untitled sheet');
  const openSheetFile = () => { if (!locked) sheetInput.current?.click(); };
  /** A Document (F-407 C2) in its own tab: blank, restored or from a .docx / .odt file. */
  const openDoc = (doc: DocumentOpen, title: string) => {
    if (locked) return;
    setLibraryOpen(false);
    const existing = doc.kind === 'stored' ? tabs.find(tab => tab.doc?.id === doc.id) : undefined;
    if (existing) { setActiveId(existing.id); return; }
    if (tabs.length >= MAX_OPEN_REPORTS) { setNotice('Eight tabs are open. Close a tab to open another.'); return; }
    const tab: ReportTab = { id: crypto.randomUUID(), title, doc, restoreLast: false, status: idle() };
    setTabs(current => [...current, tab]); setActiveId(tab.id); setNotice('');
  };
  const newDoc = () => openDoc({ kind: 'new', id: `doc-${crypto.randomUUID()}`, title: 'Untitled document' }, 'Untitled document');
  const openDocFile = () => { if (!locked) docInput.current?.click(); };
  /** A Deck (F-407 C3) in its own tab: blank, restored or from a .pptx / .odp file. */
  const openDeck = (deck: DeckOpen, title: string) => {
    if (locked) return;
    setLibraryOpen(false);
    const existing = deck.kind === 'stored' ? tabs.find(tab => tab.deck?.id === deck.id) : undefined;
    if (existing) { setActiveId(existing.id); return; }
    if (tabs.length >= MAX_OPEN_REPORTS) { setNotice('Eight tabs are open. Close a tab to open another.'); return; }
    const tab: ReportTab = { id: crypto.randomUUID(), title, deck, restoreLast: false, status: idle() };
    setTabs(current => [...current, tab]); setActiveId(tab.id); setNotice('');
  };
  const newDeck = () => openDeck({ kind: 'new', id: `deck-${crypto.randomUUID()}`, title: 'Untitled deck' }, 'Untitled deck');
  const openDeckFile = () => { if (!locked) deckInput.current?.click(); };
  /** What the library's saved sheets, documents and decks open. */
  const library = {
    onOpen: (id: string, title: string) => openSheet({ kind: 'stored', id, title }, title),
    onOpenDocument: (id: string, title: string) => openDoc({ kind: 'stored', id, title }, title),
    onOpenDeck: (id: string, title: string) => openDeck({ kind: 'stored', id, title }, title),
  };
  // A sheet's table as a live dataset, in another feature (Use in): Analytics, World Map, Alerts, a report or Intel Search.
  const openReport = useRef(open);
  openReport.current = open;
  // Use in > Report: the saved reports, the block's preview and the add, which opens the report.
  const reportHost = useMemo(() => sheetReportHost(id => openReport.current(id)), []);
  const datasetUse = useCallback((request: SheetDatasetRequest) => {
    void import('../runtime/sheetDatasetUse').then(module => module.openSheetDatasetUse(request, { openReport: id => openReport.current(id) }))
      .catch(problem => { if (mounted.current) setNotice(problem instanceof Error ? problem.message : 'That could not be opened.'); });
  }, []);
  // Only a real change makes a new list: the same list keeps React (and the remembered tabs) from doing the work again.
  const sheetTitle = useCallback((id: string, title: string) => setTabs(current => current.some(tab => tab.id === id && tab.title !== title)
    ? current.map(tab => tab.id === id ? { ...tab, title } : tab) : current), []);
  const [optionsSlot, setOptionsSlot] = useState<HTMLDivElement | null>(null);
  const currentHost=useRef({tabs,activeId,locked});
  React.useLayoutEffect(()=>{currentHost.current={tabs,activeId,locked};},[tabs,activeId,locked]);
  const close = async (tab: ReportTab) => {
    if (locked || tab.status.running || tab.status.pending) return;
    const unresolved=tab.returning&&tab.reportId&&![...savedReports,...retainedReports].some(item=>item.id===tab.reportId);
    if ((tab.status.dirty||unresolved) && !await askFirst({ near: importInput.current, title: `Close “${tab.title}”?`, detail: 'Its unsent draft, attachments and unsaved reports are lost. Saved reports and chats stay.', yes: 'Close tab', no: 'Keep it open', danger: true })) return;
    const host=currentHost.current;
    if(!mounted.current||host.locked||host.activeId!==activeId||!host.tabs.includes(tab)){
      if(mounted.current)setNotice('The tabs changed. Check the open work before closing.');
      return;
    }
    if(tab.graphArrival)releaseGraph(tab.graphArrival.ticket);
    const remaining=host.tabs.filter(item=>item.id!==tab.id);
    if(tab.reportId&&!remaining.some(item=>item.reportId===tab.reportId)&&(readers.get(tab.reportId)?.size??0)<=1)
      useReportStudioStore.getState().releaseRetained(tab.reportId);
    const chat = chatOf(tab);
    if (!tab.sheet && !tab.doc && !tab.deck && (remaining.length || !isBlankReport(tab))) {
      forgetReportSession(chat);
      try { if (chat !== 'report-studio') localStorage.removeItem(CHAT_STORE + chat); } catch { /* storage unavailable */ }
    }
    if (!remaining.length) {
      // The last tab leaves one blank report, which has no close button: closing it would only open another.
      if (isBlankReport(tab)) return;
      const next: ReportTab = { id: crypto.randomUUID(), title: 'New report', restoreLast: false, status: idle() };
      setTabs([next]); setActiveId(next.id);
    } else { setTabs(current => current.filter(item => item.id !== tab.id)); if (activeId === tab.id) setActiveId(remaining[Math.max(0, host.tabs.indexOf(tab) - 1)].id); }
  };
  // The Tabs menu's view of the open items. The one blank report has no close button: closing it would only open another.
  const tabViews: ReportTabView[] = tabs.map(tab => ({
    id: tab.id, title: tab.title, busy: tab.status.running || tab.status.pending,
    kind: tab.sheet ? 'sheet' : tab.doc ? 'document' : tab.deck ? 'deck' : 'report',
    state: tab.status.running ? 'Building…' : tab.status.dirty ? 'Unsent draft' : undefined,
    closable: tabs.length > 1 || !isBlankReport(tab),
  }));
  // New › Open a file: one picker for every kind Report Studio opens, sent to the editor for its format.
  const openAnyFile = (file: File) => {
    const name = file.name.replace(/\.[^.]+$/, '');
    if (FILE_KINDS.sheet.test(file.name)) openSheet({ kind: 'file', id: `sheet-${crypto.randomUUID()}`, file }, name);
    else if (FILE_KINDS.doc.test(file.name)) openDoc({ kind: 'file', id: `doc-${crypto.randomUUID()}`, file }, name);
    else if (FILE_KINDS.deck.test(file.name)) openDeck({ kind: 'file', id: `deck-${crypto.randomUUID()}`, file }, name);
    else if (FILE_KINDS.report.test(file.name)) void importFile(file);
    else setNotice('Report Studio opens Word, PowerPoint, Excel, OpenDocument, CSV and saved report files. Choose one of those.');
  };
  const importFile = async (file: File) => {
    const owner = ++importOwner.current; setImporting(true); setNotice('');
    try {
      if (file.size > MAX_REPORT_IMPORT_BYTES) throw Error('This report file is too large. Choose a report JSON file smaller than 2 MB.');
      const text = await file.text();
      if (!mounted.current || importOwner.current !== owner) return;
      const report = importReportText(text); useReportStudioStore.getState().save(report);
      setLibraryOpen(false);
      if (tabs.length < MAX_OPEN_REPORTS) {
        const tab: ReportTab = { id: crypto.randomUUID(), title: documentTabTitle(report)!, reportId: report.id, restoreLast: false, status: idle() };
        setTabs(current => [...current, tab]); setActiveId(tab.id);
      }
      setNotice('Report imported and saved on this device. Its source receipts are historical; no research was run.');
    } catch (error) {
      if (mounted.current && importOwner.current === owner) setNotice(error instanceof ReportStorageError || error instanceof Error ? error.message : 'The report could not be imported. Existing reports are preserved.');
    } finally { if (mounted.current && importOwner.current === owner) setImporting(false); }
  };
  return <StudioWorkspaceProvider value={workspace}><div className="studio-root" data-focused={focused} onKeyDown={event=>{if(event.key==='Escape'&&focused&&!event.defaultPrevented){setFocused(false);event.stopPropagation();}}}>
    {/* One row (owner, 30 Nov 2026): the open reports, then the actions. Tabs narrow like a browser's before they scroll. */}
    <header className="studio-header">
      {/* Files at the left, the open report's own actions in the middle, tools of the window at the right (owner, 25 Dec 2026). */}
      <button type="button" className="studio-library-toggle" aria-label="Reports" title="Reports" aria-controls={'studio-report-library-' + activeId} aria-expanded={libraryOpen} onClick={() => setLibraryOpen(value => !value)}><PanelLeft size={16}/><span>Reports</span>{savedReports.length > 0 && <b>{savedReports.length}</b>}</button>
    <ReportTabs tabs={tabViews} activeId={activeId} locked={locked} onSelect={setActiveId} onClose={id => { const tab = tabs.find(item => item.id === id); if (tab) void close(tab); }}/>
      <ReportNewMenu disabled={locked} onReport={() => open()} onDocument={newDoc} onDeck={newDeck} onSheet={newSheet}
        onLiveData={() => useAppStore.getState().openWindow('analytics', 'Analytics', { datasetTemplate: 'gallery', datasetOpen: Date.now() }, { width: 1280, height: 820 })}
        onOpenFile={() => { if (!locked) anyInput.current?.click(); }} onOpenAccount={() => { if (tabs.length >= MAX_OPEN_REPORTS) setNotice('Eight tabs are open. Close a tab to open another file.'); else if (!locked) setChoosing(true); }}
        onJoin={() => { if (tabs.length >= MAX_OPEN_REPORTS) setNotice('Eight tabs are open. Close a tab to join a shared document.'); else setJoining(true); }}/>
      {/* The report in front puts its own controls here: the next report's choices, or the actions of the report being read. */}
      <div className="studio-header-options" ref={setOptionsSlot}/>
      <div className="studio-header-actions">
      {active?.title&&!activeRetained&&(!active.reportId||savedReports.some(report=>report.id===active.reportId))&&<RelatedMemoryDisclosure featureId="report-studio" query={active.title} />}
      <MemoryControl featureId="report-studio" />
      <input ref={importInput} type="file" accept=".json,application/json" aria-label="Import report JSON" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file && !locked) void importFile(file); }}/>
      <input ref={sheetInput} type="file" accept=".xlsx,.xlsm,.xltx,.xltm,.ods,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.oasis.opendocument.spreadsheet,text/csv" aria-label="Open a spreadsheet file" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file && !locked) openSheet({ kind: 'file', id: `sheet-${crypto.randomUUID()}`, file }, file.name.replace(/\.[^.]+$/, '') || 'Sheet'); }}/>
      <input ref={docInput} type="file" accept=".docx,.odt,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.oasis.opendocument.text" aria-label="Open a document file" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file && !locked) openDoc({ kind: 'file', id: `doc-${crypto.randomUUID()}`, file }, file.name.replace(/\.[^.]+$/, '') || 'Document'); }}/>
      <input ref={deckInput} type="file" accept=".pptx,.odp,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.oasis.opendocument.presentation" aria-label="Open a presentation file" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file && !locked) openDeck({ kind: 'file', id: `deck-${crypto.randomUUID()}`, file }, file.name.replace(/\.[^.]+$/, '') || 'Deck'); }}/>
      <input ref={anyInput} type="file" accept=".docx,.odt,.pptx,.odp,.xlsx,.xlsm,.xltx,.xltm,.ods,.csv,.tsv,.txt,.json" aria-label="Open a file in Report Studio" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file && !locked) openAnyFile(file); }}/>
      <button aria-label={focused?'Exit focus':'Focus'} title={focused?'Exit focus':'Focus'} aria-pressed={focused} onClick={()=>setFocused(value=>!value)}>{focused?<Minimize2 size={15}/>:<Maximize2 size={15}/>}<span className="studio-header-label">{focused?'Exit focus':'Focus'}</span></button>
      </div>
    </header>
    {choosing && <React.Suspense fallback={null}><AccountFilesDialog onClose={() => setChoosing(false)} onOpen={file => { setChoosing(false); openAnyFile(file); }} onKeys={() => { setChoosing(false); useAppStore.getState().openWindow('settings', 'CONNECTION KEYS', { initialTab: 'neural' }); }}/></React.Suspense>}
    {joining && <React.Suspense fallback={null}><JoinTogetherDialog onClose={() => setJoining(false)} onJoined={({ docId: id, kind, title }) => { setJoining(false); if (kind === 'sheet') openSheet({ kind: 'stored', id, title }, title); else if (kind === 'deck') openDeck({ kind: 'stored', id, title }, title); else openDoc({ kind: 'stored', id, title }, title); }} /></React.Suspense>}
    {next&&<div className="studio-notice" role="status">{locked||choosing||joining?'A request is waiting for the current task to finish.':'Close a tab to open the waiting request.'}
      <button type="button" onClick={cancel}>Cancel request</button></div>}
    {libraryOpen&&readWarning&&<div className="studio-notice" role="status">{readWarning}</div>}
    {notice && <div className="studio-notice" role="status">{notice}<button aria-label="Dismiss tab notice" onClick={() => setNotice('')}>×</button></div>}
    {persistenceError && !active.status.dirty && <div className="studio-notice" role="alert">{persistenceError}</div>}
    <div className="studio-tab-panels">{tabs.map(tab => <div key={tab.id} id={'report-document-' + tab.id} role="tabpanel" aria-labelledby={'report-tab-' + tab.id} className="studio-tab-panel" hidden={activeId !== tab.id}>
      {tab.sheet
        ? <div className="studio-sheet-layout" data-library={libraryOpen && activeId === tab.id}>
            {libraryOpen && activeId === tab.id && <aside id={'studio-report-library-' + tab.id} className="studio-library" aria-label="Report library">
              <header><h3>Reports</h3><button type="button" aria-label="Close report library" onClick={() => setLibraryOpen(false)}>×</button></header>
              {savedReports.map(item => <button key={item.id} onClick={() => open(item.id)}><FileText size={15}/><span><strong>{item.title}</strong><small>{new Date(item.updatedAt).toLocaleDateString()}{item.importedAt !== undefined ? ' · Imported copy' : ''}</small></span><ChevronRight size={13}/></button>)}
              {hostActive&&<MemoryReports open={id=>open(id)} disabled={locked}/>}
              <React.Suspense fallback={null}><ReportSheetLibrary open {...library}/></React.Suspense>
            </aside>}
            <SheetWorkspace graphArrival={tab.graphArrival} onGraphArrivalDone={retained=>finishSheetGraph(tab,retained)} open={tab.sheet} active={activeId === tab.id} onTitle={title => sheetTitle(tab.id, title)} onNewSheet={newSheet} onOpenFile={openSheetFile} onOpenStored={(id, title) => openSheet({ kind: 'stored', id, title }, title)} onUseDataset={datasetUse} reports={reportHost}/>
          </div>
        : tab.doc
          ? <div className="studio-sheet-layout" data-library={libraryOpen && activeId === tab.id}>
              {libraryOpen && activeId === tab.id && <aside id={'studio-report-library-' + tab.id} className="studio-library" aria-label="Report library">
                <header><h3>Reports</h3><button type="button" aria-label="Close report library" onClick={() => setLibraryOpen(false)}>×</button></header>
                {savedReports.map(item => <button key={item.id} onClick={() => open(item.id)}><FileText size={15}/><span><strong>{item.title}</strong><small>{new Date(item.updatedAt).toLocaleDateString()}{item.importedAt !== undefined ? ' · Imported copy' : ''}</small></span><ChevronRight size={13}/></button>)}
                {hostActive&&<MemoryReports open={id=>open(id)} disabled={locked}/>}
                <React.Suspense fallback={null}><ReportSheetLibrary open {...library}/></React.Suspense>
              </aside>}
              <DocumentWorkspace open={tab.doc} active={activeId === tab.id} onTitle={title => sheetTitle(tab.id, title)} onNewDocument={newDoc} onOpenFile={openDocFile}/>
            </div>
        : tab.deck
          ? <div className="studio-sheet-layout" data-library={libraryOpen && activeId === tab.id}>
              {libraryOpen && activeId === tab.id && <aside id={'studio-report-library-' + tab.id} className="studio-library" aria-label="Report library">
                <header><h3>Reports</h3><button type="button" aria-label="Close report library" onClick={() => setLibraryOpen(false)}>×</button></header>
                {savedReports.map(item => <button key={item.id} onClick={() => open(item.id)}><FileText size={15}/><span><strong>{item.title}</strong><small>{new Date(item.updatedAt).toLocaleDateString()}{item.importedAt !== undefined ? ' · Imported copy' : ''}</small></span><ChevronRight size={13}/></button>)}
                {hostActive&&<MemoryReports open={id=>open(id)} disabled={locked}/>}
                <React.Suspense fallback={null}><ReportSheetLibrary open {...library}/></React.Suspense>
              </aside>}
              <DeckWorkspace open={tab.deck} active={activeId === tab.id} onTitle={title => sheetTitle(tab.id, title)} onNewDeck={newDeck} onOpenFile={openDeckFile}/>
            </div>
        : tab.graphArrival
          ? activeId===tab.id && <GraphReportArrival ticket={tab.graphArrival.ticket} protectedIds={tabs.flatMap(other=>other.reportId?[other.reportId]:[])}
              onAccepted={report=>finishGraph(tab.id,report)} onCancel={()=>finishGraph(tab.id)}/>
          : tab.reportId&&retainedReports.some(item=>item.id===tab.reportId)&&!savedReports.some(item=>item.id===tab.reportId)
            ? <>{libraryOpen&&hostActive&&activeId===tab.id&&<aside className="studio-library" aria-label="Report library">
                <header><h3>Reports</h3><button type="button" onClick={()=>setLibraryOpen(false)}>Close</button></header>
                {savedReports.map(item=><button key={item.id} type="button" onClick={()=>open(item.id)}>{item.title}</button>)}
                <MemoryReports open={id=>open(id)} disabled={locked}/></aside>}
               <MemoryReportView key={tab.reportId} report={retainedReports.find(item=>item.id===tab.reportId)!} active={activeId===tab.id}/></>
          : tab.reportId&&!tab.status.running&&!tab.status.pending&&!tab.status.dirty&&!savedReports.some(item=>item.id===tab.reportId)
            ? <>{libraryOpen&&hostActive&&activeId===tab.id?<aside className="studio-library" aria-label="Report library">
                <header><h3>Reports</h3><button type="button" onClick={()=>setLibraryOpen(false)}>Close</button></header>
                {savedReports.map(item=><button key={item.id} type="button" onClick={()=>open(item.id)}>{item.title}</button>)}
                <MemoryReports open={id=>open(id)} disabled={locked}/></aside>:
               <MissingReport key={tab.reportId} id={tab.reportId} visible={hostActive&&activeId===tab.id}/>}</>
          : <ReportSession optionsSlot={optionsSlot} tabId={tab.id} chatKey={chatOf(tab)} returning={tab.returning} initialReportId={tab.reportId} initialLegacyId={tab.legacyId} active={activeId === tab.id} libraryOpen={libraryOpen} restoreLast={tab.restoreLast} launchData={tab.context} revealToken={tab.reveal || 0} onOpenReport={id => open(id)} onOpenLegacy={id => open(undefined,id)} onOpenSheet={library.onOpen} onOpenDocument={library.onOpenDocument} onOpenDeck={library.onOpenDeck} onSaved={saved} onStatus={updateStatus} onCloseLibrary={()=>setLibraryOpen(false)}/>}
    </div>)}</div>
  </div></StudioWorkspaceProvider>;
}
