import MemoryReports from './MemoryReports';
import {readerCitationLaunch} from '../../article-reader/runtime/readerLaunchIdentity';
import { hasGraphReport, GRAPH_DISPLAY_LIMIT } from '../contracts/reportScope';
import { removeGraphReference } from '../runtime/reportGraphBlock';
import {researchHandoffSelection} from '../../../shared/universalHandoff';
import {evidenceDestination,evidenceNavigation} from '../../../shared/evidenceNavigation';
import {investigationReportSchema,type InvestigationReport} from '../../../shared/investigationReport';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { lazy } from '../../../platform/lazyView';
import { FileText, ArrowLeft, ArrowUp, ChevronRight, FolderOpen, ListChecks, MessageCircle, Paperclip, Search, Plus, Share, Sparkles, Globe, Database, Newspaper } from 'lucide-react';
import ResearchPanel, { type ResearchWorkspaceCommand, type ResearchWorkspaceSnapshot } from '../../ask-ai/ui/research/ResearchPanel';
import '../../ask-ai/ui/research/research.css';
import type { ResearchCitation } from '../../../shared/externalResearch';
import { useAppStore } from '../../../store/useAppStore';
import { useDossierStore } from '../../../store/useDossierStore';
import { sameStudioReport } from '../runtime/reportMemory';
import { ReportStorageError, useReportStudioStore } from '../runtime/reportStore';
import { reportWorkflow, type ReportResearchMode } from '../runtime/reportWorkflow';
import { reportResearchFailure } from '../runtime/reportResearchFailure';
import { completeReportAnswer, prepareReportContext, reportEvidenceRecordIds, reportHandoffRecords } from '../runtime/reportContext';
import { joinFollowUp } from '../runtime/reportFollowUp';
import { heldReportSession } from '../runtime/heldReportSessions';
import { publicationReportTitle, type StudioReport } from '../contracts/report';
import { exportReportPdf, exportReportJson } from '../runtime/exportReport';
import { DOSSIER_PENDING_CONTEXT_EVENT, peekLegacyReportContexts, type DossierPendingContext } from '../compat/runtime/dossierSessionBridge';
import './reportStudio.css';
import ReportDocument from './ReportDocument';
import ReportEvidenceReview from './ReportEvidenceReview';
import ReportBasisCheck from './ReportBasisCheck';
import ReportStyleBar from './ReportStyleBar';
import ReportStart from './ReportStart';
import LightArt from '../../../shared/ui/LightArt';
import ReportSteer from './ReportSteer';
import { DEFAULT_REPORT_STYLE, REPORT_FORMATS, reportFormat, type ReportStyle } from '../runtime/reportFormats';
import { validAsOf } from '../runtime/reportAsOf';
import { reportGrokBotText, reportMessageMarkdown, reportPublicSources } from '../runtime/reportPublish';
import { zoneDay } from '../../../shared/researchAsOf';
import { useReportVoicePrompts } from '../runtime/reportVoices';
import UniversalHandoffMenu from '../../unified-memory/ui/UniversalHandoffMenuLazy';
import {reportBasisSchema} from '../runtime/reportBasis';

import { useRunningWork } from '../../../platform/sessions/runningWork';
import { useStudioWorkspaceItem } from '../../../platform/studio-ai/ui/studioWorkspace';
import { reportOutline } from '../../../platform/studio-ai/shared/reportText';
import { reportForModel } from '../runtime/reportAssist';
import { requireReportAction } from '../runtime/reportActions';
import { isMapReport, MAP_CONTEXT_LIMIT, requireIndependentChat, requireIndependentContext } from '../contracts/reportScope';
import { researchClient, type ResearchClient } from '../../ask-ai/ui/research/researchClient';
// Its own boundary where it is used: without one, the first opening of Reports hid the open report for a moment.
const ReportSheetLibrary = lazy(() => import('./ReportSheetLibrary'));
const ReportAiAssist = lazy(() => import('./ReportAiAssist'));

const LegacyReport = lazy(() => import('../../../components/intel/DossierView').then(module => ({ default: module.DossierView })));
const ReportPublish = lazy(() => import('./ReportPublish'));

/** What a report searches, as rows like the other source lists (owner, 16 Dec 2026: the paragraph read as "ugly text"). */
const REPORT_SOURCES = <div className="research-quick-sources studio-report-sources">
  {[[Globe, 'Public web', 'Searched while the report is written'], [Database, 'Unified Memory', 'Records this report may use'], [Newspaper, 'News index', 'Every story the feed has read']].map(([Icon, name, note]) => {
    const Mark = Icon as typeof Globe;
    return <div className="research-quick-source" key={name as string}><span className="research-source-icon"><Mark size={14} aria-hidden="true"/></span><span><strong>{name as string}</strong><small>{note as string}</small></span></div>;
  })}
  <p className="studio-report-sources-note">Attach files with the + button. Private accounts are used only where you approved them.</p>
</div>;

export default function ReportSession({ optionsSlot, tabId, chatKey = 'report-studio:tab:' + tabId, returning = false, initialReportId, initialLegacyId, active, libraryOpen, restoreLast, launchData, revealToken, onOpenReport, onOpenLegacy, onOpenSheet, onOpenDocument, onOpenDeck, onSaved, onStatus, onCloseLibrary }: {
  optionsSlot: HTMLElement | null; tabId: string; initialReportId?: string;
  /** The tab's own name for its chat and its unsent work; it stays the same when the tab is drawn again elsewhere. */
  chatKey?: string;
  /** The tab was open before: its chat comes back, also when no report was saved from it. */
  returning?: boolean; initialLegacyId?: string; active: boolean; libraryOpen: boolean; restoreLast: boolean; launchData?: unknown;
  revealToken: number;
  onCloseLibrary(): void;
  onOpenReport(id: string): void; onOpenLegacy(id: string): void;
  /** A sheet chosen in the library opens in its own tab. */
  onOpenSheet?(id: string, title: string): void;
  onOpenDocument?(id: string, title: string): void;
  onOpenDeck?(id: string, title: string): void;
  onSaved(tabId: string, report: StudioReport): void;
  onStatus(tabId: string, status: { running: boolean; pending: boolean; dirty: boolean }): void;
}) {
  const reports = useReportStudioStore(state => state.reports);
  const [kept] = useState(() => heldReportSession(chatKey));
  const [selected, select] = useState<string | null>(initialReportId || null);
  const [reading, setReading] = useState(() => kept.reading ?? (!!selected || !!initialLegacyId));
  const [previewing,setPreviewing]=useState(false);
  const save = useReportStudioStore(state => state.save);
  const memoryErrors = useReportStudioStore(state => state.memoryErrors);
  const retryMemory = useReportStudioStore(state => state.retryMemory);
  const oldReports = useDossierStore(state => state.sessions);
  const openWindow = useAppStore(state => state.openWindow);
  const [legacyId, setLegacyId] = useState<string | null>(initialLegacyId || null);
  const [snapshot, setSnapshot] = useState<ResearchWorkspaceSnapshot | null>(null);
  const [compose, setCompose] = useState(() => kept.compose ?? (!selected && !initialLegacyId));
  const [notice, setNotice] = useState('');
  // A confirmation (saved, exported) clears itself after 8 s; instructions and errors stay until dismissed.
  const flashTimer = useRef(0);
  const flash = (text: string) => { setNotice(text); window.clearTimeout(flashTimer.current); flashTimer.current = window.setTimeout(() => setNotice(current => current === text ? '' : current), 8000); };
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);
  const [pendingReports, setPendingReports] = useState<Array<{ turnId: string; value: StudioReport; error: string; expected: number|null }>>([]);
  const [exporting, setExporting] = useState(false);
  const [evidenceOpen,setEvidenceOpen]=useState(false);
  const evidenceButton=useRef<HTMLButtonElement>(null);
  // In a narrow window the report, and its Evidence button, are hidden while the panel is open: focus returns once they are drawn.
  const closeEvidence=()=>{setEvidenceOpen(false);requestAnimationFrame(()=>evidenceButton.current?.focus({preventScroll:true}));};
  const [reveal, setReveal] = useState(0);
  const [command, setCommand] = useState<ResearchWorkspaceCommand | null>(null);
  const [routed, setRouted] = useState<DossierPendingContext[]>(peekLegacyReportContexts);
  const [importedContext, setImportedContext] = useState<unknown>(() => kept.imported ?? null);
  // Material that is already in the held draft is not put into the composer a second time.
  const alreadyImported = useRef(kept.imported);
  // A thesis view's date (gap 9): the report names any source dated after it. Cleared with a new chat.
  const [asOf, setAsOf] = useState<string | undefined>(() => kept.asOf);
  /** The research tools take a calendar day: a view dated with a time stops at the end of that day in the operator's zone. */
  const researchAsOf = useMemo(() => !asOf ? undefined : /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : zoneDay(Date.parse(asOf), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'), [asOf]);
  const [historicalEvidence,setHistoricalEvidence]=useState<InvestigationReport|null>(()=>kept.evidence??null);
  const [researchMode,setResearchMode]=useState<ReportResearchMode>(()=>kept.mode??'standard');
  const [style,setStyle]=useState<ReportStyle>(()=>kept.style??DEFAULT_REPORT_STYLE);
  useEffect(()=>{Object.assign(kept,{imported:importedContext??undefined,evidence:historicalEvidence,asOf,mode:researchMode,style,reading,compose});},[kept,importedContext,historicalEvidence,asOf,researchMode,style,reading,compose]);
  const voicePrompts=useReportVoicePrompts();
  const [publishOpen,setPublishOpen]=useState(false);
  // AI Assist beside the report (F-407 C4), and the last change it applied, for Undo.
  const [assistOpen,setAssistOpen]=useState(false);
  const [assistUndo,setAssistUndo]=useState<{ id: string; before: string; after: string; count: number } | null>(null);
  const graph = useMemo(()=>reportWorkflow(researchMode, style, voicePrompts), [researchMode, style, voicePrompts]);
  const consumed = useRef(''), sequence = useRef(0);
  const exporter = useRef<AbortController | null>(null);
  const exported = useRef<{ title: string; failed?: boolean } | null>(null);
  useRunningWork(exporting, { label: 'Export', feature: 'report-studio', stop: () => exporter.current?.abort(),
    ended: () => exported.current && { ...exported.current, message: report?.title, ...(report ? { data: { reportId: report.id } } : {}) } });
  const report = reports.find(item => item.id === selected);
  const graphReport = hasGraphReport(report);
  const mapReport = useMemo(() => isMapReport(report), [report]);
  useEffect(()=>{setEvidenceOpen(false);setPublishOpen(false);setAssistOpen(false);setAssistUndo(null);},[report?.id]);
  const reportRef = useRef(report);
  reportRef.current = report;
  const [graphUndo,setGraphUndo]=useState<{before:StudioReport;after:number}|null>(null);
  const removeGraph=(id:string)=>{
    const current=reportRef.current;
    if(!current)return;
    try { const next=removeGraphReference(current,id); save(next,current.updatedAt); setGraphUndo({before:current,after:next.updatedAt}); }
    catch(error){setNotice(error instanceof Error?error.message:'Could not remove graph.');}
  };
  const undoGraph=()=>{
    const current=reportRef.current;
    if(!graphUndo||!current||current.id!==graphUndo.before.id||current.updatedAt!==graphUndo.after){setGraphUndo(null);return;}
    try {save({...graphUndo.before,updatedAt:Math.max(Date.now(),current.updatedAt+1)},current.updatedAt);setGraphUndo(null);}
    catch(error){setNotice(error instanceof Error?error.message:'Could not undo graph removal.');}
  };
  // An edit to this report keeps its source pins. Another item cannot inherit
  // them, so omit the entire map report (even its title) from the other tabs.
  const workspaceKey = useStudioWorkspaceItem(report && !legacyId && !mapReport && !graphReport ? {
    kind: 'report',
    title: () => report.title,
    read: () => reportForModel(report, 'other'),
    outline: () => reportOutline(report.answer),
  } : null);
  const guardedResearch = useMemo<ResearchClient>(() => {
    const check = async (id:string|undefined,signal:AbortSignal) => {
      const store=useReportStudioStore.getState(), all=store.reports;
      requireIndependentChat([...all,...store.retainedReports],id);
      const linked=id?all.find(item=>item.conversationId===id):undefined;
      const context=kept.reportContext;
      for(const item of new Set([linked,context].filter((value):value is StudioReport=>!!value))){
        if(!all.some(current=>current.id===item.id&&current.updatedAt===item.updatedAt&&JSON.stringify(current)===JSON.stringify(item)))
          throw Error('The attached report changed. Start a new chat with its current edition.');
        await requireReportAction(item,'model',signal);
      }
      signal.throwIfAborted();
    };
    return {
      ...researchClient,
      async run(input, signal, event) { await check(input.conversationId,signal); return researchClient.run(input, signal, event); },
      async runFeed(input, signal, event) { await check(input.conversationId,signal); return researchClient.runFeed!(input, signal, event); },
    };
  }, []);
  // AI Assist made the new text from the report it read; a report changed since then was refused there.
  const applyAssist = (current: StudioReport, next: string, count: number) => {
    save({ ...current, answer: next, updatedAt: Math.max(Date.now(),current.updatedAt+1) },current.updatedAt);
    setAssistUndo({ id: current.id, before: current.answer, after: next, count });
    setAssistOpen(false);
  };
  const undoAssist = () => {
    const current = reportRef.current;
    if (!assistUndo || !current || current.id !== assistUndo.id) return;
    if (current.answer !== assistUndo.after) { setAssistUndo(null); setNotice('The report changed after AI Assist applied its changes, so Undo is no longer available.'); return; }
    try { save({ ...current, answer: assistUndo.before, updatedAt: Math.max(Date.now(),current.updatedAt+1) },current.updatedAt); setAssistUndo(null); }
    catch (error) { setNotice(error instanceof ReportStorageError ? error.message : 'The report could not be saved.'); }
  };
  /** The last follow-up that changed this report, until the report changes again. */
  const [followUp,setFollowUp]=useState<{ before: StudioReport; savedAt: number; kind: 'added' | 'changed' } | null>(null);
  const undoFollowUp = () => {
    const current = reportRef.current;
    if (!followUp || current?.id !== followUp.before.id || current.updatedAt !== followUp.savedAt) { setFollowUp(null); setNotice('The report changed after that answer, so Undo is no longer available.'); return; }
    try { save({ ...followUp.before, updatedAt: Math.max(Date.now(),current.updatedAt+1) },current.updatedAt); setFollowUp(null); flash('The report is as it was before the last answer. The answer is still in the chat.'); }
    catch (error) { setNotice(error instanceof ReportStorageError ? error.message : 'The report could not be saved.'); }
  };
  const latest=snapshot?.turns.at(-1);
  const reportOwnsChat = !!report && !mapReport && !graphReport && !!snapshot?.conversation?.id && report.conversationId === snapshot.conversation.id;
  const draftAnswer=latest?completeReportAnswer(latest)||latest.streamedText:'';
  const initialConversation = useRef(mapReport || graphReport ? undefined : report?.conversationId);
  const updateSnapshot = useCallback((value: ResearchWorkspaceSnapshot) => { setSnapshot(value); onStatus(tabId, { running: value.running, pending: !!value.pendingRequests, dirty: !!value.hasDraft || !!value.attachments || !!pendingReports.length }); }, [tabId, onStatus, pendingReports.length]);
  const legacy = oldReports.find(item => item.id === legacyId);

  useEffect(() => {
    const refresh = () => setRouted(peekLegacyReportContexts());
    window.addEventListener(DOSSIER_PENDING_CONTEXT_EVENT, refresh);
    return () => window.removeEventListener(DOSSIER_PENDING_CONTEXT_EVENT, refresh);
  }, []);
  useEffect(() => () => exporter.current?.abort(), []);
  useEffect(() => { if (revealToken) { select(initialReportId||null); setReading(true); } }, [revealToken,initialReportId]);
  useEffect(() => {
    if (!launchData || typeof launchData !== 'object') return;
    setHistoricalEvidence(null);
    if ('legacyReportId' in launchData && typeof launchData.legacyReportId === 'string') {
      setLegacyId(launchData.legacyReportId); setCompose(false); setReading(true);
    } else {
      setImportedContext(launchData); setCompose(true); setReading(false); setAsOf(validAsOf((launchData as { asOf?: unknown }).asOf));
      // A sender may ask for a format (a thesis opens as a Decision memo); only a known format is taken.
      const format = (launchData as { reportFormat?: unknown }).reportFormat;
      if (typeof format === 'string' && REPORT_FORMATS.some(item => item.id === format)) setStyle(current => ({ ...current, format: format as ReportStyle['format'] }));
    }
  }, [launchData]);
  const openCitation = useCallback(async (citation: ResearchCitation) => {
    const exact = citation.provider === 'news' && report?.mapEvidence?.articles.find(
      item => item.citationId === citation.id && item.remoteId === citation.remoteId && item.canonicalArticleId === citation.remoteId);
    if (citation.provider === 'news' && report?.mapEvidence) {
      try {
        await requireReportAction(report, 'local');
        if (reportRef.current !== report) return;
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'This article is unavailable.');
        return;
      }
    }
    if (exact) openWindow('reader', 'Article Reader', { title: citation.title,
      newsReference: { articleId: exact.canonicalArticleId, revisionId: exact.canonicalRevisionId }, link:citation.url, returnTo: { title: 'Report Studio' } });
    else if(citation.provider==='news'){const launch=readerCitationLaunch(citation,{returnTo:{title:'Report Studio'}});if(launch)openWindow('reader','Article Reader',launch);else setNotice('This source has no checked article identity.');}
    else if (citation.provider === 'memory') openWindow('database', 'Unified Memory', { objectId: citation.remoteId });
    else setNotice('Open this source from its owning app. No private connector read was started.');
  }, [openWindow, report]);
  const prepared = useMemo(() => {
    try { return { value: prepareReportContext(importedContext) }; }
    catch (error) { return { error: error instanceof Error ? error.message : 'Report context could not be prepared.' }; }
  }, [importedContext]);
  const incomingSnapshot=useMemo(()=>{if(!importedContext||typeof importedContext!=='object'||!('investigationSnapshot'in importedContext))return null;const parsed=investigationReportSchema.safeParse(importedContext.investigationSnapshot);return parsed.success?parsed.data:null;},[importedContext]);
  const researchEvidence=historicalEvidence||(prepared.value?incomingSnapshot:null);
  const selectedRecordIds=useMemo(()=>prepared.error?[]:reportEvidenceRecordIds({investigationSnapshot:researchEvidence||(mapReport?undefined:report?.investigationSnapshot),...(importedContext&&typeof importedContext==='object'?{universalHandoff:(importedContext as any).universalHandoff,memoryRecordIds:(importedContext as any).memoryRecordIds}:{})}),[prepared.error,researchEvidence,mapReport,report?.investigationSnapshot,importedContext]);
  const memorySelection=useMemo(()=>{
    const handoff=importedContext&&typeof importedContext==='object'&&'universalHandoff'in importedContext
      ?researchHandoffSelection(importedContext.universalHandoff):undefined;
    return selectedRecordIds.length?(handoff||selectedRecordIds.map(objectId=>({objectId}))):undefined;
  },[importedContext,selectedRecordIds]);
  // What the incoming context was based on (for example a prediction's state at To report); kept on the saved report.
  const incomingBasis=useMemo(()=>{if(!importedContext||typeof importedContext!=='object'||!('basedOn'in importedContext))return null;const parsed=reportBasisSchema.safeParse((importedContext as {basedOn:unknown}).basedOn);return parsed.success&&parsed.data.length?parsed.data:null;},[importedContext]);
  const prefill = useMemo(() => prepared.value && !(importedContext && importedContext === alreadyImported.current) ? {
    sequence: Date.now(), label: prepared.value.text ? 'From Unified Memory' : 'Explicit report context', question: prepared.value.question, text: prepared.value.text || '',
    files: prepared.value.chunks.map((text, index) => new File([text], 'report-context-' + (index + 1) + '-of-' + prepared.value!.chunks.length + '.txt', { type: 'text/plain' })),
  } : null, [prepared]);
  const commitReport = (value: StudioReport, turnId: string, expected: number|null) => {
    try {
      save(value,expected); consumed.current = turnId; select(value.id); onSaved(tabId, value);
      if(kept.reportContext?.id===value.id)kept.reportContext=value;
      setPendingReports(current => current.filter(item => item.turnId !== turnId)); setLegacyId(null); if (expected===null) flash('Report saved on this device.');
      return true;
    } catch (error) {
      const errorMessage = error instanceof ReportStorageError ? error.message : 'This answer could not be saved as a report. Its original chat is unchanged.';
      setPendingReports(current => [...current.filter(item => item.turnId !== turnId), { turnId, value, error: errorMessage, expected }]);
      setNotice('');
      return false;
    }
  };
  useEffect(() => {
    const turn = snapshot?.turns.at(-1);
    if (!turn || turn.state !== 'completed' || !turn.answer || consumed.current === turn.id) return;
    if (pendingReports.some(item => item.turnId === turn.id)) return;
    const prior = snapshot?.conversation?.id ? reports.find(item => item.conversationId === snapshot.conversation!.id) : undefined;
    // Restoring history is a read, not permission to replace a saved brief or
    // associate an earlier answer with newly attached investigation evidence.
    if (turn.restored && (prior || selected || prepared.value || historicalEvidence)) return;
    try {
      requireIndependentChat(reports, snapshot?.conversation?.id);
      const answer = completeReportAnswer(turn);
      const joined = prior ? joinFollowUp(prior, { answer, citations: turn.citations }, turn.question, (snapshot?.turns ?? []).filter(item => item.id !== turn.id).map(completeReportAnswer)) : null;
      const value: StudioReport = { version: 1, id: prior?.id || crypto.randomUUID(), title: prior && joined?.kind === 'added' ? prior.title : publicationReportTitle(answer,snapshot?.conversation?.title||turn.question), question: turn.question, answer: joined?.answer ?? answer, style, ...(asOf ? { asOf } : {}), ...(prior?.flowParents?{flowParents:prior.flowParents}:{}), citations: joined?.citations ?? turn.citations, agents:(turn.agents||[]).slice(0,16).map(agent=>({...agent,task:agent.task.slice(0,1600),...(agent.summary?{summary:agent.summary.slice(0,1600)}:{})})), ...(snapshot?.conversation?.id ? { conversationId: snapshot.conversation.id } : {}), ...(researchEvidence?{investigationSnapshot:researchEvidence}:prior?.investigationSnapshot?{investigationSnapshot:prior.investigationSnapshot}:{}), ...(prepared.value&&incomingBasis?{basedOn:incomingBasis}:prior?.basedOn?{basedOn:prior.basedOn}:{}), createdAt: prior?.createdAt ?? Date.now(), updatedAt: Math.max(Date.now(),(prior?.updatedAt??0)+1) };
      if (commitReport(value, turn.id, prior?.updatedAt??null)) setFollowUp(prior && joined ? { before: prior, savedAt: value.updatedAt, kind: joined.kind } : null);
    } catch (error) {
      setNotice(error instanceof Error && error.message === MAP_CONTEXT_LIMIT.chat ? error.message :
        'This answer could not be saved as a report. Its original chat is unchanged.');
    }
  }, [snapshot?.turns, snapshot?.conversation?.id]);
  const sendCommand = (action: 'attach' | 'new-chat') => { if(action==='new-chat'){kept.reportContext=undefined;setImportedContext(null);setHistoricalEvidence(null);setAsOf(undefined);} setReading(false); setCompose(true); setCommand({ sequence: ++sequence.current, action }); };
  const evidenceRecords = useMemo(() => reportHandoffRecords(report), [report]);
  const askAboutReport = async () => {
    if (!report || snapshot?.running) return;
    try {
      // Check the original before converting it to plain files. Attachments
      // and saved research turns cannot preserve the map's source policy.
      requireIndependentContext(report, 'chat');
      await requireReportAction(report, 'model');
      if (reportRef.current !== report) return;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The report could not be shared with a model.');
      return;
    }
    if (!reportOwnsChat || !latest || completeReportAnswer(latest)!==report.answer) {
      try {
        const context = prepareReportContext({answer:reportMessageMarkdown(report.answer),citations:reportPublicSources(report),...(report.investigationSnapshot?{investigationSnapshot:report.investigationSnapshot}:{})});
        if (!context) return;
        const files=context.chunks.map((text,index)=>new File([text],'report-'+report.id+'-'+report.updatedAt+'-part-'+(index+1)+'.txt',{type:'text/plain'}));
        setCommand({sequence:++sequence.current,action:'attach-context',files});
        setNotice('This report is being attached as historical context. Review the attachments and write your question; your draft and existing files are preserved.');
      } catch(error) { setNotice(error instanceof Error?error.message:'Report context could not be prepared.'); return; }
    }
    kept.reportContext=report;
    setHistoricalEvidence(report.investigationSnapshot||null);
    setReading(false);setCompose(true);
  };
  const exportPdf = async () => {
    if (!report || exporting) return;
    const controller = new AbortController(); exporter.current = controller; exported.current = null; setExporting(true);
    try {
      await exportReportPdf(report, controller.signal);
      if (!controller.signal.aborted) { exported.current = { title: 'Your PDF is ready' }; flash('PDF exported with complete prose, supported visuals and source references.'); }
    } catch(error) { if (!controller.signal.aborted) exported.current = { title: 'The PDF could not be made', failed: true }; if (!controller.signal.aborted) setNotice((error instanceof Error?error.message:'PDF export failed.')+' Your report is still saved.'); }
    finally { if (exporter.current === controller) { exporter.current = null; setExporting(false); } }
  };
  // Word and PowerPoint (7 Dec 2026): the same sections, visuals as text and tables, and numbered sources as the PDF.
  const exportOffice = async (kind: 'word' | 'slides') => {
    if (!report || exporting) return;
    const controller = new AbortController(); exporter.current = controller; exported.current = null; setExporting(true);
    try {
      const office = await import('../runtime/reportOffice');
      await (kind === 'word' ? office.exportReportDocx(report, controller.signal) : office.exportReportPptx(report, controller.signal));
      exported.current = { title: kind === 'word' ? 'Your Word document is ready' : 'Your slides are ready' };
      flash(kind === 'word' ? 'Word document exported with numbered sources.' : 'PowerPoint deck exported: one slide for each section, then the sources.');
    } catch (error) { if (controller.signal.aborted) return; exported.current = { title: kind === 'word' ? 'The Word document could not be made' : 'The slides could not be made', failed: true }; setNotice((error instanceof Error ? error.message : 'The export failed.') + ' Your report is still saved.'); }
    finally { if (exporter.current === controller) { exporter.current = null; setExporting(false); } }
  };
  const stopExport = () => { const run = exporter.current; if (!run) return; run.abort(); exporter.current = null; setExporting(false); flash('The export is stopped.'); };
  const downloadJson = (value: StudioReport) => void exportReportJson(value).catch(error =>
    setNotice(error instanceof Error ? error.message : 'This report could not be exported.'));
  const saveToFiles = async () => {
    if(!report)return;
    const visible=()=>reportRef.current&&sameStudioReport(reportRef.current,report);
    flash('Confirming this edition in Unified Files…');
    try{
      const outcome=await retryMemory(report);
      if(!visible())return;
      if(outcome.state!=='committed')throw Error('Unified Files could not confirm this report. The device draft is preserved.');
      flash('Saved to Unified Files. Unified Memory confirmed this edition.');
    }catch(reason){
      if(!visible())return;
      window.clearTimeout(flashTimer.current);
      setNotice(reason instanceof Error?reason.message:'Unified Files could not confirm this report. The device draft is preserved.');
    }
  };
  const fileActions = { exporting, onStop: stopExport, onPdf: () => void exportPdf(), onWord: () => void exportOffice('word'), onSlides: () => void exportOffice('slides'), onData: () => { if (report) downloadJson(report); }, onSave: saveToFiles };
  const beside = evidenceOpen ? 'evidence' : assistOpen ? 'assist' : publishOpen ? 'share' : null;
  const show = (panel: 'evidence' | 'assist' | 'share') => { const next = beside === panel ? null : panel; setEvidenceOpen(next === 'evidence'); setAssistOpen(next === 'assist'); setPublishOpen(next === 'share'); };
  // What a person does with a report they read, in the order of the work: go back to the research, check the evidence,
  // change the text, hand the records on, and get the report out. Only the last one is a filled button.
  const shareButton=useRef<HTMLButtonElement>(null),assistButton=useRef<HTMLButtonElement>(null);
  // Closing a panel gives the keyboard back to the button that opened it.
  const closeShare=useCallback(()=>{setPublishOpen(false);requestAnimationFrame(()=>shareButton.current?.focus({preventScroll:true}));},[]);
  const closeAssist=useCallback(()=>{setAssistOpen(false);requestAnimationFrame(()=>assistButton.current?.focus({preventScroll:true}));},[]);
  const readingBar = <div className="studio-read-bar" role="group" aria-label="This report">
    <button type="button" className="studio-close-report" disabled={graphReport} aria-label="Back to creation" title="Back to the research chat" onClick={()=>{setReading(false);setCompose(true);}}><ArrowLeft size={15} aria-hidden="true"/><span>Research</span></button>
    {report&&<div>{graphUndo&&graphUndo.before.id===report.id&&graphUndo.after===report.updatedAt&&<button type="button" onClick={undoGraph}>Undo graph removal</button>}
      {report.investigationSnapshot&&<button ref={evidenceButton} className="studio-evidence-toggle" type="button" aria-label="Investigation evidence" title="The claims, sources and open questions behind this report" aria-expanded={beside==='evidence'} aria-controls={'studio-evidence-'+tabId} onClick={()=>show('evidence')}><ListChecks size={15} aria-hidden="true"/><span>Evidence</span><b>{report.investigationSnapshot.investigation.annotations.length}</b></button>}
      {!legacy?.dossierData&&!graphReport&&<button ref={assistButton} type="button" title="Change the text with a model. You see every change before it counts" aria-expanded={beside==='assist'} onClick={()=>show('assist')}><Sparkles size={15} aria-hidden="true"/><span>AI Assist</span></button>}
      {evidenceRecords.length>0&&<UniversalHandoffMenu origin="report-studio" canonicalOnly={mapReport} className="studio-header-handoff" label="Handoff" records={evidenceRecords} grokBotText={async () => { requireIndependentContext(report, 'agent'); await requireReportAction(report, 'model'); return reportGrokBotText(report,''); }}/>}
      <button ref={shareButton} disabled={graphReport} type="button" className="ge-btn ge-btn-primary studio-share-toggle" title="Save as a file, post, email or hand to an agent" aria-label="Share" aria-expanded={beside==='share'} onClick={()=>show('share')}>{exporting?<><i className="studio-share-spin" aria-hidden="true"/>Making the file</>:<><Share size={14} aria-hidden="true"/>Share</>}</button>
    </div>}
  </div>;
  const context = <div className="studio-empty">
    <span className="studio-empty-icon"><FileText size={32}/></span><h2>Create a report</h2>
    <p>Attach your research or send findings from Intel Search. Codex organizes the evidence into subject-specific sections and relevant visuals.</p>
    <div className="studio-start-actions"><button onClick={() => sendCommand('attach')}><Paperclip size={16}/>Attach sources</button><button onClick={() => openWindow('intel-search', 'Intel Search')}><Search size={16}/>From Intel Search</button></div>
    <small>{researchMode==='expert-review'?'Eight experts · two at a time':'Selected Codex model · source-backed research'} · PDF, Word, PowerPoint and source-data export</small>
  </div>;
  // Before the first question the choices stand on the start screen; with a chat they share the row of the chat's own actions.
  const hasChat=Boolean(latest||(report&&reportOwnsChat));
  const styleBar=active&&compose&&!reading?<ReportStyleBar withFormat={hasChat} style={style} onStyle={setStyle} mode={researchMode} onMode={setResearchMode} disabled={!!snapshot?.running}/>:null;
  return <div className="studio-session" hidden={!active}>
    {active&&reading&&optionsSlot&&createPortal(readingBar,optionsSlot)}
    {!reading&&(hasChat||researchMode==='expert-review')&&<div className="studio-session-bar">
      {hasChat&&styleBar}
      {researchMode==='expert-review'&&<p>Eight experts review the evidence first, two at a time. This uses more allowance and takes longer.</p>}
      <div className="studio-document-actions">
        {latest && <button type="button" title="New chat" disabled={snapshot?.running} onClick={() => sendCommand('new-chat')}><Plus size={15}/><span className="studio-action-label">New chat</span></button>}
        {(latest?.state==='failed'||latest?.state==='cancelled')&&<button type="button" disabled={snapshot?.running} onClick={()=>{setCommand({sequence:++sequence.current,action:'draft',text:latest.question});setNotice('Original question prepared. Review the research mode and question, then send when ready. The previous attempt is unchanged.');}}>Prepare retry</button>}
        {latest&&<button className="studio-preview-toggle" title={previewing?'Close draft preview':'Preview report draft'} aria-pressed={previewing} onClick={()=>setPreviewing(value=>!value)}><FileText size={14}/><span className="studio-action-label">{previewing?'Close draft preview':'Preview report draft'}</span></button>}
        {report && reportOwnsChat && <button className="studio-ready-report" aria-label={'Read report: '+report.title} title={report.title} onClick={()=>setReading(true)}><FileText size={14}/>Read report<ChevronRight size={14}/></button>}
        {report && reportOwnsChat && <button type="button" title="Save as a file, post, email or hand to an agent" onClick={()=>{setReading(true);setEvidenceOpen(false);setAssistOpen(false);setPublishOpen(true);}}><Share size={14}/><span className="studio-action-label">Share</span></button>}
      </div>
    </div>}
    {!reading&&snapshot?.conversation?.id&&latest?.state==='running'&&<ReportSteer key={latest.id} conversationId={snapshot.conversation.id} requestKey={latest.id}/>}
    {reading&&!optionsSlot&&readingBar}
    {(notice || prepared.error) && <div className="studio-notice" role={prepared.error ? 'alert' : 'status'}>{prepared.error || notice}<button aria-label="Dismiss report notice" onClick={() => { if (prepared.error) setImportedContext(null); setNotice(''); }}>×</button></div>}
    {!reading&&researchEvidence&&<ReportEvidenceReview key={'prepare'+researchEvidence.capturedAt} snapshot={researchEvidence} mode="prepare" active={active} onOpenCitation={openCitation} onOpenSource={context=>{const target=evidenceDestination(evidenceNavigation(context),'source')!;openWindow(target.type,target.title,target.data);}}/>}
    {assistUndo && report?.id === assistUndo.id && <div className="studio-notice" role="status">Applied {assistUndo.count} {assistUndo.count === 1 ? 'change' : 'changes'} from AI Assist.<button type="button" onClick={undoAssist}>Undo</button><button aria-label="Dismiss AI Assist notice" onClick={() => setAssistUndo(null)}>×</button></div>}
    {followUp && report?.id === followUp.before.id && report.updatedAt === followUp.savedAt && <div className="studio-notice" role="status">{followUp.kind === 'added' ? 'Saved. The answer is a new section at the end of your report.' : 'Saved. The answer changed your report.'}<button type="button" onClick={undoFollowUp}>Undo</button><button aria-label="Dismiss report change notice" onClick={() => setFollowUp(null)}>×</button></div>}
    {report && memoryErrors[report.id] && <div className="studio-notice" role="alert"><span>{memoryErrors[report.id]}</span><button onClick={() => void retryMemory(report)}>Retry Memory delivery</button></div>}
    {pendingReports.map(item => <div key={item.turnId} className="studio-notice studio-save-failure" role="alert"><div><strong>Report not saved · {item.value.title}</strong><p>{item.error} The original chat remains available.</p></div><button type="button" onClick={() => commitReport(item.value, item.turnId, item.expected)}>Retry saving report</button><button type="button" onClick={() => downloadJson(item.value)}>Download unsaved report</button></div>)}
    <div className="studio-layout studio-centered-layout" data-compose={compose && !reading} data-reading={reading} data-library={libraryOpen}>
      <aside id={'studio-report-library-' + tabId} className="studio-library" aria-label="Report library" hidden={!libraryOpen}>
        <header><h3>Reports</h3><button type="button" aria-label="Close report library" onClick={onCloseLibrary}>×</button></header>
        {routed.length > 0 && <><h3>Routed context</h3>{routed.map((item, index) => <button key={item.id || index} disabled={snapshot?.running} onClick={() => { setHistoricalEvidence(null); setImportedContext(item); setCompose(true); setReading(false); }}><FolderOpen size={15}/><span>{item.targetName || item.source || 'Earlier routed job'}</span></button>)}</>}
        {reports.map(item => <button key={item.id} disabled={snapshot?.running} aria-current={selected === item.id && !legacyId ? 'page' : undefined} onClick={() => onOpenReport(item.id)}><FileText size={15}/><span><strong>{item.title}</strong><small>{new Date(item.updatedAt).toLocaleDateString()}{item.importedAt !== undefined ? ' · Imported copy' : ''}</small></span><ChevronRight size={13}/></button>)}
        {libraryOpen&&active&&<MemoryReports open={onOpenReport} disabled={snapshot?.running}/>}
        {oldReports.some(item => item.dossierData) && <><h3>Earlier reports</h3>{oldReports.filter(item => item.dossierData).map(item => <button key={item.id} disabled={snapshot?.running} onClick={() => onOpenLegacy(item.id)}><FileText size={15}/><span>{item.targetName || item.title}</span></button>)}</>}
        {onOpenSheet && onOpenDocument && onOpenDeck && libraryOpen && <React.Suspense fallback={null}><ReportSheetLibrary open={libraryOpen && active} disabled={snapshot?.running} onOpen={onOpenSheet} onOpenDocument={onOpenDocument} onOpenDeck={onOpenDeck}/></React.Suspense>}
      </aside>
      <main className="studio-stage" data-preview={previewing&&!reading}>
        {reading && <div className="studio-reading-workspace" data-inspecting={(evidenceOpen&&!!report?.investigationSnapshot)||(publishOpen&&!!report)||(assistOpen&&!!report)}><div className="studio-document" data-map-report={mapReport}>{report?.basedOn?.length&&!legacy?.dossierData?<ReportBasisCheck basis={report.basedOn}/>:null}{legacy?.dossierData ? <React.Suspense fallback={<p>Opening saved report…</p>}><LegacyReport data={legacy.dossierData} owner={{id:legacy.id,updatedAt:legacy.updatedAt}} active={active}/></React.Suspense> : report?<ReportDocument reportId={report.id} graphReferences={report.graphReferences} ownerActive={active} onRemoveGraph={removeGraph} title={report.title} answer={report.answer} citations={report.citations} mapEvidence={report.mapEvidence} asOf={report.asOf} updatedAt={report.updatedAt} importedAt={report.importedAt} agents={report.agents||[]} formatLabel={reportFormat(report.style?.format).label} onOpenCitation={openCitation}/>:context}{graphReport?<p className="studio-map-chat-note">{report?.graphReferences?.some(ref=>ref.version===2)?'Protected evidence is read-only. Remove all protected references to use research, AI Assist or export.':GRAPH_DISPLAY_LIMIT}</p>:mapReport?<p className="studio-map-chat-note">{MAP_CONTEXT_LIMIT.chat}</p>:report&&<button type="button" className="studio-reading-followup" disabled={snapshot?.running} onClick={askAboutReport}><MessageCircle size={16} aria-hidden="true"/><span>Ask about this report</span><i aria-hidden="true"><ArrowUp size={15}/></i></button>}</div>
         {assistOpen&&report&&!evidenceOpen&&!publishOpen&&<React.Suspense fallback={<p className="studio-evidence-inspector" role="status">Opening AI Assist…</p>}><ReportAiAssist key={mapReport ? report.id + '-' + report.updatedAt : report.id} getReport={()=>reportRef.current} workspaceKey={workspaceKey} onApply={applyAssist} onClose={closeAssist}/></React.Suspense>}
         {publishOpen&&report&&!evidenceOpen&&<React.Suspense fallback={<p className="studio-evidence-inspector" role="status">Opening Share…</p>}><ReportPublish postDrafts={kept.postDrafts} report={report} files={fileActions} onClose={closeShare}/></React.Suspense>}
         {evidenceOpen&&report?.investigationSnapshot&&<ReportEvidenceReview id={'studio-evidence-'+tabId} key={'saved'+report.id} snapshot={report.investigationSnapshot} mode="saved" active={active} onClose={closeEvidence} onOpenCitation={openCitation} onOpenSource={context=>{const target=evidenceDestination(evidenceNavigation(context),'source')!;openWindow(target.type,target.title,target.data);}}/>}
        </div>}
        {previewing&&!reading&&latest&&<aside className="studio-live-preview"><ReportDocument title={snapshot?.conversation?.title||latest.question} answer={draftAnswer} citations={latest.citations} asOf={asOf} agents={latest.agents} updatedAt={Date.now()} incomplete={latest.state!=='completed'} onOpenCitation={openCitation}/></aside>}
        <div className="studio-compose" hidden={!compose || reading}>{!hasChat&&compose&&!reading&&<LightArt className="studio-start-art" x={0.82} y={0.08} strength={0.6} tilt={-0.42}/>}{!graphReport&&<ResearchPanel client={guardedResearch} domId={'report-research-' + tabId} workspaceCommand={command} initialConversationId={initialConversation.current} restoreLastConversation={!mapReport && !graphReport && (restoreLast || returning)} draftHolder={kept.draft} active={active && compose && !reading} workspaceLabel="Report Studio" formatTurnError={reportResearchFailure} emptyState={{placeholder:'What do you want to know?',body:<ReportStart style={style} onStyle={setStyle} disabled={!!snapshot?.running} choices={styleBar} onAttach={()=>sendCommand('attach')} onIntelSearch={()=>openWindow('intel-search','Intel Search')} onStarter={text=>setCommand({sequence:++sequence.current,action:'draft',text})}/>}} initialMediaMode="rich" feed={{ purpose: 'report', surface: 'intel', asOf: researchAsOf, onAsOfChange: setAsOf, selectedIds: [], memorySelection, intelWorkflow: graph, workspaceKey: chatKey, context: null, sources: REPORT_SOURCES, onClear() {} }} prefill={prefill} workspaceLayout onWorkspaceSnapshot={updateSnapshot} onClose={() => { setCompose(true); setReading(false); }} onManageGrants={() => openWindow('flash-wire', 'External Apps')} onOpenCitation={openCitation}/>}</div>
      </main>
    </div>
  </div>;
}
