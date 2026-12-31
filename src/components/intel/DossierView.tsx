import React,{useLayoutEffect,useRef,useState} from 'react';
import { DossierData } from '../../types/intel';
import { MapPin, ShieldCheck, DollarSign, Activity, Brain, Network, FileText, User, ChevronRight, Search, Check, Archive, Download, Users, Briefcase, Zap, Quote } from 'lucide-react';
import { useEntityStore } from '../../store/useEntityStore';
import {prepareLegacyDossierArchive,retainPreparedLegacyDossier} from '../../features/report-studio/runtime/legacyDossierRetention';
import {isLegacyDossierSource} from '../../shared/legacyDossierArchive';
import {launchEntityEditor} from '../../features/unified-memory/runtime/openEntityEditor';
import {useScreenShown} from '../../platform/sessions/screenShown';
import {useOwnerWindow} from '../../platform/windows/ownerWindow';
import {invalidatedSources,isSeenMedia,listenForMemoryChanges,sendMemoryChange} from '../../features/unified-memory/runtime/worldMemoryInvalidation';

interface DossierViewProps {
  data: DossierData;
  owner:{id:string;updatedAt:number};
  active:boolean;
}

const PDF_PAGE_WIDTH_PT = 612;
const PDF_PAGE_HEIGHT_PT = 792;
const PDF_MARGIN_PT = 36;
const PRINT_CONTENT_WIDTH_PX = 720;

function buildPrintCloneStyles() {
  return `
    #print-dossier-container,
    #print-dossier-container * {
      box-sizing: border-box !important;
      overflow-wrap: anywhere !important;
      word-break: break-word !important;
    }
    #print-dossier-container * {
      border-color: #e5e7eb !important;
      outline-color: #e5e7eb !important;
      text-decoration-color: currentColor !important;
      background-color: transparent !important;
      color: inherit !important;
      box-shadow: none !important;
      max-width: 100% !important;
    }
    #print-dossier-container {
      width: ${PRINT_CONTENT_WIDTH_PX}px !important;
      max-width: ${PRINT_CONTENT_WIDTH_PX}px !important;
      color: #000000 !important;
      background-color: #ffffff !important;
      padding: 24px !important;
      margin: 0 !important;
    }
    #print-dossier-container .grid {
      width: 100% !important;
    }
    #print-dossier-container a,
    #print-dossier-container .break-all,
    #print-dossier-container .break-words {
      word-break: break-all !important;
      overflow-wrap: anywhere !important;
    }
    #print-dossier-container .text-black { color: #000000 !important; }
    #print-dossier-container .bg-white { background-color: #ffffff !important; }
    #print-dossier-container .border-black { border-color: #000000 !important; }
    #print-dossier-container .text-gray-600 { color: #4b5563 !important; }
    #print-dossier-container .border-gray-300 { border-color: #d1d5db !important; }
    #print-dossier-container .text-red-700 { color: #b91c1c !important; }
    #print-dossier-container .text-gray-500 { color: #6b7280 !important; }
    #print-dossier-container .text-blue-600 { color: #2563eb !important; }
    #print-dossier-container .border-gray-200 { border-color: #e5e7eb !important; }
    #print-dossier-container .bg-gray-50 { background-color: #f9fafb !important; }
    #print-dossier-container .text-indigo-700 { color: #4338ca !important; }
    #print-dossier-container .bg-indigo-100 { background-color: #e0e7ff !important; }
    #print-dossier-container .border-indigo-200 { border-color: #c7d2fe !important; }
    #print-dossier-container .text-indigo-500 { color: #6366f1 !important; }
    #print-dossier-container .text-gray-700 { color: #374151 !important; }
  `;
}

async function exportElementToPdf(element: HTMLElement, filename: string) {
  const document = element.ownerDocument;
  const clone = element.cloneNode(true) as HTMLElement;
  clone.id = 'print-dossier-container';
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  clone.classList.remove('hidden');
  clone.classList.remove('print:block');
  clone.style.display = 'block';

  const style = document.createElement('style');
  style.innerHTML = buildPrintCloneStyles();
  clone.appendChild(style);

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-10000px';
  container.style.top = '0';
  container.style.width = `${PRINT_CONTENT_WIDTH_PX}px`;
  container.style.pointerEvents = 'none';
  container.style.opacity = '0';
  container.appendChild(clone);
  document.body.appendChild(container);

  try {
    const canvas = await html2canvas(clone, {
      backgroundColor: '#ffffff',
      scale: 2,
      useCORS: true,
      width: clone.scrollWidth,
      windowWidth: clone.scrollWidth,
      logging: false,
    });

    const pdf = new jsPDF({
      unit: 'pt',
      format: 'letter',
      orientation: 'portrait',
      compress: true,
    });

    const contentWidth = PDF_PAGE_WIDTH_PT - (PDF_MARGIN_PT * 2);
    const contentHeight = PDF_PAGE_HEIGHT_PT - (PDF_MARGIN_PT * 2);
    const sourceSliceHeight = Math.floor(canvas.width * (contentHeight / contentWidth));
    let sourceOffsetY = 0;
    let isFirstPage = true;

    while (sourceOffsetY < canvas.height) {
      const remainingHeight = canvas.height - sourceOffsetY;
      const currentSliceHeight = Math.min(sourceSliceHeight, remainingHeight);
      const pageCanvas = document.createElement('canvas');
      pageCanvas.width = canvas.width;
      pageCanvas.height = currentSliceHeight;
      const pageContext = pageCanvas.getContext('2d');
      if (!pageContext) {
        throw new Error('Failed to create PDF page context.');
      }

      pageContext.drawImage(
        canvas,
        0,
        sourceOffsetY,
        canvas.width,
        currentSliceHeight,
        0,
        0,
        canvas.width,
        currentSliceHeight
      );

      const imageHeight = currentSliceHeight * (contentWidth / canvas.width);
      if (!isFirstPage) {
        pdf.addPage('letter', 'portrait');
      }
      pdf.addImage(
        pageCanvas.toDataURL('image/jpeg', 0.98),
        'JPEG',
        PDF_MARGIN_PT,
        PDF_MARGIN_PT,
        contentWidth,
        imageHeight,
        undefined,
        'FAST'
      );

      sourceOffsetY += currentSliceHeight;
      isFirstPage = false;
    }

    pdf.save(filename);
  } finally {
    document.body.removeChild(container);
  }
}

export const DossierView: React.FC<DossierViewProps> = ({ data,owner,active: selected }) => {
  const printable = useRef<HTMLDivElement>(null);
  const active = useScreenShown() && selected;
  const [activeTab, setActiveTab] = useState<'PROFILE' | 'TIMELINE' | 'NETWORK' | 'EVIDENCE' | 'EXPERTS'>('PROFILE');
  const frozen=useEntityStore(state=>state.isFrozen),ownerWindow=useOwnerWindow();
  const [saveState,setSaveState]=useState<{data:DossierData;id:string;revision:number;state:'saving'|'saved'|'failed';message?:string}>();
  const request=useRef<AbortController|null>(null),announcing=useRef(false),archiveSourceId=useRef<string|null>(null);
  const held=saveState?.data===data&&saveState.id===owner.id&&saveState.revision===owner.updatedAt?saveState:undefined;
  const current=useRef({data,owner,active,frozen});current.current={data,owner,active,frozen};
  useLayoutEffect(()=>{
    setSaveState(undefined);
    archiveSourceId.current=null;
    const invalidate=(event?:Event)=>{
      if(announcing.current)return;
      if(event?.type==='world-memory:invalidated'){
        if(isSeenMedia(event))return;
        const ids=invalidatedSources(event);
        if(ids&&!(archiveSourceId.current?ids.includes(archiveSourceId.current):ids.some(id=>isLegacyDossierSource({id}))))return;
      }
      request.current?.abort();
      request.current=null;
      setSaveState(undefined);
    };
    const visibility=()=>{if(ownerWindow.document.hidden)invalidate();};
    const release=listenForMemoryChanges();
    window.addEventListener('world-memory:invalidated',invalidate);
    ownerWindow.addEventListener('focus',invalidate);
    ownerWindow.document.addEventListener('visibilitychange',visibility);
    return ()=>{request.current?.abort();request.current=null;release();
      window.removeEventListener('world-memory:invalidated',invalidate);
      ownerWindow.removeEventListener('focus',invalidate);
      ownerWindow.document.removeEventListener('visibilitychange',visibility);
    };
  },[data,owner.id,owner.updatedAt,active,frozen,ownerWindow]);
  const [pdfExporting, setPdfExporting] = useState(false);
  const [pdfError, setPdfError] = useState('');

  if (!data) return <div className="liquid-shell liquid-app-scope p-8 text-(--ge-ink-3) w-full h-full flex items-center justify-center">No dossier data available. Run a swarm investigation first.</div>;
  
  const score = data.profile.confidenceScore;
  const confidence = Number.isFinite(score) && score >= 0 && score <= 100 ? String(score) + '%' : 'Unavailable';
  const handleSaveToDatabase=async()=>{
    if(!data||!active||frozen||request.current||ownerWindow.document.hidden)return;
    const job=new AbortController();request.current=job;
    const identity={data,id:owner.id,revision:owner.updatedAt};
    const owns=()=>!job.signal.aborted&&request.current===job&&current.current.active&&!current.current.frozen&&
      current.current.data===data&&current.current.owner.id===owner.id&&current.current.owner.updatedAt===owner.updatedAt;
    setSaveState({...identity,state:'saving'});
    try{
      const prepared=await prepareLegacyDossierArchive(owner,data);
      if(!owns())return;
      archiveSourceId.current=prepared.packet.id;
      const receipt=await retainPreparedLegacyDossier(prepared,job.signal);
      if(owns()){
        announcing.current=true;
        try{sendMemoryChange({type:'invalidated',version:1,at:Date.now(),scope:'sources',sourceIds:[receipt.sourceId]});}
        finally{announcing.current=false;}
        setSaveState({...identity,state:'saved',message:new Date(receipt.expiresAt).toLocaleString()});
      }
    }catch(problem){
      if(owns())setSaveState({...identity,state:'failed',message:problem instanceof Error?problem.message:'The private archive was not confirmed.'});
    }finally{if(request.current===job)request.current=null;}
  };

  return (
    <div className="liquid-shell liquid-app-scope flex flex-col h-full text-(--ge-ink-2) overflow-y-auto print:block print:h-auto print:overflow-visible print:bg-white print:text-black font-sans">
      <div className="mx-3 mt-3 flex flex-wrap items-center justify-between gap-3 px-2 pt-2 print:hidden">
        <div className="ge-tabs max-w-full overflow-x-auto" role="tablist" aria-label="Dossier sections">
          {(['PROFILE', 'TIMELINE', 'NETWORK', 'EVIDENCE', 'EXPERTS'] as const).map(tab => (
            <button key={tab} type="button" role="tab" aria-selected={activeTab === tab} onClick={() => setActiveTab(tab)} className="ge-tab">
              {tab[0] + tab.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-4 flex-wrap">
          <button
            type="button" onClick={()=>void handleSaveToDatabase()} disabled={!active||frozen||held?.state==='saving'}
	            className="liquid-hover liquid-pill flex items-center gap-2 rounded-2xl px-3 py-2 text-xs font-semibold text-(--ge-ink-3) hover:text-[#9fc3e0] transition-colors"
          >
            {held?.state==='saved'?<Check size={14} className="text-[#9fc3e0]" aria-hidden="true"/>:<Archive size={14} aria-hidden="true"/>}
            {held?.state==='saving'?'Saving private archive…':held?.state==='saved'?'Reconfirm archive':held?.state==='failed'?'Retry archive save':'Save private archive'}
          </button>
          <button type="button" disabled={!active||frozen} onClick={()=>launchEntityEditor({from:'dossier'})}
            className="liquid-hover liquid-pill flex items-center gap-2 rounded-2xl px-3 py-2 text-xs font-semibold text-(--ge-ink-3) hover:text-(--ge-accent) disabled:opacity-50">
            <User size={14} aria-hidden="true"/> Review entity
          </button>
          <button
            onClick={() => {
              const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(data, null, 2));
              const downloadAnchorNode = ownerWindow.document.createElement('a');
              downloadAnchorNode.setAttribute("href",     dataStr);
              downloadAnchorNode.setAttribute("download", `dossier_${data.profile.name.replace(/\s+/g, '_')}.json`);
              ownerWindow.document.body.appendChild(downloadAnchorNode);
              downloadAnchorNode.click();
              downloadAnchorNode.remove();
            }}
	            className="liquid-hover liquid-pill flex items-center gap-2 rounded-2xl px-3 py-2 text-xs font-semibold text-(--ge-ink-3) hover:text-[#9fc3e0] transition-colors"
          >
            <Download size={14} aria-hidden="true" /> Export JSON
          </button>
          <button
            onClick={async () => {
              const element = printable.current;
              if (!element || pdfExporting) return;
              setPdfExporting(true);
              setPdfError('');
              try {
                await exportElementToPdf(
                  element,
                  `dossier_${data.profile.name.replace(/\s+/g, '_')}.pdf`
                );
              } catch (error) {
                console.error('Dossier PDF export failed', error);
                setPdfError('The PDF could not be made. Try again.');
              } finally {
                setPdfExporting(false);
              }
            }}
            disabled={pdfExporting}
	            className="liquid-hover liquid-pill flex items-center gap-2 rounded-2xl px-3 py-2 text-xs font-semibold text-(--ge-ink-3) hover:text-(--ge-accent) transition-colors disabled:opacity-50"
          >
            <Download size={14} aria-hidden="true" /> {pdfExporting ? 'Exporting PDF…' : 'Export PDF'}
          </button>
          {held?.state===undefined&&<span className="text-xs text-(--ge-ink-3)">Keep the profile, timeline and network private in Report Studio for one year from the first save.</span>}
          {held?.state==='saved'&&<span role="status" className="text-xs text-(--ge-ink-2)">Private archive confirmed until {held.message}. Review the entity separately.</span>}
          {held?.state==='failed'&&<span role="alert" className="text-xs text-red-400">{held.message} The original report remains available.</span>}
          {frozen&&<span role="status" className="text-xs text-(--ge-ink-3)">Unfreeze Unified Memory before saving.</span>}
          {pdfError && <span role="alert" className="text-xs text-red-400">{pdfError}</span>}
        </div>
      </div>

      <div className="p-8 max-w-6xl mx-auto w-full print:hidden">
        {activeTab === 'PROFILE' && (
          <div className="flex flex-col gap-8 animate-in fade-in duration-500">
            <div className="flex flex-col md:flex-row gap-8 items-start">
              <div className="w-32 h-32 bg-black border border-(--ge-hair) rounded-xl flex flex-col items-center justify-center relative shadow-2xl shrink-0">
                <User size={48} className="text-(--ge-ink-3)" />
                <div className="absolute bottom-0 left-0 right-0 [background:var(--ge-inset)] text-[11px] text-center py-1 font-semibold text-(--ge-ink-3) rounded-b-xl border-t border-(--ge-hair)">
                  Legacy report
                </div>
              </div>

              <div className="flex flex-col gap-4 flex-1 w-full">
                <div>
                  <h1 className="text-3xl md:text-5xl font-semibold text-(--ge-ink) mb-2 leading-none max-w-full break-words [letter-spacing:var(--ge-display-tracking)]">{data.profile.name}</h1>
                  <div className="flex flex-wrap items-center gap-2 text-sm text-(--ge-ink-3) font-mono break-words">
                    {data.profile.roles.join(' / ')}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-4 w-full">
                  <div className="[background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-lg p-4 flex-1">
                    <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-2">Location</div>
                    <div className="flex items-center gap-2 text-(--ge-accent) text-sm font-medium break-words">
                      <MapPin size={14} className="shrink-0" />
                      {data.profile.location}
                    </div>
                  </div>
                  <div className="[background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-lg p-4 flex-1">
                    <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-2">Reported confidence</div>
                    <span className="text-[#9fc3e0] text-xl font-semibold">{confidence}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2 text-[11px] font-semibold text-(--ge-ink-3)">
                <FileText size={14} /> Narrative Summary
              </div>
              <div className="text-sm text-(--ge-ink-2) leading-relaxed space-y-4">
                {data.profile.narrativeSummary.split(/\n|<br\s*\/?>/i).filter((p: string) => p.trim() !== '').map((p: string, i: number) => (
                  <p key={i}>{p.trim()}</p>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="[background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-xl p-5">
                <div className="grid grid-cols-2 gap-y-6 gap-x-2">
                  <div className="break-words">
                    <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-1">Archetype</div>
                    <div className="text-sm font-medium text-(--ge-ink) break-words">{data.profile.archetype}</div>
                  </div>
                  <div className="break-words">
                    <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-1">Risk Tolerance</div>
                    <div className="text-sm font-medium text-(--ge-ink) break-words">{data.profile.riskTolerance}</div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-2">Dominant Traits</div>
                    <div className="flex flex-wrap gap-2">
                      {data.profile.dominantTraits.map((trait, i) => (
                        <span key={i} className="px-3 py-1 bg-[#1A1F2B] border border-(--ge-hair) rounded-md text-xs text-(--ge-ink-2)">{trait}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="[background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-xl p-5 grid grid-cols-2 gap-4">
                <div className="break-words">
                  <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-1">Age Range</div>
                  <div className="text-sm font-medium text-(--ge-ink)">{data.profile.demographics.age}</div>
                </div>
                <div className="break-words">
                  <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-1">Gender</div>
                  <div className="text-sm font-medium text-(--ge-ink)">{data.profile.demographics.gender}</div>
                </div>
                <div className="break-words">
                  <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-1">Ethnicity</div>
                  <div className="text-sm font-medium text-(--ge-ink) break-words">{data.profile.demographics.ethnicity}</div>
                </div>
                <div className="break-words">
                  <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-1">Nationality</div>
                  <div className="text-sm font-medium text-(--ge-ink) break-words">{data.profile.demographics.nationality}</div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="[background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-xl p-5 flex flex-col gap-4">
                <div className="flex items-center gap-2 text-[11px] font-semibold text-[#9fc3e0]">
                  <DollarSign size={14} /> Financial Forensics
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-1">Est. Income</div>
                  <div className="text-sm font-medium text-(--ge-ink) break-words">{data.financialForensics.estimatedIncome}</div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-2">Identified Assets</div>
                  <ul className="space-y-1">
                    {data.financialForensics.assets.map((asset, i) => (
                      <li key={i} className="text-xs text-(--ge-ink-2) flex items-start gap-2 break-words">
                        <span className="text-(--ge-ink-3) mt-0.5 shrink-0">•</span> {asset}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="[background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-xl p-5 flex flex-col gap-4">
                <div className="flex items-center gap-2 text-[11px] font-semibold text-red-400">
                  <ShieldCheck size={14} /> Digital Footprint
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-2">Platforms</div>
                  <div className="flex flex-wrap gap-2">
                    {data.digitalFootprint.platforms.map((plat, i) => (
                      <span key={i} className="px-2 py-1 bg-[#1A1F2B] border border-(--ge-hair) rounded text-xs text-(--ge-ink-3)">{plat}</span>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-2">Vulnerabilities</div>
                  <ul className="space-y-1">
                    {data.digitalFootprint.vulnerabilities.map((vuln, i) => (
                      <li key={i} className="text-xs text-red-400/80 flex items-start gap-2 break-words">
                        <span className="text-red-900 mt-0.5 shrink-0">•</span> {vuln}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="col-span-1 lg:col-span-2 [background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-xl p-5 flex flex-col gap-4">
                <div className="flex items-center gap-2 text-[11px] font-semibold text-purple-400">
                  <Brain size={14} /> Neural Inference Engine
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div>
                    <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-2">Core Motivations</div>
                    <div className="text-sm text-(--ge-ink-2) leading-relaxed break-words">{data.neuralInference.coreMotivations}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-2">Predicted Future Vectors</div>
                    <div className="text-sm text-(--ge-ink-2) leading-relaxed break-words">{data.neuralInference.predictedFutureVectors}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-2">Shadow Connections</div>
                    <div className="text-sm text-(--ge-ink-2) leading-relaxed break-words">{data.neuralInference.shadowConnections}</div>
                  </div>
                </div>
              </div>
            </div>

            {data.customSections && data.customSections.length > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {data.customSections.map((section, i) => (
                  <div key={i} className={`[background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-xl p-5 flex flex-col gap-4 ${section.type === 'grid' ? 'lg:col-span-2' : ''}`}>
                    <div className="flex items-center gap-2 text-[11px] font-semibold text-(--ge-ink-3)">
                      <Activity size={14} /> {section.title}
                    </div>
                    {section.type === 'text' && (
                      <div className="text-sm text-(--ge-ink-2) leading-relaxed break-words">{section.content}</div>
                    )}
                    {section.type === 'list' && Array.isArray(section.content) && (
                      <ul className="space-y-1">
                        {section.content.map((item: string, j: number) => (
                          <li key={j} className="text-xs text-(--ge-ink-2) flex items-start gap-2 break-words">
                            <span className="text-(--ge-ink-3) mt-0.5 shrink-0">•</span> {item}
                          </li>
                        ))}
                      </ul>
                    )}
                    {section.type === 'grid' && Array.isArray(section.content) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {section.content.map((item: any, j: number) => (
                          <div key={j} className="[background:var(--ge-inset)] border border-(--ge-hair) rounded-lg p-3">
                            {Object.entries(item).map(([key, value]) => (
                              <div key={key} className="mb-2 last:mb-0 break-words">
                                <div className="text-[11px] font-semibold text-(--ge-ink-3) mb-1">{key}</div>
                                <div className="text-xs text-(--ge-ink-2)">{String(value)}</div>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'TIMELINE' && (
          <div className="flex flex-col gap-6 animate-in fade-in duration-500 pl-4 max-w-full">
            <div className="relative border-l-2 border-(--ge-hair) pl-8 pb-8 space-y-12">
              {data.timeline.map((event, i) => (
                <div key={i} className="relative">
                  <div className="absolute -left-[41px] top-1 w-4 h-4 rounded-full border-2 border-(--ge-hair) [background:var(--ge-inset)]" />
                  <div className="flex flex-col gap-2 max-w-full">
                    <span className="text-xs font-mono text-(--ge-accent) [background:var(--ge-inset)] px-2 py-1 rounded w-fit border border-(--ge-hair)">{event.date}</span>
                    <h3 className="text-lg font-medium text-(--ge-ink) break-words">{event.event}</h3>
                    <div className="text-xs text-(--ge-ink-3) flex items-center gap-1 break-words flex-wrap">
                      <Search size={12} className="shrink-0" /> {event.source}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'NETWORK' && (
          <div className="flex flex-col gap-6 animate-in fade-in duration-500">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-(--ge-ink-3) mb-4">
              <Network size={14} /> Network Topology
            </div>
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {data.network.map((node, i) => (
                <div key={i} className="min-w-0 [background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-xl p-4 flex flex-col gap-4 group hover:border-orange-500/50 transition-colors">
                  <div className="flex items-start gap-4 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-[#1A1F2B] border border-(--ge-hair) flex items-center justify-center text-(--ge-ink-3) font-semibold shrink-0">
                      {node.name?.charAt(0) || '?'}
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-(--ge-ink) whitespace-normal [overflow-wrap:anywhere]">{node.name}</span>
                      {node.notes && <span className="text-xs text-(--ge-ink-3) whitespace-normal [overflow-wrap:anywhere]">{node.notes}</span>}
                    </div>
                  </div>
                  <div className="w-fit max-w-full text-[11px] font-mono text-orange-300 border border-orange-900/50 bg-orange-950/30 px-2 py-1 rounded whitespace-normal [overflow-wrap:anywhere]">
                    {node.relation}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'EVIDENCE' && (
          <div className="flex flex-col gap-6 animate-in fade-in duration-500">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-(--ge-ink-3) mb-4">
              <FileText size={14} /> Claims and sources
            </div>
            <div className="space-y-4">
              {data.evidence.map((item, i) => (
                <div key={i} className="[background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-xl p-5 flex flex-col gap-4">
                  <div className="flex items-start gap-3">
                    <Check size={16} className="text-[#9fc3e0] mt-0.5 shrink-0" />
                    <span className="text-sm text-(--ge-ink) leading-relaxed break-words">{item.fact}</span>
                  </div>
                  {item.sources && item.sources.length > 0 && (
                    <div className="pl-7 space-y-2">
                      {item.sources.map((src, j) => (
                        <a key={j} href={src.url} target="_blank" rel="noreferrer" className="flex items-center justify-between p-3 bg-[#1A1F2B] border border-(--ge-hair) rounded-lg hover:border-(--ge-hair) transition-colors group">
                          <div className="flex flex-col gap-1 overflow-hidden">
                            <span className="text-xs font-medium text-(--ge-accent) break-words">{src.title}</span>
                            <span className="text-[11px] text-(--ge-ink-3) break-words">{src.url}</span>
                          </div>
                          <ChevronRight size={14} className="text-(--ge-ink-3) group-hover:text-(--ge-accent) shrink-0" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'EXPERTS' && (
          <div className="flex flex-col gap-8 animate-in fade-in duration-500">
            <div className="flex flex-wrap items-center gap-3 mb-2">
              <div className="w-10 h-10 rounded-xl [background:var(--ge-inset)] border border-(--ge-hair) flex items-center justify-center shrink-0">
                <Users size={20} className="text-(--ge-accent)" />
              </div>
              <div className="min-w-0">
                <h2 className="text-xl md:text-2xl font-semibold tracking-tight text-(--ge-ink) break-words md:[letter-spacing:var(--ge-display-tracking)]">Expert Syndicate</h2>
                <p className="text-xs font-mono text-(--ge-ink-3) mt-1 break-words">Specialized Analysis & Commentary</p>
              </div>
            </div>

            {(!data.experts || data.experts.length === 0) ? (
              <div className="text-(--ge-ink-3) text-sm italic py-8 border-t border-(--ge-hair)">No expert commentary available for this dossier.</div>
            ) : (
              <div className="grid grid-cols-1 gap-8">
                {data.experts.map((expert, i) => (
                  <div key={expert.expertId || `${expert.expertName}-${expert.domain}-${i}`} className="ge-card relative overflow-hidden group hover:border-(--ge-hair) transition-all duration-500">
                    <div className="absolute top-0 right-0 w-64 h-64 [background:var(--ge-inset)] rounded-full blur-3xl -mr-20 -mt-20 pointer-events-none transition-opacity group-hover:bg-white/[0.06]"></div>
                    
                    <div className="p-5 md:p-8 relative z-10 flex flex-col lg:flex-row gap-8">
                      <div className="lg:w-1/3 flex flex-col gap-6">
                        <div>
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md [background:var(--ge-inset)] border border-(--ge-hair) text-[11px] font-semibold text-(--ge-accent) mb-4 max-w-full">
                            <Briefcase size={12} className="shrink-0" />
                            <span className="break-words">{expert.domain}</span>
                          </div>
                          <h3 className="text-2xl md:text-3xl font-semibold text-(--ge-ink) leading-none mb-2 break-words [letter-spacing:var(--ge-display-tracking)]">{expert.expertName}</h3>
                          {expert.expertId && (
                            <div className="text-[11px] font-mono text-(--ge-ink-3) break-words">
                              {expert.expertId}
                            </div>
                          )}
                        </div>
                        
                        <div className="relative">
                          <Quote size={24} className="text-zinc-800 absolute -top-2 -left-2 opacity-50" />
                          <p className="text-sm text-(--ge-ink-2) leading-relaxed pl-4 relative z-10 break-words">
                            {expert.briefing}
                          </p>
                        </div>
                      </div>

                      <div className="lg:w-2/3 [background:var(--ge-sidebar-card)] rounded-xl p-5 md:p-6 border border-(--ge-hair)">
                        <div className="flex items-center gap-2 text-[11px] font-semibold text-(--ge-ink-3) mb-5">
                          <Zap size={14} className="text-amber-400" /> Key Findings
                        </div>
                        <ul className="space-y-4">
                          {expert.keyPoints.map((point, j) => (
                            <li key={j} className="flex items-start gap-3 text-sm text-(--ge-ink-2) leading-relaxed break-words">
                              <div className="mt-1.5 w-1.5 h-1.5 rounded-full bg-(--ge-accent) shrink-0"></div>
                              <span>{point}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div ref={printable} className="hidden print:block p-8 max-w-4xl mx-auto w-full text-black bg-white">
        <div className="border-b-2 border-black pb-6 mb-8">
          <h1 className="text-4xl font-semibold mb-2 [letter-spacing:var(--ge-display-tracking)]">{data.profile.name}</h1>
          <div className="text-sm font-mono text-gray-600 mb-4">{data.profile.roles.join(' / ')}</div>
          <div className="flex justify-between text-sm font-bold">
            <div>Location: {data.profile.location}</div>
            <div>Reported confidence {confidence}</div>
          </div>
        </div>

        <div className="mb-8 print-break-inside-avoid">
          <h2 className="text-xl font-bold border-b border-gray-300 pb-2 mb-4">Narrative Summary</h2>
          <div className="text-sm leading-relaxed space-y-4">
            {data.profile.narrativeSummary.split(/\n|<br\s*\/?>/i).filter((p: string) => p.trim() !== '').map((p: string, i: number) => (
              <p key={i}>{p.trim()}</p>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-8 mb-8 print-break-inside-avoid">
          <div>
            <h2 className="text-xl font-bold border-b border-gray-300 pb-2 mb-4">Demographics</h2>
            <ul className="text-sm space-y-2">
              <li><strong>Age:</strong> {data.profile.demographics.age}</li>
              <li><strong>Gender:</strong> {data.profile.demographics.gender}</li>
              <li><strong>Ethnicity:</strong> {data.profile.demographics.ethnicity}</li>
              <li><strong>Nationality:</strong> {data.profile.demographics.nationality}</li>
            </ul>
          </div>
          <div>
            <h2 className="text-xl font-bold border-b border-gray-300 pb-2 mb-4">Psychographics</h2>
            <ul className="text-sm space-y-2">
              <li><strong>Archetype:</strong> {data.profile.archetype}</li>
              <li><strong>Risk Tolerance:</strong> {data.profile.riskTolerance}</li>
              <li><strong>Traits:</strong> {data.profile.dominantTraits.join(', ')}</li>
            </ul>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-8 mb-8 print-break-inside-avoid">
          <div>
            <h2 className="text-xl font-bold border-b border-gray-300 pb-2 mb-4">Financial Forensics</h2>
            <div className="text-sm mb-2"><strong>Est. Income:</strong> {data.financialForensics.estimatedIncome}</div>
            <div className="text-sm font-bold mb-1">Assets:</div>
            <ul className="text-sm list-disc pl-4 space-y-1">
              {data.financialForensics.assets.map((asset, i) => <li key={i}>{asset}</li>)}
            </ul>
          </div>
          <div>
            <h2 className="text-xl font-bold border-b border-gray-300 pb-2 mb-4">Digital Footprint</h2>
            <div className="text-sm font-bold mb-1">Platforms:</div>
            <div className="text-sm mb-3">{data.digitalFootprint.platforms.join(', ')}</div>
            <div className="text-sm font-bold mb-1 text-red-700">Vulnerabilities:</div>
            <ul className="text-sm list-disc pl-4 space-y-1 text-red-700">
              {data.digitalFootprint.vulnerabilities.map((vuln, i) => <li key={i}>{vuln}</li>)}
            </ul>
          </div>
        </div>

        <div className="mb-8 print-break-inside-avoid">
          <h2 className="text-xl font-bold border-b border-gray-300 pb-2 mb-4">Neural Inference</h2>
          <div className="grid grid-cols-3 gap-6 text-sm">
            <div>
              <strong className="block mb-1">Core Motivations:</strong>
              {data.neuralInference.coreMotivations}
            </div>
            <div>
              <strong className="block mb-1">Future Vectors:</strong>
              {data.neuralInference.predictedFutureVectors}
            </div>
            <div>
              <strong className="block mb-1">Shadow Connections:</strong>
              {data.neuralInference.shadowConnections}
            </div>
          </div>
        </div>

        <div className="mb-8 print-break-before">
          <h2 className="text-xl font-bold border-b border-gray-300 pb-2 mb-4">Timeline</h2>
          <div className="space-y-4">
            {data.timeline.map((event, i) => (
              <div key={i} className="flex gap-4 text-sm print-break-inside-avoid">
                <div className="w-24 font-bold shrink-0">{event.date}</div>
                <div>
                  <div className="font-medium">{event.event}</div>
                  <div className="text-xs text-gray-500">Source: {event.source}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="mb-8 print-break-inside-avoid">
          <h2 className="text-xl font-bold border-b border-gray-300 pb-2 mb-4">Network Topology</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {data.network.map((node, i) => (
              <div key={i} className="border border-gray-300 p-3 text-sm">
                <div className="font-bold break-words">{node.name}</div>
                <div className="text-xs font-mono text-gray-600 mb-1 break-words">{node.relation}</div>
                {node.notes && <div className="text-xs">{node.notes}</div>}
              </div>
            ))}
          </div>
        </div>

        <div className="print-break-before mb-8">
          <h2 className="text-xl font-bold border-b border-gray-300 pb-2 mb-4">Claims and sources</h2>
          <div className="space-y-6">
            {data.evidence.map((item, i) => (
              <div key={i} className="text-sm print-break-inside-avoid">
                <div className="font-medium mb-2 flex gap-2">
                  <span>•</span> {item.fact}
                </div>
                {item.sources && item.sources.length > 0 && (
                  <ul className="pl-6 space-y-1 text-xs text-gray-600">
                    {item.sources.map((src, j) => (
                      <li key={j} className="break-all">
                        <a href={src.url} className="text-blue-600 underline">{src.title}</a> - {src.url}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>

        {data.experts && data.experts.length > 0 && (
          <div className="print-break-before mb-8">
            <h2 className="text-xl font-bold border-b border-gray-300 pb-2 mb-6">Expert Syndicate Commentary</h2>
            <div className="space-y-8">
              {data.experts.map((expert, i) => (
                <div key={expert.expertId || `${expert.expertName}-${expert.domain}-${i}`} className="print-break-inside-avoid border border-gray-200 rounded-lg p-6 bg-gray-50">
                  <div className="flex justify-between items-end mb-4 border-b border-gray-200 pb-4">
                    <h3 className="text-2xl font-semibold [letter-spacing:var(--ge-display-tracking)]">{expert.expertName}</h3>
                    <div className="text-xs font-bold text-indigo-700 bg-indigo-100 px-2 py-1 rounded">
                      {expert.domain}
                    </div>
                  </div>
                  
                  <div className="mb-6">
                    <h4 className="text-xs font-bold text-gray-500 mb-2">Executive Briefing</h4>
                    <p className="text-sm italic text-gray-700 py-1">
                      "{expert.briefing}"
                    </p>
                  </div>
                  
                  <div>
                    <h4 className="text-xs font-bold text-gray-500 mb-3">Key Findings</h4>
                    <ul className="space-y-2">
                      {expert.keyPoints.map((point, j) => (
                        <li key={j} className="text-sm flex items-start gap-2">
                          <span className="text-indigo-500 mt-0.5">•</span>
                          <span>{point}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
