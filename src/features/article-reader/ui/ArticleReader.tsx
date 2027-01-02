import { abortable } from '../../../utils/abortable';
import {protectArticles} from '../../global-feed/runtime/protectArticle';
import {useReaderExpiry} from './useReaderExpiry';
import ReaderReadOnly from './ReaderReadOnly';
import {readerLaunchMode,readerLaunchKey,checkedReaderLaunch,readerAddress,exactReaderReference,readerOwnerBinding} from '../runtime/readerLaunchIdentity';
import {listenForMemoryChanges,invalidatedSources,isSeenMedia,isReaderSourceKept} from '../../unified-memory/runtime/worldMemoryInvalidation';
import { isPublisherChromeText, readerDuration } from '../contracts/readerTextQuality';
import {publicationContextRange} from '../../../shared/publicationContextRange';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { lazy } from '../../../platform/lazyView';
// Loaded after the first paint (18 Dec 2026): the run card shows only while an analysis runs.
const TaskRunCard = lazy(() => import('../../ask-ai/ui/research/TaskRunCard'));
// The scope matcher and editor stay out of the Reader's initial route budget.
const InvestigationPin=lazy(()=>import('../../investigations/ui/InvestigationPin'));
const InvestigationScopeBadge=lazy(()=>import('../../investigations/ui/InvestigationLensBar').then(module=>({default:module.InvestigationScopeBadge})));
import WindowBase from '../../../components/ui/WindowBase';
import ReaderArticleBody from './ReaderArticleBody';
const ReaderFeedImage = lazy(() => import('./ReaderFeedImage'));
import ReaderArticleGuide from './ReaderArticleGuide';
const ReaderAnalysisView = lazy(() => import('./ReaderAnalysisView'));
import { createAnalysisTextBuffer } from '../runtime/analysisTextBuffer';
import {readerModelStatus} from '../runtime/analysisModelLabel';
import { useAppStore } from '../../../store/useAppStore';
import { useNewsStore } from '../../../store/useNewsStore';
import { useTimeStore } from '../../../store/useTimeStore';
import PublisherMark from '../../global-feed/ui/PublisherMark';
import ReaderRevisionNotice from './ReaderRevisionNotice';
import { PublisherAccessLink } from './PublisherAccess';
import { scheduleOwnedIdleTask } from '../../../utils/ownedIdleTask';
import { Printer, ExternalLink, ShieldAlert, X, Check, PanelRightClose, PanelRightOpen, Languages, Newspaper, RefreshCw, Settings2, Sparkles } from 'lucide-react';
import { readerAnalysisPreferences, readerAnalysisRoute } from '../../../shared/readerAnalysis';
import { ReaderNext, ReaderPlaceBar, useReaderPlace } from './ReaderPlace';
import { useStoryState } from './useStoryState';
import './ArticleReader.css';
import type {Article} from '../../../store/useNewsStore';
import {resolveNewsReferences} from '../../../shared/newsReferences';
const loadSourceAssessment=()=>import('../../global-feed/ui/SourceAssessment');
const loadReaderCoverage=()=>import('./ReaderCoverage');
const SourceAssessment=lazy(loadSourceAssessment);
const ReaderCoverage=lazy(loadReaderCoverage);
const ReaderSourceActions=lazy(()=>import('./ReaderSourceActions'));
import '../../global-feed/ui/newsWorkspace.css';
const ModelThinkingPanel = lazy(() => import('../../../components/ai/ModelThinkingPanel'));
import { Type } from '../../../shared/aiSchemaTypes';
import { configuredAIModelRoute, DEEPSEEK_V4_FLASH_ROUTE } from '../../../platform/ai/runtime/aiModelRoutes';
import { hasServerAIProvider } from '../../../platform/ai/runtime/aiAvailability';
import {deferredResearchFeature} from '../../ask-ai/ui/research/DeferredResearchFeature';
import { normalizeReaderIntelKey } from '../runtime/readerIntelKey';
const ReaderIntelPanel=deferredResearchFeature<React.ComponentProps<typeof import('../../../components/modals/ReaderIntelPanel').default>>(()=>import('../../../components/modals/ReaderIntelPanel'),'Reader Intel');
import { normalizeReaderSourceUrl } from '../../../utils/readerSourceUrl';
import { getReaderBundle, peekReaderBundle, readerBundleFromPage } from '../../../utils/readerPrefetch';
import PublisherPage, { canShowPublisherPage, type PublisherPageHandle, type ShownPage } from './PublisherPage';
import { sanitizeReaderHtml } from '../../../utils/sanitizeHtml';
import { stableHash } from '../../../utils/stableHash';
import type { KnowledgeExtractionPacket } from '../../../types/readerKnowledge';
import { languageWord } from '../../../shared/languageWord';

import type { ParsedArticle, SourceFrameSnapshot, ReaderVideoMedia, ReaderMediaPacket } from '../contracts/readerArticle';
import { normalizeReaderByline,withoutSiteName } from '../contracts/readerByline';
import { useReaderFocus } from './useReaderFocus';
import { RelatedMemory } from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import { useRunningWork } from '../../../platform/sessions/runningWork';
import { modelName } from '../../../shared/modelName';

/** Records opened from Unified Memory carry the stored publisher slug (help-net-security, wtov, motogp-com);
 * the Reader shows and sends the publisher's name. Names that are not slugs pass through unchanged. */
function readerSourceName(value: unknown) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!/^[a-z0-9]+(-[a-z0-9]+)+$|^[wk][a-z]{2,3}$/.test(v)) return typeof value === 'string' ? value : v;
  if (/^[wk][a-z]{2,3}$/.test(v)) return v.toUpperCase();
  const domain = v.match(/^(.+)-(com|org|net)$/);
  return domain ? domain[1] + '.' + domain[2] : v.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

/** "Dec 21, 2026", as in the feed. A date without a time is that day everywhere. */
function readerDate(value: unknown) {
  const at = typeof value === 'string' || typeof value === 'number' ? new Date(value) : null;
  return at && Number.isFinite(at.getTime()) ? at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', ...(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? { timeZone: 'UTC' } : {}) }) : 'No date';
}

type ReaderTranslationPacket = {
  id: string;
  sourceLanguage: string;
  targetLanguage: string;
  title?: string;
  contentSnippet?: string;
  content?: string;
  provider?: string;
  translatedAt?: string;
  error?: string;
};

type ReaderViewMode = 'parsed' | 'iframe' | 'video';
const READER_SOURCE_FRAME_TIMEOUT_MS = 12_000;
const READER_AI_TIMEOUT_MS = 180_000;
const READER_AI_INPUT_MAX_CHARS = 10_000;
const MIN_READER_TEXT_CHARS = 180;
const SNIPPET_FAST_PATH_MIN_CHARS = 200;

function readerWordCount(value: unknown) {
  return String(value || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function shouldSkipReaderAi(parsedData: ParsedArticle, frameData: SourceFrameSnapshot | null, readerBlocked: boolean) {
  if (readerBlocked) return true;
  const analysisWordCount = readerWordCount(
    parsedData.content || frameData?.text || '',
  );
  if (analysisWordCount < 100) return true;
  if (parsedData.extractionMethod === 'feed-snippet') return false;
  return /fallback|unresolved|client-fallback|app-shell/i.test(parsedData.extractionMethod || '');
}

async function fetchWithReaderTimeout(input: RequestInfo | URL, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const parentSignal = init.signal;
  const abortFromParent = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) abortFromParent();
  else parentSignal?.addEventListener('abort', abortFromParent, { once: true });
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
    parentSignal?.removeEventListener('abort', abortFromParent);
  }
}

function escapeReaderHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function textFromReaderHtml(html: string) {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
}

function hasMeaningfulReaderText(value?: string | null, minimum = MIN_READER_TEXT_CHARS) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  const alphaNumeric = text.replace(/[^a-z0-9]/gi, '');
  return text.length >= minimum && alphaNumeric.length >= Math.max(60, Math.floor(minimum * 0.45));
}

function isSourceFrameUsable(frameData: SourceFrameSnapshot | null) {
  if (!frameData?.html) return false;
  if (hasMeaningfulReaderText(frameData.text)) return true;
  return hasMeaningfulReaderText(textFromReaderHtml(frameData.html));
}

function buildReaderFallbackHtml(article: ParsedArticle, reason?: string) {
  const fallbackBody = article.htmlContent || `<p>${escapeReaderHtml(article.content || article.excerpt || 'The secure reader only received a thin article preview from this source.')}</p>`;
  const note = reason
    ? `<div class="mb-4 rounded-xl border border-amber-400/20 bg-amber-400/10 p-3 text-sm text-amber-100"><strong>Reader recovery:</strong> ${escapeReaderHtml(reason)}</div>`
    : '';
  return `${note}${fallbackBody}`;
}

function readerPlainTextToHtml(value: string) {
  const safe = escapeReaderHtml(value || '');
  return `<p>${safe
    .replace(/\n{2,}/g, '</p><p>')
    .replace(/\n/g, '<br />')}</p>`;
}

function prepareSecureIframeHtml(html: string): string {
  if (!html) return '';
  let processed = html.trim();

  if (!/<meta[^>]*referrer/i.test(processed)) {
    const metaTag = '<meta name="referrer" content="no-referrer">';
    if (/<head[^>]*>/i.test(processed)) {
      processed = processed.replace(/<head[^>]*>/i, `$&${metaTag}`);
    } else {
      processed = `${metaTag}${processed}`;
    }
  }

  processed = processed.replace(/<img\b([^>]*)>/gi, (_, attrs: string) => {
    const cleanAttrs = attrs
      .replace(/\s+crossorigin(?:=(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '')
      .replace(/\s+referrerpolicy(?:=(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '');
    return `<img ${cleanAttrs.trim()} referrerpolicy="no-referrer" decoding="async">`;
  });

  return processed;
}

function SecureSourceIframe({
  html,
  title,
  fallbackLabel,
}: {
  html: string;
  title: string;
  fallbackLabel: string;
}) {
  const [frameFailed, setFrameFailed] = useState(false);
  const [frameBlank, setFrameBlank] = useState(false);
  const safeHtml = useMemo(() => (typeof html === 'string' ? prepareSecureIframeHtml(html) : ''), [html]);

  useEffect(() => {
    setFrameFailed(false);
    setFrameBlank(false);
  }, [safeHtml]);

  // Keep in sync with the server-side snapshot cap (1.4M chars) so valid snapshots are not rejected client-side.
  if (!safeHtml || frameFailed || frameBlank || safeHtml.length > 1_400_000) {
    return (
      <div className="ge-start">
        <h2>The page cannot be shown here</h2>
        <p>{fallbackLabel}</p>
      </div>
    );
  }

  return (
    <iframe
      srcDoc={safeHtml}
      className="w-full flex-1 rounded-xl border border-(--ge-hair) bg-white min-h-[420px]"
      referrerPolicy="no-referrer"
      sandbox="allow-popups allow-same-origin"
      title={title}
      onError={() => setFrameFailed(true)}
      onLoad={(event) => {
        const doc = event.currentTarget.contentDocument;
        const text = (doc?.body?.innerText || doc?.body?.textContent || '').replace(/\s+/g, ' ').trim();
        if (!hasMeaningfulReaderText(text, 80) && !hasMeaningfulReaderText(textFromReaderHtml(safeHtml), 80)) {
          setFrameBlank(true);
        }
      }}
    />
  );
}

function getReaderVideoUrl(video?: ReaderVideoMedia | null) {
  return String(video?.embedUrl || video?.url || '').trim();
}

function isValidReaderMediaUrl(value?: string | null) {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function collectReaderVideos(...sources: any[]): ReaderVideoMedia[] {
  const videos: ReaderVideoMedia[] = [];
  const seen = new Set<string>();

  const ingest = (candidate: any) => {
    if (!candidate || typeof candidate !== 'object') return;
    const url = getReaderVideoUrl(candidate);
    if (!isValidReaderMediaUrl(url)) return;
    const kind: ReaderVideoMedia['kind'] = ['direct', 'iframe', 'source'].includes(candidate.kind) ? candidate.kind : 'source';
    const key = `${kind}:${url}`;
    if (seen.has(key)) return;
    seen.add(key);
    videos.push({
      kind,
      url: String(candidate.url || url),
      embedUrl: candidate.embedUrl,
      contentType: candidate.contentType,
      poster: isValidReaderMediaUrl(candidate.poster) ? candidate.poster : undefined,
      title: candidate.title,
      provider: candidate.provider,
      duration: candidate.duration,
      width: Number.isFinite(Number(candidate.width)) ? Number(candidate.width) : undefined,
      height: Number.isFinite(Number(candidate.height)) ? Number(candidate.height) : undefined,
      source: candidate.source || 'reader-media',
    });
  };

  sources.forEach((source) => {
    if (!source) return;
    const mediaVideos = Array.isArray(source?.media?.videos) ? source.media.videos : [];
    const directVideos = Array.isArray(source?.videos) ? source.videos : [];
    [...mediaVideos, ...directVideos].forEach(ingest);
  });

  return videos;
}

function hasPlayableReaderVideo(videos: ReaderVideoMedia[]) {
  return videos.some((video) => (video.kind === 'iframe' && isValidReaderMediaUrl(video.embedUrl || video.url)) || video.kind === 'direct');
}

function shouldPreferVideoMode(modalData: any, videos: ReaderVideoMedia[]) {
  if (!hasPlayableReaderVideo(videos)) return false;
  const url = String(modalData?.link || modalData?.url || modalData?.href || '');
  const contentType = String(modalData?.contentType || modalData?.sourceType || modalData?.category || '');
  return /\/video(?:s)?\//i.test(url) || /\bvideo\b/i.test(contentType) || Boolean(modalData?.hasVideo || modalData?.videoUrl);
}

function ReaderVideoPlayer({
  videos,
  title,
  sourceUrl,
}: {
  videos: ReaderVideoMedia[];
  title: string;
  sourceUrl?: string;
}) {
  const [activeIndex, setActiveIndex] = useState(0), [silentUrl, setSilentUrl] = useState('');
  const videoSignature = videos.map((video) => getReaderVideoUrl(video)).join('|');

  useEffect(() => {
    setActiveIndex(0);
  }, [videoSignature]);

  if (!videos.length) {
    return (
      <div className="ge-start">
        <h2>The page names no video that plays here</h2>
        {sourceUrl && <div className="ge-start-actions"><a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="ge-btn">Open the publisher’s page<ExternalLink aria-hidden="true" /></a></div>}
      </div>
    );
  }

  const activeVideo = videos[Math.min(activeIndex, videos.length - 1)];
  const iframeSrc = activeVideo.kind === 'iframe' ? activeVideo.embedUrl || activeVideo.url : '';
  // A file that does not load is not left as a black frame: its page is offered instead (22 Dec 2026).
  const directSrc = activeVideo.kind === 'direct' && activeVideo.url !== silentUrl ? activeVideo.url : '';
  const sourceHref = activeVideo.url || sourceUrl || '#';

  return (
    <div className="reader-video">
      {videos.length > 1 && <div className="ge-tabs" role="group" aria-label="Videos">
        {videos.map((video, index) => <button key={`${getReaderVideoUrl(video)}-${index}`} type="button" className="ge-tab" aria-pressed={activeIndex === index} onClick={() => setActiveIndex(index)}>Video {index + 1}</button>)}
      </div>}
      <div className="reader-video-frame" style={!iframeSrc && !directSrc && activeVideo.poster ? { backgroundImage: `linear-gradient(rgba(2,6,23,0.6), rgba(2,6,23,0.86)), url(${JSON.stringify(activeVideo.poster)})` } : undefined}>
        {iframeSrc ? (
          <iframe
            src={iframeSrc}
            title={activeVideo.title || title || 'News video player'}
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen; web-share"
            allowFullScreen
          />
        ) : directSrc ? (
          <video key={directSrc} controls playsInline preload="metadata" poster={activeVideo.poster}>
            <source src={directSrc} onError={() => setSilentUrl(directSrc)} type={activeVideo.contentType && /^video\//i.test(activeVideo.contentType) ? activeVideo.contentType : undefined} />
          </video>
        ) : <p>This video plays only on the publisher’s page.</p>}
      </div>
      <p className="reader-video-line">
        <span>{[activeVideo.provider || activeVideo.source, activeVideo.duration ? readerDuration(String(activeVideo.duration)) : ''].filter(Boolean).join(' · ')}</span>
        <a href={sourceHref} target="_blank" rel="noopener noreferrer" className="ge-btn ge-btn-small"><ExternalLink aria-hidden="true" />Open the publisher’s page</a>
      </p>
    </div>
  );
}

interface AIAnalysis {
  analysisDepth?: 'full'|'extraction';
  execution?: {effort?:string};
  entityProjectionError?: string;
  memoryRetention?: import('../../../shared/researchMemory').ResearchMemoryReceipt;
  strategicImpact: string[];
  entityRadar: {
    name: string;
    type: 'person' | 'organization' | 'location' | 'concept';
    description: string;
  }[];
  chronology: {
    time: string;
    event: string;
  }[];
  threatMatrix: {
    riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | 'UNKNOWN';
    primaryVector: string;
    secondaryRisks: string[];
    mitigation: string;
  };
  knowledge: KnowledgeExtractionPacket;
}

const RETAINED_TEXT_NOTE = 'The publisher could not be reached, so this view shows the text saved in Unified Memory. It may cover only part of the publication.';

export default function ReaderModal({windowId}:{windowId:string}) {
  const data=useAppStore(state=>state.windows.find(item=>item.id===windowId)?.data);
  const mode=readerLaunchMode(data),key=readerLaunchKey(data);
  const [resolved,setResolved]=useState<{key:string;data?:Record<string,unknown>;error?:string;source?:{id:string;expiresAt:string|null}}>({key:''});
  const [attempt,setAttempt]=useState(0),owner=useRef<AbortController|null>(null);
  const resolvedRef=useRef(resolved);resolvedRef.current=resolved;
  useReaderExpiry(resolved.key===key?resolved.source?.expiresAt:null,()=>{
    owner.current?.abort();
    setResolved({key,error:'Access to this article has expired. Review the source in Unified Files.'});
  });
  // Loaded ahead, so switching Reader tabs does not wait on a chunk.
  useEffect(()=>scheduleOwnedIdleTask(()=>{void loadSourceAssessment().catch(()=>undefined);void loadReaderCoverage().catch(()=>undefined);void TaskRunCard.preload();void ReaderAnalysisView.preload();},300,1_000),[]);
  useEffect(()=>{
    if(mode.kind!=='exact'||mode.readOnly)return;
    const recheck=(hide=true)=>{
      owner.current?.abort();const c=new AbortController();owner.current=c;if(hide||!resolvedRef.current.data)setResolved({key});
      void resolveNewsReferences([mode.reference],'article-reader',c.signal,undefined,mode.sourceId?true:undefined).then(items=>{
        if(c.signal.aborted||owner.current!==c)return;
        const current=useAppStore.getState().windows.find(item=>item.id===windowId)?.data;
        if(readerLaunchKey(current)!==key)return;
        const launch=checkedReaderLaunch(current,items[0]);
        if(!launch)throw Error('The selected article identity or address changed. Reopen its exact record.');
        const previous=resolvedRef.current;
        const source=items[0].readerSource;
        if(hide||!previous.data||previous.key!==key||readerLaunchKey(previous.data)!==readerLaunchKey(launch))setResolved({key,data:launch,source});
        else if(previous.source?.expiresAt!==source?.expiresAt||previous.source?.id!==source?.id)setResolved({...previous,source});
      }).catch(reason=>{if(!c.signal.aborted&&owner.current===c)setResolved({key,error:reason instanceof Error?reason.message:'The saved article could not be checked.'});});
    };
    let timer:ReturnType<typeof setTimeout>|undefined,hide=false;
    const invalidate=(event:Event)=>{
      if(isSeenMedia(event))return;
      const ids=invalidatedSources(event);
      const bound=mode.sourceId||(resolvedRef.current.key===key&&resolvedRef.current.source?.id);
      if(ids&&bound&&!ids.includes(bound))return;
      if(ids&&!bound&&!ids.some(id=>id.startsWith('wm_news_')))return;
      // A publisher text save also notifies other windows. Re-resolve
      // silently so the open Send picker keeps its passage and keyboard focus.
      hide=hide||(!isReaderSourceKept(event)&&(!ids||!!bound||(event as CustomEvent).detail?.kind==='policy'));
      if(timer!==undefined)return;
      timer=setTimeout(()=>{timer=undefined;const retire=hide;hide=false;recheck(retire);},120);
    };
    recheck();
    const release=listenForMemoryChanges();window.addEventListener('world-memory:invalidated',invalidate);
    return()=>{if(timer!==undefined)clearTimeout(timer);owner.current?.abort();release();window.removeEventListener('world-memory:invalidated',invalidate);};
  },[key,attempt,windowId]);
  if(!data)return null;
  if(mode.kind==='retained'||mode.kind==='retained-source'||mode.kind==='unbound'||mode.kind==='exact'&&mode.readOnly)
    return <ReaderReadOnly key={key} windowId={windowId} data={data} mode={mode}/>;
  if(mode.kind==='exact'){
    if(resolved.key===key&&resolved.data)return <ReaderArticle key={key} windowId={windowId} checkedData={resolved.data}/>;
    const error=resolved.key===key?resolved.error:'';
    return <WindowBase windowId={windowId}><div className="p-8 text-(--ge-ink-2)" role={error?'alert':'status'}>{error||'Checking the saved article…'}
      {error&&<div className="flex gap-3 flex-wrap mt-3"><button type="button" className="ge-btn" onClick={()=>setAttempt(value=>value+1)}>Check again</button>
      <button type="button" className="ge-btn" onClick={()=>useAppStore.getState().openWindow('files','Unified Files',mode.objectId?{objectId:mode.objectId}:{})}>Open Unified Files</button>
      {mode.url&&<a className="ge-btn" href={mode.url} target="_blank" rel="noopener noreferrer">Open publisher page</a>}</div>}</div></WindowBase>;
  }
  if(mode.kind==='private'&&data.sourceType!=='email'||mode.kind==='invalid')
    return <WindowBase windowId={windowId}><div className="p-8 text-(--ge-ink-2)" role="alert">This source has no confirmed public Reader identity. Open it from its owning feature or Unified Files.
      {mode.kind==='invalid'&&readerAddress(data.link||data.url)&&<a className="ge-btn ml-3" href={readerAddress(data.link||data.url)!} target="_blank" rel="noopener noreferrer">Open publisher page</a>}
      <button type="button" className="ge-btn ml-3" onClick={()=>useAppStore.getState().openWindow('files','Unified Files')}>Unified Files</button></div></WindowBase>;
  return <ReaderArticle key={key} windowId={windowId}/>;
}
const getFallbackContent = (modalData: any) =>
  [
    modalData.contentSnippet,
    modalData.description,
    modalData.summary,
    modalData.excerpt,
    modalData.tacticalContext,
  ]
    .filter((item) => typeof item === 'string' && item.trim().length > 0 && !isPublisherChromeText(item))
    .map((item) => item.trim())
    .join('\n\n');

const getModalArticleUrl = (modalData: any) =>
  normalizeReaderSourceUrl(
    modalData?.link || modalData?.url || modalData?.href,
    modalData?.sourceUrl,
  );

const buildLocalFallbackArticle = (modalData: any, fallbackReason?: string): ParsedArticle => {
  const fallbackContent = getFallbackContent(modalData);
  const content = fallbackContent || 'No preview text was supplied. Use the source button to open the publisher page.';
  // A Library handoff carries the text retained in Unified Memory, not a feed preview (F-100).
  const reason = fallbackContent && modalData?.snippetOrigin === 'unified-memory' ? RETAINED_TEXT_NOTE : fallbackReason;
  const note = reason
    ? `<div class="mb-4 rounded-xl border border-amber-400/20 bg-amber-400/10 p-3 text-sm text-amber-100"><strong>Reader note:</strong> ${escapeReaderHtml(reason)}</div>`
    : '';
  const safeContent = escapeReaderHtml(content);
  return {
    title: modalData.title || 'Article Content Preview',
    content,
    htmlContent: `${note}<p>${safeContent
      .replace(/\n{2,}/g, '</p><p>')
      .replace(/\n/g, '<br />')}</p>`,
    excerpt: fallbackContent.slice(0, 320),
    byline: modalData.source || 'External Source',
    siteName: modalData.source || 'External Source',
    length: content.length,
    extractionMethod: 'client-fallback',
  };
};

/** One story of the reader: its address, or its own number or title. */
const storyKey = (data: any) => data ? readerLaunchKey(data)+':'+(getModalArticleUrl(data)||String(data.id||data.title||'')) : '';
/** What a story can show before anything is asked: the publisher's text when it was read ahead, else the feed's words. */
const firstStoryArticle = (data: any): ParsedArticle | null => {
  if (!data || data.savedReaderRecord) return null;
  if(readerLaunchMode(data).kind==='exact')return buildLocalFallbackArticle(data);
  if (data.preParsed && data.article && !isPublisherChromeText(data.article.content)) return data.article as ParsedArticle;
  const url = getModalArticleUrl(data), ahead = url ? peekReaderBundle({ url }) : null, parsed = ahead?.parsed as ParsedArticle | undefined;
  if (parsed && !ahead?.blocked && !isPublisherChromeText(parsed.content) && !/fallback|feed-snippet/i.test(parsed.extractionMethod || '')) return parsed;
  return { ...buildLocalFallbackArticle(data), ...(getFallbackContent(data).length > SNIPPET_FAST_PATH_MIN_CHARS ? { extractionMethod: 'feed-snippet' } : {}) };
};

function ReaderArticle({ windowId,checkedData }: { windowId: string;checkedData?:Record<string,unknown> }) {
  const rawWindow = useAppStore(state => state.windows.find(w => w.id === windowId));
  const windowState=rawWindow&&checkedData?{...rawWindow,data:checkedData as any}:rawWindow;
  const closeWindow = useAppStore((state) => state.closeWindow);
  const articleCache = useNewsStore((state) => state.articleCache);
  const cacheArticle = useNewsStore((state) => state.cacheArticle);
  const showNativeReasoning = useAppStore((state) => state.settings.showNativeReasoning !== false);
  // Public source analysis is an explicit native Reader Intel action. Legacy
  // restricted email handling and saved result provenance stay independent.
  const nativeReaderAnalysis=windowState?.data?.sourceType!=='email';
  const readerConfiguredRoute=useAppStore(state=>configuredAIModelRoute(state.settings,'flash'));

  const story = storyKey(windowState?.data);
  // The text this story can show at once: the publisher's text when it was read ahead, else what the feed brought.
  const firstArticle = useMemo(() => firstStoryArticle(windowState?.data), [story]); // eslint-disable-line react-hooks/exhaustive-deps
  const [article, setArticle] = useStoryState<ParsedArticle | null>(story, firstArticle);
  const [analysis, setAnalysis] = useStoryState<AIAnalysis | null>(story, null);
  const [analysisError, setAnalysisError] = useStoryState<string | null>(story, null);
  const [analysisLoading, setAnalysisLoading] = useState(true);
  const [analysisStage, setAnalysisStage] = useState('Preparing the article');
  const [analysisAttemptedRoute,setAnalysisAttemptedRoute]=useState<string|null>(null);
  const [analysisThinking, setAnalysisThinking] = useState('');
  const [loading, setLoading] = useState(true);
  const [checkingPublisher, setCheckingPublisher] = useState(true);
  const [readerRetry, setReaderRetry] = useState<{ data: unknown; attempt: number }>({ data: null, attempt: 0 });
  const [error, setError] = useStoryState<string | null>(story, null);
  const [savedExpiry,setSavedExpiry]=useStoryState<string|null>(story,null);
  useReaderExpiry(article?savedExpiry:null,()=>{
    setArticle(null);
    setAnalysis(null);
    setError('Access to this saved analysis has expired. Review the source in Unified Files.');
  });
  const [isIntelCollapsed, setIsIntelCollapsed] = useState(false);
  const [pdf, setPdf] = useState<'' | 'busy' | 'done' | 'failed'>('');
  const [contextTab,setContextTab]=useState<'analysis'|'bias'|'coverage'>('analysis');
  const articleRoot = useRef<HTMLDivElement>(null);
  const publisherPage = useRef<PublisherPageHandle>(null);
  // The story whose Page view shows the publisher's live page, because the app could not copy it.
  const [livePage, setLivePage] = useStoryState(story, false);
  const readerPlace = useReaderPlace(windowId, windowState?.data, articleRoot);
  const summaryOwner = useRef<AbortController | null>(null);
  const [summaryBusy,setSummaryBusy] = useState(false), [summaryError,setSummaryError] = useState('');
  useRunningWork(summaryBusy, { label: 'Article analysis', feature: 'reader', stop: () => summaryOwner.current?.abort(), ended: () => { if (summaryError === 'Analysis cancelled.') return null; const failure = analysisError || (analysis ? '' : summaryError); return failure ? { title: 'An article analysis did not finish', message: article?.title, failed: true } : analysis ? { title: 'The article is analyzed', message: article?.title } : null; } });
  const summaryPreferences = useAppStore(state=>state.settings.readerAnalysis);
  useEffect(()=>{setSummaryBusy(false);setSummaryError('');return()=>{summaryOwner.current?.abort();summaryOwner.current=null;};},[windowState?.data]);
  const [viewMode, setViewMode] = useStoryState<ReaderViewMode>(story, windowState?.data?.sourceType === 'email' ? 'iframe' : 'parsed');
  const [sourceFrame, setSourceFrame] = useStoryState<SourceFrameSnapshot | null>(story, null);
  const latestSummarySource=useRef({article,sourceFrame});latestSummarySource.current={article,sourceFrame};
  const [sourceFrameLoading, setSourceFrameLoading] = useState(false);
  const [readerTranslateEnabled, setReaderTranslateEnabled] = useState(false);
  const [readerTranslationLoading, setReaderTranslationLoading] = useState(false);
  const [readerTranslation, setReaderTranslation] = useStoryState<ReaderTranslationPacket | null>(story, null);
  const [readerTranslationError, setReaderTranslationError] = useState<string | null>(null);
  const [readerTranslationAttempt, setReaderTranslationAttempt] = useState(0);
  const readerTranslationInFlightRef = useRef<string | null>(null);
  const readerTranslationResolvedRef = useRef<string | null>(null);
  const readerTranslationControllerRef = useRef<AbortController | null>(null);

  const retryReaderTranslation = () => {
    readerTranslationInFlightRef.current = null;
    readerTranslationResolvedRef.current = null;
    setReaderTranslation(null);
    setReaderTranslationError(null);
    setReaderTranslationAttempt((attempt) => attempt + 1);
  };

  const queueReaderAnalysisMemory = (
    modalData: any,
    parsedData: ParsedArticle,
    readerAnalysis: AIAnalysis,
    options: { fromCache?: boolean; wordCount?: number } = {},
  ) => {
    // Email only: a private message's analysis keeps the message's own grant in its own source. Articles are kept by
    // the server (the canonical article, or one text record), never by a second client-owned 'wm_reader_' source.
    if (modalData.sourceType !== 'email') return;
    if (readerAnalysis.memoryRetention?.status === 'retained') return;
    const articleUrl = getModalArticleUrl(modalData);
    void Promise.all([
      import('../runtime/readerKnowledgePacket'),
      import('../../unified-memory/runtime/worldMemoryIngestBridge'),
    ]).then(([{buildReaderWorldMemoryPacket},{queueWorldMemoryIngest}])=>{
    const packet = buildReaderWorldMemoryPacket({
      packet: readerAnalysis.knowledge,
      articleTopicSource: {
        title: modalData.originalTitle || modalData.title || '',
        snippet: modalData.originalContentSnippet || modalData.contentSnippet || undefined,
        articleTopics: modalData.articleTopics,
      },
      worldMemoryId: articleUrl ? `wm_reader_${stableHash(articleUrl)}` : undefined,
      // A private message's analysis keeps the message's own grant: never the
      // public/internal default an article gets.
      ...(modalData.sourceType === 'email' ? { sourceApp: 'gmail-secure-reader', sensitivity: 'sensitive' as const } : { sourceApp: 'secure-reader' }),
      policy: modalData.memoryPolicy || modalData.policyEnvelope || modalData.metadata?.policyEnvelope,
      sourceKind: 'feed_item',
      scopeKey: parsedData.siteName || 'article',
      tags: [parsedData.siteName].filter(Boolean),
      assessment: {
        strategicImpact: readerAnalysis.strategicImpact,
        chronology: readerAnalysis.chronology,
        threatMatrix: readerAnalysis.threatMatrix,
      },
      metadata: {
        articleUrl,
        sourceType: modalData.sourceType,
        ...(modalData.connectorEvidence ? {connectorEvidence:modalData.connectorEvidence} : {}),
        ...(modalData.memorySourceId ? {parentSourceIds:[modalData.memorySourceId]} : {}),
        readerAnalysis: true,
        ...(options.fromCache ? { fromCache: true } : {}),
        ...(options.wordCount == null ? {} : { wordCount: options.wordCount }),
      },
    });
      queueWorldMemoryIngest(packet);
    }).catch((ingestError) => {
      console.warn('Reader world-memory ingest failed', ingestError);
    });
  };

  const buildEmbeddedHtmlDocument = (html: string, tone: 'email' | 'article' = 'article') => `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>
          :root { color-scheme: ${tone === 'email' ? 'light' : 'dark'}; }
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            color: ${tone === 'email' ? '#1e293b' : '#cbd5e1'};
            background-color: ${tone === 'email' ? '#ffffff' : '#0b0e14'};
            margin: 0;
            padding: 24px;
            line-height: 1.6;
            word-wrap: break-word;
          }
          a { color: ${tone === 'email' ? '#0284c7' : '#22d3ee'}; text-decoration: none; }
          a:hover { text-decoration: underline; }
          img, video { max-width: 100%; height: auto; }
          table { max-width: 100%; border-collapse: collapse; }
          p, div, span, td, th { max-width: 100%; }
          pre, code { white-space: pre-wrap; }
        </style>
      </head>
      <body>
        ${sanitizeReaderHtml(html)}
      </body>
    </html>
  `;

  const buildEmailSourceFrame = (modalData: any, parsedData: ParsedArticle): SourceFrameSnapshot => ({
    title: parsedData.title,
    url: getModalArticleUrl(modalData),
    html: buildEmbeddedHtmlDocument(parsedData.htmlContent || `<p>${parsedData.content}</p>`, 'email'),
    text: parsedData.content,
    byline: parsedData.byline,
    siteName: parsedData.siteName || 'Gmail',
    fetchedAt: new Date().toISOString(),
    extractionMethod: 'embedded-email-iframe',
    media: parsedData.media,
  });

  const buildTwitterSourceFrame = (modalData: any, parsedData: ParsedArticle): SourceFrameSnapshot => ({
    title: parsedData.title,
    url: getModalArticleUrl(modalData),
    html: buildEmbeddedHtmlDocument(parsedData.htmlContent || `<p>${parsedData.content}</p>`, 'article'),
    text: parsedData.content,
    byline: parsedData.byline,
    siteName: parsedData.siteName || 'X / Twitter',
    fetchedAt: new Date().toISOString(),
    extractionMethod: 'embedded-x-api-v2-frame',
    media: parsedData.media,
  });

  const buildParsedSourceFrame = (modalData: any, parsedData: ParsedArticle): SourceFrameSnapshot => ({
    title: parsedData.title || modalData.title || 'Article',
    url: getModalArticleUrl(modalData),
    html: buildEmbeddedHtmlDocument(parsedData.htmlContent || `<p>${escapeReaderHtml(parsedData.content || parsedData.excerpt || '')}</p>`, 'article'),
    text: parsedData.content || parsedData.excerpt || '',
    byline: parsedData.byline,
    siteName: parsedData.siteName || modalData.source || 'Reader Rescue',
    fetchedAt: new Date().toISOString(),
    extractionMethod: `${parsedData.extractionMethod || 'parsed'}-embedded-frame`,
    media: parsedData.media,
  });

  const fetchSourceFrameSnapshot = async (
    modalData: any,
    parsedData: ParsedArticle,
    signal?: AbortSignal,
  ): Promise<SourceFrameSnapshot | null> => {
    if (modalData.sourceType === 'email') {
      return buildEmailSourceFrame(modalData, parsedData);
    }

    if (modalData.sourceType === 'twitter') {
      return buildTwitterSourceFrame(modalData, parsedData);
    }

    if (/jina-reader-rescue|embedded|structured-api|espn-api/i.test(parsedData.extractionMethod || '')) {
      return buildParsedSourceFrame(modalData, parsedData);
    }

    const articleUrl = getModalArticleUrl(modalData);
    if (!articleUrl) return null;

    const frameRes = await fetchWithReaderTimeout('/api/news/source-frame', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        url: articleUrl,
        fallbackTitle: parsedData.title || modalData.title,
        fallbackContent: getFallbackContent(modalData) || parsedData.excerpt || parsedData.content,
        fallbackOrigin: modalData.snippetOrigin === 'unified-memory' ? 'unified-memory' : undefined,
        source: modalData.source,
        sourceUrl: modalData.sourceUrl || parsedData.sourceUrl,
        sourceType: modalData.sourceType,
        category: modalData.category,
        leagueId: modalData.leagueId,
        apiUrl: modalData.apiUrl,
      }),
    }, READER_SOURCE_FRAME_TIMEOUT_MS);

    if (!frameRes.ok) {
      throw new Error(`Source iframe snapshot failed with HTTP ${frameRes.status}`);
    }

    return frameRes.json();
  };

  const shouldPreferFrameForAnalysis = (parsedData: ParsedArticle, frameData: SourceFrameSnapshot | null) => {
    if (parsedData.diagnostics?.accessRestricted || parsedData.diagnostics?.publisherUnavailable) return false;
    const parsedLength = (parsedData.content || '').trim().length;
    const frameLength = (frameData?.text || '').trim().length;
    const parserFellBack = /fallback|client-fallback/i.test(parsedData.extractionMethod || '');
    return Boolean(isSourceFrameUsable(frameData) && frameLength >= 500 && (parserFellBack || parsedLength < 700 || frameLength > parsedLength * 1.2));
  };

  const buildAnalysisInput = (parsedData: ParsedArticle, frameData: SourceFrameSnapshot | null) => {
    if (shouldPreferFrameForAnalysis(parsedData, frameData)) {
      return {
        title: frameData?.title || parsedData.title,
        content: frameData?.text || parsedData.content,
        sourceNote: `AI analysis source: secure iframe source snapshot (${frameData?.extractionMethod || 'source-frame'}). Treat this as publisher-page visible text and ignore navigation, ads, cookie notices, and unrelated page chrome.`,
      };
    }

    return {
      title: parsedData.title,
      content: parsedData.content,
      sourceNote: `AI analysis source: parsed reader extraction (${parsedData.extractionMethod || 'reader'}).`,
    };
  };

  /** Saved analysis of this exact public text, read from canonical Memory only. The
   * server reuses any provider's committed result with its original attribution; the
   * current selection only names its own cache key. Never starts a model run. Throws
   * when the saved analysis cannot be checked, and resolves null when there is none. */
  const readPreparedAnalysis = async (parsedData: ParsedArticle, frameData: SourceFrameSnapshot | null, url: string, publisher: string, publishedAt: string | undefined, signal: AbortSignal): Promise<AIAnalysis | null> => {
    const input = buildAnalysisInput(parsedData, frameData);
    if (readerWordCount(input.content) < 100) return null;
    const selection = readerAnalysisPreferences(summaryPreferences);
    const lookup = selection.provider === 'codex' ? selection : { ...selection, model: readerAnalysisRoute(selection, useAppStore.getState().settings), effort: 'client' };
    const { cachedReaderSummary } = await import('../runtime/requestReaderSummary');
    return cachedReaderSummary(lookup, { title: input.title, url, publisher, publishedAt, content: input.content,readerOwner:readerOwnerBinding(windowState?.data,url) }, signal);
  };

  const generateRichAnalysis = async (
    parsedData: ParsedArticle,
    frameData: SourceFrameSnapshot | null,
    publishThinking?: (thinking: string) => void,
    parentSignal?: AbortSignal,
    preferredRoute?: string,
    readerOwner?:import('../../../shared/newsHandoff').ReaderOwnerBinding,
  ): Promise<AIAnalysis> => {
    const [{ UnifiedAI: GoogleGenAI }, { streamGenerateContent, parseJsonFromModelText }, {normalizeKnowledgeExtractionPacket,readerKnowledgePromptContract,READER_KNOWLEDGE_RESPONSE_SCHEMA}] = await Promise.all([
      import('../../../platform/ai/runtime/aiProvider'), import('../../../platform/ai/runtime/aiStreamGenerate'),
      import('../runtime/readerKnowledgePacket'),
    ]);
    if (parentSignal?.aborted) throw parentSignal.reason;
    const ai = new GoogleGenAI();
    const modelRoute = preferredRoute || configuredAIModelRoute(useAppStore.getState().settings, 'flash');
    if(!parentSignal?.aborted)setAnalysisAttemptedRoute(modelRoute);
    let executedModelRoute = modelRoute;
    const timeContext = useTimeStore.getState().getTimeContext();
    const analysisInput = buildAnalysisInput(parsedData, frameData);
    const truncatedContent = analysisInput.content.length > READER_AI_INPUT_MAX_CHARS
      ? `${analysisInput.content.slice(0, READER_AI_INPUT_MAX_CHARS)}\n\n[truncated for reader AI latency]`
      : analysisInput.content;
    const prompt = `Analyze the following news article and provide a structured intelligence report. ${timeContext}. For the chronology, extract the ACTUAL DATES (e.g., "March 15, 2026", "Q2 2026") instead of relative terms like "Friday" or "Past Month". ${readerKnowledgePromptContract()}

${analysisInput.sourceNote}

Title: ${analysisInput.title}

Content:
${truncatedContent}

IMPORTANT: You MUST return ONLY a valid JSON object. All property names MUST be double-quoted. Do not include trailing commas. Use the following structure:
{
  "strategicImpact": ["point 1", "point 2"],
  "entityRadar": [{ "name": "Entity Name", "type": "person|organization|location|concept", "description": "brief description" }],
  "chronology": [{ "time": "Actual Date", "event": "event description" }],
  "threatMatrix": { "riskLevel": "LOW|MEDIUM|HIGH|CRITICAL", "primaryVector": "vector", "secondaryRisks": ["risk 1"], "mitigation": "mitigation strategy" },
  "knowledge": { "synopsis": "dense factual synthesis", "classifiers": [], "entities": [], "events": [], "connections": [], "causalLinks": [], "evidence": [], "uncertainties": [] }
}`;
    const config = {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          strategicImpact: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '3-5 detailed bullet points explaining the strategic implications and second-order consequences.',
          },
          entityRadar: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                type: { type: Type.STRING, enum: ['person', 'organization', 'location', 'concept'] },
                description: { type: Type.STRING, description: "Brief description of the entity's role in the article." },
              },
              required: ['name', 'type', 'description'],
            },
            description: 'Key entities mentioned in the article and their operational relevance.',
          },
          chronology: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                time: {
                  type: Type.STRING,
                  description: "Specific actual date or timeframe, e.g., 'March 15, 2026', 'October 2025'. Do NOT use relative terms like 'Past Year' or 'Upcoming'.",
                },
                event: { type: Type.STRING },
              },
              required: ['time', 'event'],
            },
            description: 'Timeline of events described in the article.',
          },
          threatMatrix: {
            type: Type.OBJECT,
            properties: {
              riskLevel: { type: Type.STRING, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
              primaryVector: { type: Type.STRING },
              secondaryRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
              mitigation: { type: Type.STRING },
            },
            required: ['riskLevel', 'primaryVector', 'secondaryRisks', 'mitigation'],
          },
          knowledge: READER_KNOWLEDGE_RESPONSE_SCHEMA,
        },
        required: ['strategicImpact', 'entityRadar', 'chronology', 'threatMatrix', 'knowledge'],
      },
    };
    const controller = new AbortController();
    const abortFromParent = () => controller.abort(parentSignal?.reason);
    if (parentSignal?.aborted) abortFromParent();
    else parentSignal?.addEventListener('abort', abortFromParent, { once: true });
    const timeoutId = window.setTimeout(() => controller.abort(), READER_AI_TIMEOUT_MS);
    const thinkingBuffer = createAnalysisTextBuffer(value => {
      if (!controller.signal.aborted) publishThinking?.(value);
    });
    const onThinking = (value: string) => thinkingBuffer.update(value);
    try {
      const generate = (route: string) => streamGenerateContent(ai, {
        model: route,
        signal: controller.signal,
        timeoutMs: READER_AI_TIMEOUT_MS,
        latencyMode: 'fast',
        contents: prompt,
        ...(readerOwner?{readerOwner}:{}),
        config: { ...config, temperature: 0.2 },
      }, {
        onThinking: (thinking) => onThinking?.(thinking),
      });
      let generated: Awaited<ReturnType<typeof generate>>;
      try {
        generated = await generate(modelRoute);
      } catch (primaryError: any) {
        if (controller.signal.aborted || parentSignal?.aborted || primaryError?.name === 'AbortError' || primaryError?.code === 'ABORT') {
          throw primaryError;
        }
        let effectiveError = primaryError;
        const providerStreamDropped = !controller.signal.aborted
          && /(?:bodystreambuffer|stream|socket|network|aborted)/i.test(primaryError instanceof Error ? primaryError.message : String(primaryError));
        if (providerStreamDropped) {
          onThinking?.('The connection stopped. Trying the analysis once more.');
          try {
            generated = await generate(modelRoute);
            effectiveError = null;
          } catch (retryError) {
            effectiveError = retryError;
          }
        }
        if (!effectiveError) {
          // The same-route retry completed successfully.
        } else {
          const canUseOpenRouterFallback = !preferredRoute && modelRoute.startsWith('gemini:')
            && !controller.signal.aborted
            && await hasServerAIProvider('openrouter');
          if (!canUseOpenRouterFallback) throw effectiveError;
          executedModelRoute = DEEPSEEK_V4_FLASH_ROUTE;
          if(!controller.signal.aborted)setAnalysisAttemptedRoute(executedModelRoute);
          onThinking?.('Gemini does not answer now. OpenRouter continues the analysis.');
          generated = await generate(executedModelRoute);
        }
      }
      const { text } = generated;

      const parsed = parseJsonFromModelText(text) as Omit<AIAnalysis, 'knowledge'> & { knowledge?: unknown };
      const modalSource = windowState?.data as any;
      return {
        ...parsed,
        knowledge: normalizeKnowledgeExtractionPacket(parsed.knowledge, {
          kind: 'article',
          title: analysisInput.title,
          content: analysisInput.content,
          url: getModalArticleUrl(modalSource) || parsedData.sourceUrl || frameData?.url,
          publisher: parsedData.siteName || frameData?.siteName,
          publishedAt: modalSource?.pubDate,
          modelRoute: executedModelRoute,
        }),
      };
    } finally {
      thinkingBuffer.close(!controller.signal.aborted);
      window.clearTimeout(timeoutId);
      parentSignal?.removeEventListener('abort', abortFromParent);
    }
  };

  useEffect(() => {
    if (!windowState || !windowState.data) return;

    let isMounted = true;
    const lifecycleController = new AbortController();
    const modalData = windowState.data;
    if(modalData.sourceType!=='email' && modalData.sourceType!=='twitter')
      protectArticles([{articleId:modalData.canonicalArticleId,url:getModalArticleUrl(modalData)}]);
    const retrying = readerRetry.attempt > 0 && readerRetry.data === modalData;
    const retainedArticle = retrying ? article : null;

    const processArticle = async () => {
      try {
        setLoading(true);
        setCheckingPublisher(true);
        setAnalysis(null);
        setAnalysisAttemptedRoute(null);
        setAnalysisLoading(true);
        setAnalysisThinking('');
        setAnalysisStage('Preparing the article');
        setError(null);
        setAnalysisError(null);
        if (!retrying) setSourceFrame(null);
        setSourceFrameLoading(false);
        setReaderTranslateEnabled(false);
        setReaderTranslation(null);
        setReaderTranslationError(null);
        setReaderTranslationLoading(false);
        readerTranslationInFlightRef.current = null;
        readerTranslationResolvedRef.current = null;
        if (!retrying) setViewMode(modalData.sourceType === 'email' ? 'iframe' : 'parsed');

        if (modalData.savedReaderRecord) {
          setArticle(null);
          const { readSavedReaderRecord } = await import('../runtime/requestReaderSummary');
          const saved = await readSavedReaderRecord(modalData.savedReaderRecord, lifecycleController.signal,getModalArticleUrl(modalData)).catch(() => null);
          if (!isMounted) return;
          if (!saved) {
            setError('This saved analysis or its source is no longer available.');
            return;
          }
          const exact = buildLocalFallbackArticle({title: saved.title, source: saved.publisher, contentSnippet: saved.text},
            'This is the publisher text used for the saved analysis. Open Source to see the current publication.');
          setArticle({...exact, extractionMethod: 'retained-analysis'});
          setSavedExpiry(saved.expiresAt);
          setAnalysis(saved.analysis);
          setAnalysisStage('Loaded saved analysis');
          return;
        }

        const loadFrameSnapshot = async (parsedData: ParsedArticle) => {
          try {
            setSourceFrameLoading(true);
            const frameData = await fetchSourceFrameSnapshot(modalData, parsedData, lifecycleController.signal);
            if (isMounted) {
              setSourceFrame(frameData);
              const nextVideos = collectReaderVideos(parsedData, frameData, modalData);
              if (shouldPreferVideoMode(modalData, nextVideos)) {
                setViewMode('video');
              } else if (shouldPreferFrameForAnalysis(parsedData, frameData)) {
                setViewMode('iframe');
              } else if (!isSourceFrameUsable(frameData) && modalData.sourceType !== 'email') {
                setViewMode('parsed');
              }
            }
            return frameData;
          } catch {
            if (isMounted) {
              const parsedVideos = collectReaderVideos(parsedData, modalData);
              if (shouldPreferVideoMode(modalData, parsedVideos)) setViewMode('video');
            }
            return null;
          } finally {
            if (isMounted) setSourceFrameLoading(false);
          }
        };

        const articleUrl = getModalArticleUrl(modalData);
        // Public articles take saved analysis only from canonical Memory, so a
        // withdrawn or superseded result cannot return from a local copy. Private
        // email and social items keep their local path and never reach public News.
        const publicArticle = modalData.sourceType !== 'email' && modalData.sourceType !== 'twitter';
        const exact=readerLaunchMode(modalData).kind==='exact';
        const retained = articleUrl&&!exact ? useAppStore.getState().storage.articles?.find(item=>getModalArticleUrl(item.content?.article)===articleUrl)?.content : undefined;
        const previousCache = articleUrl&&!exact ? articleCache[articleUrl] || (retained?.parsed && retained?.summary ? {parsed:retained.parsed as ParsedArticle,summary:retained.summary} : undefined) : undefined;
        const cached = previousCache?.parsed && !isPublisherChromeText(previousCache.parsed.content) ? previousCache : undefined;
        const previousPreview = [retainedArticle, cached?.parsed].find(value => value && /fallback|feed-snippet|unresolved|blocked|app-shell/i.test(value.extractionMethod || '')) as ParsedArticle | undefined;
        const liveBundle = articleUrl&&!exact ? peekReaderBundle({ url: articleUrl }) : null;
        const richCandidate = liveBundle?.parsed && !liveBundle.blocked && !isPublisherChromeText((liveBundle.parsed as ParsedArticle).content) ? liveBundle.parsed as ParsedArticle : undefined;
        const richCached = richCandidate && !/fallback|feed-snippet/i.test(richCandidate.extractionMethod || '')
          && (!cached?.parsed || (richCandidate.content || '').replace(/\s+/g, ' ').trim() === (cached.parsed.content || '').replace(/\s+/g, ' ').trim()) ? richCandidate : undefined;
        const cachedAnalysis = cached?.summary as AIAnalysis | undefined;
        const cachedAnalysisIsRich = Boolean(
          cachedAnalysis
          && cachedAnalysis.strategicImpact?.length >= 1
          && Array.isArray(cachedAnalysis.entityRadar)
          && Array.isArray(cachedAnalysis.chronology)
          && cachedAnalysis.threatMatrix?.primaryVector
          && cachedAnalysis.knowledge?.schemaVersion === 'reader-knowledge/v1'
        );

        if (cached && cachedAnalysisIsRich && !retrying && !publicArticle) {
          setArticle(richCached || cached.parsed);
          setAnalysis(cachedAnalysis);
          setAnalysisStage('Loaded cached analysis');
          setLoading(false);
          setAnalysisLoading(false);
          // Persistent article cache is deliberately compact/plain text. Restore
          // rich markup through the existing bounded bundle cache, not the store.
          if (articleUrl && modalData.sourceType !== 'email' && modalData.sourceType !== 'twitter') {
            void getReaderBundle({ url: articleUrl, title: modalData.title, contentSnippet: getFallbackContent(modalData), source: modalData.source }, lifecycleController.signal)
              .then(async bundle => {
                if (!isMounted || !bundle?.parsed || bundle.blocked || isPublisherChromeText(bundle.parsed.content)) return;
                const refreshed = bundle.parsed as ParsedArticle;
                if (/fallback|feed-snippet/i.test(refreshed.extractionMethod || '')) return;
                const refreshedFrame = bundle.frame as SourceFrameSnapshot | null;
                const unchanged = (cached.parsed.content || '').replace(/\s+/g, ' ').trim() === (refreshed.content || '').replace(/\s+/g, ' ').trim();
                // Old evidence spans cannot verify a different publisher body.
                if (!unchanged) { setAnalysis(null); setAnalysisLoading(true); setAnalysisStage(nativeReaderAnalysis?'Loading updated publisher text':'Analyzing updated publisher text'); }
                setArticle(refreshed);
                if (refreshedFrame) setSourceFrame(refreshedFrame);
                const videos = collectReaderVideos(refreshed, refreshedFrame, modalData);
                if (shouldPreferVideoMode(modalData, videos)) setViewMode('video');
                else if (shouldPreferFrameForAnalysis(refreshed, refreshedFrame)) setViewMode('iframe');
                if (!unchanged) {
                  if(nativeReaderAnalysis){setAnalysisLoading(false);setAnalysisStage('Updated article ready');return;}
                  if (shouldSkipReaderAi(refreshed, refreshedFrame, false)) { setAnalysisLoading(false); setAnalysisStage('Updated article available · analysis needs sufficient text'); return; }
                  try {
                    const updatedAnalysis = await generateRichAnalysis(refreshed, refreshedFrame, setAnalysisThinking, lifecycleController.signal);
                    if (isMounted) { setAnalysis(updatedAnalysis); setAnalysisStage('Analysis complete'); cacheArticle(articleUrl, refreshed, updatedAnalysis); }
                  } catch (failure: any) { if (isMounted && !lifecycleController.signal.aborted) { setAnalysisError(failure?.message || 'Updated article loaded; analysis unavailable.'); setAnalysisStage('Analysis unavailable'); } }
                  finally { if (isMounted) setAnalysisLoading(false); }
                }
              })
              .catch(() => { /* The cached reader remains usable when offline. */ });
          } else void loadFrameSnapshot(cached.parsed as ParsedArticle);
          return;
        }

        // Local summaries and their cached full text must not flash through a new access check.
        const immediateArticle = retainedArticle || richCached || (publicArticle ? previousPreview : cached?.parsed)
          || (modalData.preParsed && modalData.article && !isPublisherChromeText(modalData.article.content) ? modalData.article as ParsedArticle : buildLocalFallbackArticle(modalData));
        const previewSnippet = getFallbackContent(modalData);
        const snippetFastPath = previewSnippet.length > SNIPPET_FAST_PATH_MIN_CHARS
          && !retainedArticle
          && !cached?.parsed
          && !(modalData.preParsed && modalData.article && !isPublisherChromeText(modalData.article.content))
          && modalData.sourceType !== 'email'
          && modalData.sourceType !== 'twitter';
        const snippetArticle = snippetFastPath
          ? { ...buildLocalFallbackArticle(modalData), extractionMethod: 'feed-snippet' }
          : null;

        if (snippetFastPath && snippetArticle) {
          setArticle(snippetArticle);
          setLoading(false);
          setAnalysisStage('Loading publisher article');
        } else {
          setArticle(immediateArticle);
          setLoading(false);
          setAnalysisStage('Extracting full article');
        }

        // A publisher that answers only a browser: this window opens the page and the app reads what it shows. A page that
        // is gone, one that this region may not see and a subscribers' article stay as they are.
        // A text of a few lines is compared with the page too: some publishers give a server only the first paragraph.
        const readShownPage = async (first: Awaited<ReturnType<typeof getReaderBundle>>) => {
          if (!first || first.serviceUnavailable) return first;
          const answer = first?.parsed as ParsedArticle | undefined;
          const words = first && !first.blocked ? readerWordCount(answer?.content || '') : 0;
          if (!isMounted || first && (words >= 180 || answer?.diagnostics?.accessRestricted || answer?.diagnostics?.publisherUnavailable || [401, 402, 403, 404, 410, 429, 451].includes(Number(answer?.diagnostics?.publisherStatus)) || /google-news-unresolved/i.test(answer?.extractionMethod || '') || /for its subscribers/.test(answer?.htmlContent || ''))) return first;
          const address = answer?.sourceUrl && /^https?:/.test(answer.sourceUrl) ? answer.sourceUrl : articleUrl;
          if (!publisherPage.current || !canShowPublisherPage() || !address) return first;
          setAnalysisStage('Opening the publisher’s page');
          const pageSignal = AbortSignal.any([lifecycleController.signal, AbortSignal.timeout(4_000)]);
          const page = await abortable(publisherPage.current.read(address, pageSignal), pageSignal).catch(() => null);
          if (!page || !isMounted || pageSignal.aborted) return first;
          const second = await readerBundleFromPage({ ...modalData, contentSnippet: getFallbackContent(modalData) }, page, pageSignal);
          const secondAnswer = second?.parsed as ParsedArticle | undefined;
          if (second?.blocked && (secondAnswer?.diagnostics?.accessRestricted || secondAnswer?.diagnostics?.publisherUnavailable)) return second;
          if (words) return second?.parsed && !second.blocked && readerWordCount((second.parsed as ParsedArticle).content || '') > words * 1.4 ? second : first;
          return second?.parsed && (!second.blocked || !first || /for its subscribers/.test((second.parsed as ParsedArticle).htmlContent || '')) ? second : first;
        };

        const fetchReaderBundle = async () => {
          // Going through stories quickly reads only the one where the person stops. A story that was read ahead does not wait.
          if (modalData.readingList && !liveBundle && !retrying) await new Promise(resolve => setTimeout(resolve, 140));
          lifecycleController.signal.throwIfAborted();
          const fallbackContent = getFallbackContent(modalData);
          const bundle = await getReaderBundle({
            url: articleUrl,
            title: modalData.title,
            contentSnippet: fallbackContent,
            source: modalData.source,
            sourceUrl: modalData.sourceUrl,
            sourceType: modalData.sourceType,
            category: modalData.category,
            leagueId: modalData.leagueId,
            apiUrl: modalData.apiUrl,
          }, lifecycleController.signal, { refresh: retrying||exact, reportUnavailable: true }).then(first => readShownPage(first));
          // A transport failure is distinct from a publisher's refusal. Only the same
          // public URL's plain-text copy can be read offline. Canonical articles,
          // previous previews, and explicit access decisions still require a fresh check.
          const local = cached?.parsed as ParsedArticle | undefined;
          if (isMounted && publicArticle && bundle?.serviceUnavailable && !liveBundle?.blocked && !modalData.canonicalArticleId
            && !modalData.canonicalRevisionId && !retainedArticle?.diagnostics?.accessRestricted
            && local && (!local.sourceUrl || local.sourceUrl === articleUrl) && local.title === modalData.title
            && (!local.siteName || local.siteName === modalData.source) && !local.diagnostics?.previewOrigin
            && !local.diagnostics?.accessRestricted && !local.diagnostics?.publisherUnavailable
            && ![401,402,403,404,410,429,451].includes(Number(local.diagnostics?.publisherStatus))
            && local.extractionMethod && !/preview|fallback|feed-snippet|unresolved|blocked|app-shell/i.test(local.extractionMethod)
            && readerWordCount(local.content) >= 100) {
            setSummaryError('Saved analysis could not be checked. Try again when the reader reconnects.');
            return { parsedData: { ...local, diagnostics: { ...local.diagnostics, publisherUnavailable: true, offlineCopy: true } }, frameData: null, readerBlocked: true };
          }
          const answer = bundle?.parsed as ParsedArticle | undefined;
          const blocked = Boolean(bundle?.blocked);
          const unavailable = publicArticle && (!answer || isPublisherChromeText(answer.content)) ? { ...(previousPreview || buildLocalFallbackArticle(modalData, 'The publisher could not be checked. This is the available preview.')), diagnostics: { publisherUnavailable: true } } : null;
          return {
            parsedData: bundle?.parsed && !bundle.blocked && !isPublisherChromeText(bundle.parsed.content) && !/fallback|feed-snippet/i.test((bundle.parsed as ParsedArticle).extractionMethod || '')
              ? bundle.parsed as ParsedArticle
              : (blocked && answer && !isPublisherChromeText(answer.content) ? answer : null) || unavailable || (blocked ? previousPreview || buildLocalFallbackArticle(modalData) : null) || retainedArticle || cached?.parsed as ParsedArticle || (bundle?.parsed && !isPublisherChromeText(bundle.parsed.content) ? bundle.parsed as ParsedArticle : null) || buildLocalFallbackArticle(modalData, 'The reader bundle rejected the extraction request, so this reader is showing the feed-provided preview.'),
            frameData: bundle?.frame && !isPublisherChromeText(bundle.frame.text) ? bundle.frame as SourceFrameSnapshot : null,
            readerBlocked: blocked || Boolean(unavailable),
          };
        };

        let parsedData: ParsedArticle;
        let frameData: SourceFrameSnapshot | null = null;
        let readerBlocked = false;
        if (!retrying && modalData.preParsed && modalData.article && !isPublisherChromeText(modalData.article.content)) {
          parsedData = modalData.article as ParsedArticle;
        } else if (modalData.sourceType === 'email' || modalData.sourceType === 'twitter') {
          parsedData = buildLocalFallbackArticle(modalData);
        } else {
          try {
            const bundleResult = await fetchReaderBundle();
            parsedData = bundleResult.parsedData;
            frameData = bundleResult.frameData;
            readerBlocked = bundleResult.readerBlocked;
            if (frameData && isMounted) {
              setSourceFrame(frameData);
              const nextVideos = collectReaderVideos(parsedData, frameData, modalData);
              if (shouldPreferVideoMode(modalData, nextVideos)) {
                setViewMode('video');
              } else if (shouldPreferFrameForAnalysis(parsedData, frameData)) {
                setViewMode('iframe');
              }
            }
          } catch (parseError: any) {
            parsedData = (!publicArticle && (retainedArticle || cached?.parsed as ParsedArticle)) || { ...(previousPreview || buildLocalFallbackArticle(
              modalData,
              parseError?.name === 'AbortError'
                ? 'The publisher check timed out. This is the available preview.'
                : 'The publisher could not be checked. This is the available preview.',
            )), diagnostics: { publisherUnavailable: true } };
            readerBlocked = publicArticle;
          }
        }

        if (!isMounted) return;
        setCheckingPublisher(false);
        setArticle(parsedData);
        setAnalysisStage(frameData ? 'Preparing source context' : 'Verifying publisher source');

        if (!frameData && readerBlocked) {
          frameData = buildParsedSourceFrame(modalData, parsedData);
          setSourceFrame(frameData);
        } else if (!frameData) {
          frameData = await loadFrameSnapshot(parsedData);
        }
        if (!isMounted) return;
        setAnalysisStage(
          shouldPreferFrameForAnalysis(parsedData, frameData)
            ? 'Preparing recovered publisher text'
            : 'Preparing source context'
        );

        // Opening never starts a model run (F-096). Public articles read saved analysis
        // from canonical Memory; email is analyzed only from its explicit action.
        try {
          if (!isMounted) return;
          let retainedAnalysis: AIAnalysis | null = null;
          // A blocked publisher still allows the read: the server only returns an
          // analysis made from exactly the text shown here.
          const access = parsedData.diagnostics;
          if(publicArticle && articleUrl && !access?.accessRestricted && !access?.publisherUnavailable && readerWordCount(buildAnalysisInput(parsedData,frameData).content)>=100) {
            setLoading(false);setAnalysisStage('Checking prepared analysis; you can read the article meanwhile');
            try { retainedAnalysis=await readPreparedAnalysis(parsedData,frameData,articleUrl,parsedData.siteName||modalData.source||'',modalData.pubDate,lifecycleController.signal); }
            catch {
              // The article stays readable; no local copy stands in for canonical Memory.
              if(isMounted && !lifecycleController.signal.aborted)setSummaryError('Saved analysis could not be checked. The article is readable; try again later or analyze it.');
            }
          }
          if(!isMounted)return;
          if(retainedAnalysis && articleUrl)cacheArticle(articleUrl,parsedData,retainedAnalysis);
          setAnalysisStage(retainedAnalysis?'Loaded cached analysis':nativeReaderAnalysis?'Article ready':shouldSkipReaderAi(parsedData, frameData, readerBlocked)?'Reader preview active (AI analysis needs more text)':'Email ready · analyze on request');
          setAnalysis(retainedAnalysis);
          setAnalysisError(null);
        } catch (aiErr: any) {
          if (
            lifecycleController.signal.aborted ||
            aiErr?.name === 'AbortError' ||
            aiErr?.code === 'ABORT' ||
            /(?:bodystreambuffer|aborted|signal is aborted)/i.test(aiErr?.message || '')
          ) {
            // Silently handle user/lifecycle cancellations when closing modal or changing articles
            return;
          }
          console.error('AI Analysis failed:', aiErr);
          if (isMounted) {
            setAnalysis(null);
            setAnalysisStage('Analysis unavailable');
            setAnalysisError(aiErr?.message || 'AI Analysis failed due to a provider or response-format error.');
          }
        }
      } catch (err: any) {
        console.error('Error processing article:', err);
        if (isMounted) {
          const fallback = retainedArticle || buildLocalFallbackArticle(modalData, 'The reader encountered an unexpected error, so this view is preserving the feed-provided preview.');
          setArticle(fallback);
          setError(fallback.content ? null : err.message || 'Failed to process article');
          setAnalysisError(nativeReaderAnalysis?null:err.message || 'Reader analysis could not be completed.');
          setAnalysisStage('Reader recovery mode');
        }
      } finally {
        if (isMounted) {
          setLoading(false);
          setCheckingPublisher(false);
          setAnalysisLoading(false);
        }
      }
    };

    processArticle();

    return () => {
      isMounted = false;
      lifecycleController.abort();
    };
  }, [windowState?.data, readerRetry]);

  useEffect(() => {
    if (!readerTranslateEnabled || !article || !windowState?.data || windowState.data.savedReaderRecord) {
      readerTranslationInFlightRef.current = null;
      setReaderTranslationLoading(false);
      return;
    }
    const modalData = windowState.data;
    const content = article.content || textFromReaderHtml(article.htmlContent) || sourceFrame?.text || getFallbackContent(modalData);
    const translationId = `reader:${getModalArticleUrl(modalData) || article.title}`;
    if (!content.trim()) return;
    if (readerTranslationResolvedRef.current === translationId || readerTranslationInFlightRef.current === translationId) return;

    const controller = new AbortController();
    readerTranslationControllerRef.current = controller;
    readerTranslationInFlightRef.current = translationId;
    setReaderTranslationLoading(true);
    setReaderTranslationError(null);
    fetch('/api/news/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetLanguage: 'en',
        items: [{
          id: translationId,
          title: article.title,
          contentSnippet: article.excerpt || getFallbackContent(modalData),
          // The server clamps translation input to 9k chars; truncating here
          // avoids shipping full 100k+ char articles over the wire for nothing.
          content: content.slice(0, 9_000),
          language: modalData.language,
          languageConfidence: modalData.languageConfidence,
        }],
      }),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(`Translation HTTP ${response.status}`);
        return response.json();
      })
      .then((data: { translations?: ReaderTranslationPacket[] }) => {
        if (controller.signal.aborted) return;
        const translation = data.translations?.[0];
        if (!translation) throw new Error('No translation was returned');
        setReaderTranslation(translation);
        readerTranslationResolvedRef.current = translationId;
        if (translation.error) setReaderTranslationError(translation.error);
      })
      .catch((error) => {
        if (error?.name !== 'AbortError') {
          setReaderTranslationError(error?.message || 'Reader translation failed');
        }
      })
      .finally(() => {
        // Retrying can start another request for the same translation id before
        // this aborted promise settles. Only the current request may clear the
        // shared loading state.
        if (readerTranslationControllerRef.current === controller) {
          readerTranslationControllerRef.current = null;
          readerTranslationInFlightRef.current = null;
          setReaderTranslationLoading(false);
        }
      });

    return () => {
      controller.abort();
      if (readerTranslationControllerRef.current === controller) {
        readerTranslationControllerRef.current = null;
        readerTranslationInFlightRef.current = null;
        setReaderTranslationLoading(false);
      }
    };
  }, [article, readerTranslateEnabled, readerTranslationAttempt, sourceFrame, windowState?.data]);

  const activeIframeHtml = useMemo(() => {
    if (!article) return '';
    if (isSourceFrameUsable(sourceFrame)) return sourceFrame?.html || '';
    return buildEmbeddedHtmlDocument(buildReaderFallbackHtml(article,
      sourceFrame
        ? "The publisher's page came back empty, so this shows the text that the Reader read."
        : "The publisher's page is not available, so this shows the text that the Reader read."),
    windowState?.data?.sourceType === 'email' ? 'email' : 'article');
  }, [article, sourceFrame, windowState?.data?.sourceType]);

  // A canonical analysis on screen follows Memory: withdrawal or a newer committed
  // version replaces it in place. Coalesced, cancelled with the article, read-only.
  const canonicalAnalysisShown = analysis?.memoryRetention?.status === 'retained' && !analysisLoading && !summaryBusy;
  useEffect(() => {
    const data = windowState?.data;
    const url = data ? getModalArticleUrl(data) : '';
    if (!canonicalAnalysisShown || !article || !data || !url || data.sourceType === 'email' || data.sourceType === 'twitter') return;
    const owner = new AbortController();
    let timer: number | undefined;
    const recheck = (event:Event) => {
      if (isSeenMedia(event) || isReaderSourceKept(event)) return;
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        if (data.savedReaderRecord) {
          void import('../runtime/requestReaderSummary').then(({readSavedReaderRecord}) => readSavedReaderRecord(data.savedReaderRecord, owner.signal,url))
            .catch(() => null).then(saved => {
              if (owner.signal.aborted) return;
              if (saved) {setSavedExpiry(saved.expiresAt);return;}
              setAnalysis(null);
              setArticle(null);
              setError('This saved analysis or its source is no longer available.');
            });
          return;
        }
        void readPreparedAnalysis(article, sourceFrame, url, article.siteName || data.source || '', data.pubDate, owner.signal)
          .then(next => {
            if (owner.signal.aborted) return;
            setAnalysis(next);
            if (!next) setAnalysisStage('Saved analysis is no longer available');
          })
          .catch(() => { /* Keep the shown result when Memory cannot be checked; the next change rechecks. */ });
      }, 150);
    };
    window.addEventListener('world-memory:invalidated', recheck);
    return () => { owner.abort(); window.removeEventListener('world-memory:invalidated', recheck); if (timer !== undefined) clearTimeout(timer); };
  }, [canonicalAnalysisShown, article, sourceFrame, windowState?.data]);
  useReaderFocus(articleRoot, { figure: windowState?.data?.focusFigure, sentence: windowState?.data?.focusSentence, passage: (windowState?.data?.focusPassage as { text?: unknown } | undefined)?.text }, article?.htmlContent, viewMode === 'parsed' && !loading);

  if (!windowState || !windowState.data) return null;
  const modalData = windowState.data;
  const modalArticleUrl = getModalArticleUrl(modalData);
  const readerSourceUrl = sourceFrame?.url || article?.sourceUrl || modalArticleUrl;
  const readerVideos = collectReaderVideos(article, sourceFrame, modalData);
  const readerTranslationActive = Boolean(
    readerTranslateEnabled &&
    readerTranslation &&
    !readerTranslation.error &&
    (readerTranslation.title || readerTranslation.content || readerTranslation.contentSnippet)
  );
  const displayArticle: ParsedArticle | null = article && readerTranslationActive ? {
    ...article,
    title: readerTranslation?.title || article.title,
    content: readerTranslation?.content || readerTranslation?.contentSnippet || article.content,
    htmlContent: readerPlainTextToHtml(readerTranslation?.content || readerTranslation?.contentSnippet || article.content),
    excerpt: readerTranslation?.contentSnippet || article.excerpt,
    extractionMethod: `${article.extractionMethod || 'parsed'}+translated`,
  } : article;
  /** Email keeps its private local analysis path, run only on this explicit action. */
  const analyzeLocalSource = async () => {
    if (nativeReaderAnalysis || !article || loading || analysisLoading || summaryOwner.current) return;
    const modalSource = windowState?.data;
    if (!modalSource) return;
    if (shouldSkipReaderAi(article, sourceFrame, false)) { setSummaryError('This message is too short to analyze.'); return; }
    const owner = new AbortController(); summaryOwner.current = owner;
    setSummaryBusy(true); setSummaryError(''); setAnalysisError(null); setAnalysisLoading(true); setAnalysisStage('Analysis in progress');
    try {
      const parsedAnalysis = await generateRichAnalysis(article, sourceFrame, setAnalysisThinking, owner.signal);
      if (owner.signal.aborted || summaryOwner.current !== owner) return;
      setAnalysis(parsedAnalysis); setAnalysisStage('Analysis complete');
      const url = getModalArticleUrl(modalSource);
      if (url) cacheArticle(url, article, parsedAnalysis);
      const { storage, addAppData } = useAppStore.getState();
      if (!storage['articles']?.some(item => getModalArticleUrl(item.content?.article) === url)) {
        addAppData('articles', { type: 'parsed_article', content: { article: modalSource, parsed: article, sourceFrame: sourceFrame ? { title: sourceFrame.title, url: sourceFrame.url, text: sourceFrame.text, byline: sourceFrame.byline, siteName: sourceFrame.siteName, fetchedAt: sourceFrame.fetchedAt, extractionMethod: sourceFrame.extractionMethod, media: sourceFrame.media } : null, summary: parsedAnalysis } });
      }
      queueReaderAnalysisMemory(modalSource, article, parsedAnalysis);
    } catch (failure: any) {
      if (!owner.signal.aborted && summaryOwner.current === owner) { setAnalysisStage('Analysis unavailable'); setAnalysisError(failure?.message || 'AI Analysis failed due to a provider or response-format error.'); }
    } finally {
      if (summaryOwner.current === owner) { summaryOwner.current = null; setSummaryBusy(false); setAnalysisLoading(false); setAnalysisThinking(''); }
    }
  };
  const accessStatus = article?.diagnostics;
  const accessLimited = Boolean(accessStatus?.accessRestricted || [401, 402, 403, 429, 451].includes(Number(accessStatus?.publisherStatus)));
  const restrictedPreview = accessLimited || Boolean(accessStatus?.publisherUnavailable);
  // The current analysis contract does not preserve a preview's origin. Do not
  // save a description as though it were a full publisher article.
  const previewOnly = nativeReaderAnalysis && !analysis && !loading && !analysisLoading && Boolean(article) && (restrictedPreview || readerWordCount(buildAnalysisInput(article!,sourceFrame).content)<100);
  const analyzeArticle = async () => {
    if (!nativeReaderAnalysis || !article || loading || analysisLoading || summaryOwner.current||windowState?.data?.savedReaderRecord) return;
    if (restrictedPreview) { setSummaryError('Only a publisher preview is available here. Open the publisher’s site or compare similar coverage.'); return; }
    const input=buildAnalysisInput(article,sourceFrame);
    if(readerWordCount(input.content)<100){setSummaryError('This text is too short to summarize.');return;}
    const readerOwner=readerOwnerBinding(modalData,modalArticleUrl);
    const mode=readerLaunchMode(modalData);
    if(mode.kind==='exact'&&!readerOwner){setSummaryError('Reopen the selected article before analyzing.');return;}
    const selection=readerAnalysisPreferences(summaryPreferences),owner=new AbortController();summaryOwner.current=owner;
    const selectedRoute=readerAnalysisRoute(selection,useAppStore.getState().settings);
    setSummaryBusy(true);setSummaryError('');setAnalysisLoading(true);setAnalysisAttemptedRoute(selectedRoute);
    try {
      const result:AIAnalysis=selection.provider==='codex'
        ? await import('../runtime/requestReaderSummary').then(({requestReaderSummary})=>requestReaderSummary(selection,{title:input.title,url:modalArticleUrl,publisher:article.siteName || modalData.source || '',publishedAt:modalData.pubDate,content:input.content,readerOwner},owner.signal,Boolean(analysis)))
        : await generateRichAnalysis(article,sourceFrame,setAnalysisThinking,owner.signal,selectedRoute,readerOwner)
          .then((analysis)=>import('../runtime/requestReaderSummary').then(({retainClientReaderAnalysis})=>retainClientReaderAnalysis(String(selectedRoute||'reader'),{title:input.title,url:modalArticleUrl,publisher:article.siteName || modalData.source || '',publishedAt:modalData.pubDate,content:input.content,readerOwner},analysis,owner.signal)));
      if(owner.signal.aborted||summaryOwner.current!==owner)return;
      const current=latestSummarySource.current;
      const currentInput=current.article?buildAnalysisInput(current.article,current.sourceFrame):null;
      if(!currentInput||currentInput.content!==input.content||currentInput.title!==input.title)throw Error('The publisher text changed during analysis. Review the updated source and analyze again.');
      setAnalysis(result);setAnalysisError(null);setAnalysisStage('Analysis complete');
      if(modalArticleUrl&&!readerOwner)cacheArticle(modalArticleUrl,article,result);
      const store=useAppStore.getState();
      const saved=store.storage.articles?.find(item=>getModalArticleUrl(item.content?.article)===modalArticleUrl);
      const content={...saved?.content,article:modalData,parsed:article,summary:result,memoryProjection:'none'};
      const retained=store.addAppData('articles',{...(saved?{id:saved.id}:{}),scope:modalArticleUrl,type:'parsed_article',content},{projectToWorldMemory:false});
      if(retained.status==='rejected')setSummaryError('Analysis is available here and queued to Memory; the local article copy could not be retained.');
      // Global Feed's saved list in Unified Memory keeps a reference to this article (sent after a short pause).
      else void import('../../global-feed/ui/useSavedArticles').then(({scheduleSavedArticlesSync})=>scheduleSavedArticlesSync()).catch(()=>undefined);
      // The server keeps the analysis (the canonical article, or one text record); the Reader writes no copy of its own.
      if(result.memoryRetention?.status!=='retained')setSummaryError(result.entityProjectionError||'Analysis is available, but saving it to Unified Memory did not complete.');
      else if(result.entityProjectionError)setSummaryError(result.entityProjectionError);
      // The publisher text it was analyzed from stays with the canonical article.
      void import('../runtime/requestReaderSummary').then(({keepAnalyzedSource})=>keepAnalyzedSource(modalData,AbortSignal.timeout(120_000)));
    } catch(failure) {
      if(!owner.signal.aborted&&summaryOwner.current===owner)setSummaryError(failure instanceof Error?failure.message:'Article analysis is unavailable.');
    } finally {
      if(summaryOwner.current===owner){summaryOwner.current=null;setSummaryBusy(false);setAnalysisLoading(false);setAnalysisThinking('');}
    }
  };
  const readerIntelKey = normalizeReaderIntelKey({
    kind: 'article',
    url: modalArticleUrl,
    title: displayArticle?.title || modalData.title,
    source: modalData.source,
  })+(readerLaunchMode(modalData).kind==='exact'?':'+readerLaunchKey(modalData):'');
  const readerIntelSnapshot = {
    title: displayArticle?.title || modalData.title || 'Article',
    url: modalArticleUrl,
    source: modalData.source,
    byline: displayArticle?.byline,
    siteName: displayArticle?.siteName || sourceFrame?.siteName,
    publishedAt: modalData.pubDate || modalData.date,
    excerpt: displayArticle?.excerpt || modalData.summary || modalData.contentSnippet,
    content: displayArticle?.content || getFallbackContent(modalData),
    sourceFrameText: sourceFrame?.text,
    media: readerVideos.length ? { videos: readerVideos } : undefined,
    analysis,
  };
  const iframeUsesSourceSnapshot = isSourceFrameUsable(sourceFrame);
  const canRetryArticle = Boolean(modalArticleUrl && modalData.sourceType !== 'email' && modalData.sourceType !== 'twitter'
    && (restrictedPreview || /fallback|feed-snippet|unresolved|blocked|app-shell/i.test(article?.extractionMethod || '')));
  const allowPublisherGuest = !modalData.savedReaderRecord&&canShowPublisherPage() && !accessStatus?.accessRestricted && !accessStatus?.publisherUnavailable
    && ![401, 402, 403, 429, 451].includes(Number(accessStatus?.publisherStatus));

  const showLivePage = viewMode === 'iframe' && allowPublisherGuest && (canRetryArticle || livePage);
  /** The page in view changed: after a consent or a robot check, its text may be the article. */
  const takeShownPage = async (page: ShownPage) => {
    if (!canRetryArticle || loading) return;
    const next = await readerBundleFromPage({ ...modalData, contentSnippet: getFallbackContent(modalData) }, page, AbortSignal.timeout(20_000));
    if (!next?.parsed) return;
    if (next.blocked) {
      const refused = next.parsed as ParsedArticle;
      if (refused.diagnostics?.accessRestricted) {
        setArticle(refused);
        setAnalysis(null);
        if (next.frame) setSourceFrame(next.frame as SourceFrameSnapshot);
      }
      return;
    }
    // The page stays in view; the text is ready beside it.
    setLivePage(true);
    setArticle(next.parsed as ParsedArticle);
    if (next.frame) setSourceFrame(next.frame as SourceFrameSnapshot);
  };

  const handlePrintReader = async () => {
    const filename = String(article?.title || modalData.title || 'secure_reader')
      .replace(/[^a-z0-9]+/gi, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 80) || 'secure_reader';
    setPdf('busy');
    try {
      const { exportToPDF } = await import('../../../utils/pdfExport');
      await exportToPDF(`secure-reader-${windowId}`, `${filename}.pdf`);
      setPdf('done');
      window.setTimeout(() => setPdf((state) => state === 'done' ? '' : state), 3000);
    } catch { setPdf('failed'); }
  };

  return (
    <WindowBase windowId={windowId} title="Article Reader" className="article-reader-window" contentClassName="!overflow-hidden overscroll-none">
      <div id={`secure-reader-${windowId}`} className="article-reader flex flex-col h-full font-sans text-(--ge-ink-2)">
        {/* Toolbar */}
        <div className="reader-toolbar">
          <div className="reader-publisher">
            <PublisherMark missing="none" article={{...modalData,source:readerSourceName(modalData.source)||sourceFrame?.siteName||article?.siteName||""}} />
            <strong>{readerSourceName(sourceFrame?.siteName || article?.siteName || modalData.source) || 'Source'}</strong>
            <span>{readerDate(modalData.pubDate)}</span>
          </div>
          <div className="reader-toolbar-actions">
            <div className="reader-view-switch" role="group" aria-label="View">
              {([['parsed', 'Text', 'The article text'], ['iframe', 'Page', 'The page as the publisher laid it out'], ['video', 'Video', readerVideos.length ? 'The video of this article' : 'This article has no video']] as const).map(([mode, label, title]) =>
                <button type="button" key={mode} title={title} disabled={!!modalData.savedReaderRecord&&mode!=='parsed'||mode === 'video' && !readerVideos.length} aria-pressed={viewMode === mode} onClick={() => setViewMode(mode)}>{label}</button>)}
            </div>
            {!modalData.savedReaderRecord&&modalData.sourceType!=='email'&&modalData.sourceType!=='twitter'&&/^https?:\/\//.test(String(modalData.link||modalData.url||''))&&<React.Suspense fallback={null}><ReaderSourceActions article={modalData as Article} articleRoot={articleRoot}/></React.Suspense>}
            <div className="reader-quiet-actions">
              {!modalData.savedReaderRecord&&modalData.sourceType!=='email'&&/^https?:\/\//.test(String(modalData.link||modalData.url||''))&&<React.Suspense fallback={null}><InvestigationPin iconOnly context={{kind:'article',title:String(modalData.title||'Article').slice(0,500),url:String(modalData.link||modalData.url),timeRange:publicationContextRange(modalData.pubDate)}}/></React.Suspense>}
              <button type="button" disabled={!!modalData.savedReaderRecord} onClick={() => setReaderTranslateEnabled((enabled) => !enabled)} aria-pressed={readerTranslateEnabled} aria-busy={readerTranslationLoading || undefined} aria-label="Translate to English" title="Translate to English"><Languages aria-hidden="true" /></button>
              {readerSourceUrl && <a href={readerSourceUrl} target="_blank" rel="noopener noreferrer" aria-label="Open the publisher’s page" title="Open the publisher’s page"><ExternalLink aria-hidden="true" /></a>}
              <button type="button" onClick={() => void handlePrintReader()} disabled={pdf === 'busy'} title="Save as PDF" aria-label="Save as PDF"><Printer aria-hidden="true" /></button>
              <button type="button" onClick={() => setIsIntelCollapsed((collapsed) => !collapsed)} aria-label={isIntelCollapsed ? 'Show AI analysis' : 'Hide AI analysis'} aria-expanded={!isIntelCollapsed} aria-controls={`reader-context-${windowId}`} title={isIntelCollapsed ? 'Show AI analysis' : 'Hide AI analysis'}>{isIntelCollapsed ? <PanelRightOpen aria-hidden="true" /> : <PanelRightClose aria-hidden="true" />}</button>
            </div>
            {pdf && <span className="reader-toolbar-note" role="status" data-html2canvas-ignore>{pdf === 'busy' ? 'Saving the PDF…' : pdf === 'done' ? 'PDF saved' : 'The PDF was not saved'}</span>}
          </div>
          {readerPlace.place && <ReaderPlaceBar place={readerPlace.place} onOpen={readerPlace.open} />}
        </div>
        <div className="reader-notices">
          <ReaderRevisionNotice articleId={modalData.canonicalArticleId} />
          {modalData.sourceType!=='email'&&<React.Suspense fallback={null}><InvestigationScopeBadge item={{text:[modalData.title,modalData.contentSnippet||modalData.description,modalData.source].filter(Boolean).join(' '),date:typeof modalData.pubDate==='string'?modalData.pubDate:undefined,url:String(modalData.link||modalData.url||'')||undefined}}/></React.Suspense>}
        </div>

        {/* Content Area */}
        <div className={`reader-columns ${isIntelCollapsed ? 'reader-columns-collapsed' : ''}`}>
          {/* Left Pane - Article Transcript */}
          <div ref={articleRoot} className={`reader-article text-(--ge-ink-2) flex flex-col ${viewMode === 'iframe' || viewMode === 'video' ? 'overflow-hidden' : 'overflow-y-auto custom-scrollbar'}`}>
            {loading && !article ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="asset-quiet-loading flex flex-col gap-4 w-full max-w-lg rounded-2xl p-5">
                  <div className="h-8 [background:var(--ge-inset)] rounded w-3/4"></div>
                  <div className="h-4 [background:var(--ge-inset)] rounded w-1/4 mb-4"></div>
                  <div className="space-y-3">
                    <div className="h-4 [background:var(--ge-inset)] rounded"></div>
                    <div className="h-4 [background:var(--ge-inset)] rounded"></div>
                    <div className="h-4 [background:var(--ge-inset)] rounded w-5/6"></div>
                  </div>
                </div>
              </div>
            ) : displayArticle && article ? (
              <div className={`${showLivePage ? 'w-full shrink-0' : viewMode === 'iframe' || viewMode === 'video' ? 'w-full h-full flex flex-col min-h-0' : 'max-w-2xl mx-auto w-full'} ${modalData.sourceType === 'email' ? 'flex flex-col h-full min-h-0' : ''}`}>
                <div className="shrink-0 flex justify-between items-start">
                  <div>
                    {typeof modalData.title==='string'&&modalData.title.trim()&&withoutSiteName(article.title,article.siteName,modalData.source).trim()!==withoutSiteName(modalData.title,article.siteName,modalData.source).trim()&&<p className="reader-retained-origin"><small>Opened from</small>{modalData.title}</p>}
                    <h1 className={`reader-article-title ${viewMode === 'iframe' && sourceFrame?.html.includes('secure-frame-shell') ? 'sr-only' : ''}`}>{withoutSiteName(displayArticle.title,displayArticle.siteName,modalData.source)}</h1>
                    {article.title !== displayArticle.title && (
                      <p className="mb-2 text-xs leading-relaxed text-(--ge-ink-3)">Original: {article.title}</p>
                    )}
                    {viewMode !== 'iframe' && normalizeReaderByline(displayArticle.byline) && <p className="reader-article-byline text-xs font-medium text-(--ge-ink-3) mb-3">{normalizeReaderByline(displayArticle.byline)}</p>}
                  </div>
                </div>
                {canRetryArticle && !showLivePage && <div className="reader-retry-row" role="status">
                  <span>{checkingPublisher ? 'Checking publisher…' : accessStatus?.offlineCopy ? 'Saved text · the latest version could not be checked.' : readerRetry.data === modalData ? 'Still a preview: the publisher’s full text could not be read.' : article.htmlContent?.includes('class="reader-preview-note"') ? '' : 'This is a preview: the publisher’s full text could not be read.'}</span>
                  {accessStatus?.publisherUnavailable && !accessStatus.offlineCopy && !checkingPublisher && <span>The publisher could not be checked. Try again or open its website.</span>}
                  <button type="button" disabled={checkingPublisher} onClick={() => setReaderRetry(previous => ({ data: modalData, attempt: previous.attempt + 1 }))}>
                    <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" /> Retry article
                  </button>
                  <PublisherAccessLink source={modalData.source} addresses={[readerSourceUrl, modalArticleUrl, modalData.sourceUrl]} />
                  {viewMode === 'parsed' && allowPublisherGuest && <button type="button" onClick={() => setViewMode('iframe')}>Show the publisher’s page</button>}
                </div>}
                {showLivePage ? null : viewMode === 'iframe' ? (
                  <div className="flex min-h-0 flex-1 flex-col gap-3">
                    {sourceFrameLoading ? <p className="reader-note" role="status">Loading the publisher’s page…</p>
                      : !iframeUsesSourceSnapshot && <p className="reader-note">The publisher’s page could not be copied. This is the article text.</p>}
                    {modalData.sourceType !== 'email' && modalData.sourceType !== 'twitter' && Boolean(modalData.image || modalData.imageUrl || modalData.thumbnail) && !/<img\b/i.test(activeIframeHtml) && <details className="reader-page-preview"><summary>Feed preview image</summary><React.Suspense fallback={null}><ReaderFeedImage key={getModalArticleUrl(modalData)} image={modalData.image || modalData.imageUrl || modalData.thumbnail} sourceUrl={getModalArticleUrl(modalData)} /></React.Suspense></details>}
                    <SecureSourceIframe
                      html={activeIframeHtml}
                      title="Secure source iframe"
                      fallbackLabel="The page is empty. Choose the reading view, or open the publisher’s page."
                    />
                  </div>
                ) : viewMode === 'video' ? (
                  <ReaderVideoPlayer
                    videos={readerVideos}
                    title={displayArticle.title || modalData.title || 'News video'}
                    sourceUrl={readerSourceUrl}
                  />
                ) : (
                  <div className="space-y-4">
                    {modalData.sourceType !== 'email' && modalData.sourceType !== 'twitter' && Boolean(modalData.image || modalData.imageUrl || modalData.thumbnail) && !/<img\b/i.test(displayArticle.htmlContent || '') && <React.Suspense fallback={null}><ReaderFeedImage key={getModalArticleUrl(modalData)} image={modalData.image || modalData.imageUrl || modalData.thumbnail} sourceUrl={getModalArticleUrl(modalData)} /></React.Suspense>}
                    {readerTranslateEnabled && <div className="reader-note" role="status">
                      <span>{readerTranslationLoading ? 'Translating…' : readerTranslationError ? readerTranslationError
                        : readerTranslationActive ? `Machine translation${readerTranslation?.sourceLanguage && readerTranslation.sourceLanguage !== 'auto' ? ` from ${languageWord(readerTranslation.sourceLanguage)}` : ''}.`
                        : 'This article is in English already, or it has too little text to translate.'}</span>
                      {readerTranslationError && <button type="button" onClick={retryReaderTranslation} className="ge-btn ge-btn-small">Try again</button>}
                    </div>}
                    {shouldPreferFrameForAnalysis(article, sourceFrame) && <div className="reader-note">
                      <span>This text looks incomplete. The page may have more.</span>
                      <button type="button" onClick={() => setViewMode('iframe')} className="ge-btn ge-btn-small">Show the page</button>
                    </div>}
                    {modalData.sourceType === 'email' ? (
                      <div className="rounded-xl border border-(--ge-hair) [background:var(--ge-sidebar-card)] p-5 text-sm leading-relaxed text-(--ge-ink-2) whitespace-pre-wrap">
                        {displayArticle.content}
                      </div>
                    ) : (
                      <ReaderArticleBody
                        key={getModalArticleUrl(modalData) || displayArticle.title}
                        sourceUrl={getModalArticleUrl(modalData)}
                        className="prose"
                        html={checkingPublisher && /fallback|feed-snippet|unresolved|blocked|app-shell/i.test(article.extractionMethod || '') ? `<p>${escapeReaderHtml(displayArticle.content || '')}</p>` : displayArticle.htmlContent}
                      />
                    )}
                    {readerPlace.place && <ReaderNext place={readerPlace.place} onOpen={readerPlace.open} articleRoot={articleRoot} />}
                  </div>
                )}
              </div>
            ) : error ? (
              <div className="ge-start" role="alert">
                <h2>The article could not be opened</h2>
                <p>{error}</p>
                <div className="ge-start-actions">
                  <button type="button" className="ge-btn" onClick={() => setReaderRetry(previous => ({ data: modalData, attempt: previous.attempt + 1 }))}>Try again</button>
                  {readerSourceUrl && <a className="ge-btn" href={readerSourceUrl} target="_blank" rel="noopener noreferrer">Open the publisher’s page</a>}
                </div>
              </div>
            ) : null}
            {allowPublisherGuest && modalData.sourceType !== 'email' && modalData.sourceType !== 'twitter' && <PublisherPage ref={publisherPage} url={readerSourceUrl || modalArticleUrl} shown={showLivePage} onPage={page => void takeShownPage(page)} />}
          </div>

          {/* Right Pane - Intel Processor */}
          {!isIntelCollapsed && (
            <aside id={`reader-context-${windowId}`} aria-label="Reader context and Intel" className="reader-context overflow-y-auto custom-scrollbar flex flex-col relative">
              {nativeReaderAnalysis&&<div className="reader-analysis-tabs" role="tablist" aria-label="Article context">{([['analysis','AI analysis'],['bias','Bias & reliability'],['coverage','Similar coverage']] as const).map(([id,label])=><button type="button" role="tab" id={`${windowId}-${id}-tab`} aria-controls={`${windowId}-${id}-panel`} aria-selected={contextTab===id} tabIndex={contextTab===id?0:-1} onKeyDown={event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const tabs=['analysis','bias','coverage'] as const,index=tabs.indexOf(id),next=tabs[event.key==='Home'?0:event.key==='End'?2:(index+(event.key==='ArrowRight'?1:2))%3];setContextTab(next);event.currentTarget.ownerDocument.getElementById(`${windowId}-${next}-tab`)?.focus();}} key={id} onClick={()=>setContextTab(id)}>{label}</button>)}</div>}
              {/* Bias and coverage are named by their tab already. */}
              {(!nativeReaderAnalysis||contextTab==='analysis')&&<div className="reader-context-heading">
                <h2>{nativeReaderAnalysis ? 'Ask about this article' : 'Reader analysis'}</h2>
                <p className="reader-context-source">{nativeReaderAnalysis
                  ? modalData.savedReaderRecord ? 'Saved publisher text and analysis'
                  : /fallback|unresolved|feed-snippet|app-shell/i.test(displayArticle?.extractionMethod || '')
                    ? modalData.snippetOrigin === 'unified-memory' ? 'Using the text saved in Unified Memory' : 'Using the available publisher preview'
                    : `With context from ${readerSourceName(displayArticle?.siteName || modalData.source) || 'the open article'}`
                  : 'Questions and source analysis'}</p>
              </div>}


              {nativeReaderAnalysis&&contextTab==='bias'&&<div role="tabpanel" id={`${windowId}-bias-panel`} aria-labelledby={`${windowId}-bias-tab`}><React.Suspense fallback={<p>Opening publisher profile…</p>}><SourceAssessment article={modalData as Article}/></React.Suspense></div>}
              {nativeReaderAnalysis&&contextTab==='coverage'&&<div role="tabpanel" id={`${windowId}-coverage-panel`} aria-labelledby={`${windowId}-coverage-tab`}><React.Suspense fallback={<p>Opening related reporting…</p>}><ReaderCoverage article={modalData as Article} objectId={modalData.canonicalObjectId}/></React.Suspense></div>}
              <div hidden={nativeReaderAnalysis&&contextTab!=='analysis'} role={nativeReaderAnalysis?'tabpanel':undefined} id={`${windowId}-analysis-panel`} aria-labelledby={nativeReaderAnalysis?`${windowId}-analysis-tab`:undefined}>
              {!nativeReaderAnalysis && <output className="reader-model-provenance" aria-label="Reader analysis model">{analysis&&!analysisLoading&&!analysis.knowledge?.provenance?.modelRoute?'Result provider not recorded':readerModelStatus({running:analysisLoading,attemptedRoute:analysisAttemptedRoute,resultRoute:analysis?.knowledge?.provenance?.modelRoute,configuredRoute:readerConfiguredRoute})}<small>Choice is controlled in Settings → API providers.</small></output>}
              {analysisThinking && showNativeReasoning && (
                <div className="mb-4 shrink-0">
                  <React.Suspense fallback={null}><ModelThinkingPanel
                    thinking={analysisThinking}
                    status={analysisLoading ? 'streaming' : 'done'}
                  /></React.Suspense>
                </div>
              )}

              <div className="reader-context-tools">
                {modalData.savedReaderRecord?<p className="reader-note">Saved historical analysis. Open a current verified article before asking.</p>:<ReaderIntelPanel
                  readerKey={readerIntelKey}
                  readerKind="article"
                  readerData={modalData}
                  sourceSnapshot={readerIntelSnapshot}
                  requireCanonical={restrictedPreview}
                />}
              </div>

              {!nativeReaderAnalysis && <div className="reader-summary-controls">
                <div><strong>Message analysis</strong><small>{analysis?'Saved on this device':'Runs only when you choose Analyze'}</small></div>
                {summaryBusy ? <button type="button" onClick={()=>{summaryOwner.current?.abort();setSummaryError('Analysis cancelled.');}}>Stop</button> : <button type="button" disabled={loading||analysisLoading||!article} onClick={()=>void analyzeLocalSource()}><Sparkles size={14}/>{analysis?'Refresh analysis':'Analyze email'}</button>}
                {summaryError&&<p role="status">{summaryError}</p>}
              </div>}

              <section className={nativeReaderAnalysis ? 'reader-analysis-section' : undefined} aria-labelledby={nativeReaderAnalysis ? `${windowId}-summary-heading` : undefined}>
              {nativeReaderAnalysis && <header className="reader-summary-controls">
                <div>
                  <h3 id={`${windowId}-summary-heading`}>{analysis?.analysisDepth === 'extraction' ? 'Cached extraction & entities' : 'Summary & entities'}</h3>
                  {analysis ? (
                    <output className="reader-model-provenance" aria-label="Reader analysis model">
                      {!analysisLoading && !analysis.knowledge.provenance.modelRoute
                        ? 'Result provider not recorded'
                        : readerModelStatus({running:analysisLoading,attemptedRoute:analysisAttemptedRoute,resultRoute:analysis.knowledge.provenance.modelRoute,configuredRoute:readerConfiguredRoute})}
                      {!analysisLoading && analysis.execution?.effort && ` · ${analysis.execution.effort}`}
                      <small>{analysisLoading ? 'Refreshing analysis' : analysis.memoryRetention?.status === 'failed' ? 'Current analysis' : 'Saved analysis'}</small>
                    </output>
                  ) : previewOnly ? (
                    <small>{accessStatus?.offlineCopy ? 'Saved text only' : accessLimited || readerWordCount(article?.content) >= 100 ? 'Only a preview is available here. Open the publisher’s site or compare similar coverage.' : 'The publisher shows only a short preview, too short to summarize. A question can also search the web.'}</small>
                  ) : (
                    <small>{readerAnalysisPreferences(summaryPreferences).provider === 'codex'
                      ? `${modelName(readerAnalysisPreferences(summaryPreferences).model)} · ${readerAnalysisPreferences(summaryPreferences).effort} · a saved result opens at once`
                      : readerAnalysisPreferences(summaryPreferences).provider === 'openrouter' ? 'OpenRouter · analyze on request' : 'Gemini · analyze on request'}</small>
                  )}
                </div>
                {previewOnly ? <button type="button" onClick={()=>setContextTab('coverage')}><Newspaper size={14}/>Similar coverage</button> : !modalData.savedReaderRecord && (summaryBusy ? <button type="button" onClick={()=>{summaryOwner.current?.abort();setSummaryError('Analysis cancelled.');}}>Stop</button> : <button type="button" disabled={loading||analysisLoading||!article} onClick={()=>void analyzeArticle()}><Sparkles size={14}/>{analysis?.analysisDepth==='extraction'?'Run deeper analysis':analysis?'Refresh analysis':'Analyze article'}</button>)}
                <button type="button" aria-label="Article analysis settings" title="Article analysis settings" onClick={()=>useAppStore.getState().openWindow('settings','Settings',{initialTab:'system'},{width:880,height:720})}><Settings2 size={15}/></button>
                {summaryError&&<p role="status">{summaryError}</p>}
              </header>}

              {nativeReaderAnalysis && !analysis && displayArticle && <ReaderArticleGuide articleRoot={articleRoot} contentKey={displayArticle.htmlContent} parsed={viewMode === 'parsed'} onParsed={() => setViewMode('parsed')} byline={normalizeReaderByline(displayArticle.byline)} wordCount={readerWordCount(displayArticle.content)} />}

              {error ? (
                <p className="reader-context-status">There is no article text to analyze.</p>
              ) : analysisLoading && nativeReaderAnalysis ? (
              summaryBusy?<TaskRunCard surface="reader" title="Article analysis" status="Running" detail="Analyzing the publisher text…"/>:<p className="reader-context-status" role="status">Loading source text…</p>
            ) : analysisLoading ? (
              <p className="reader-context-status" role="status">{analysisStage}…</p>
            ) : analysisError ? (
              <div className="ge-card mb-8 p-5" role="alert">
                <p className="flex items-center gap-2 text-sm font-semibold text-(--ge-ink)"><ShieldAlert className="h-4 w-4 flex-none text-(--ge-ink-3)" aria-hidden="true" />The analysis did not run</p>
                <p className="mt-2 text-[13px] leading-relaxed text-(--ge-ink-2)">{analysisError}</p>
                <p className="mt-2 text-[13px] leading-relaxed text-(--ge-ink-3)">The article is still here. You can read it, search it, save it and send it.</p>
              </div>
            ) : analysis ? (
              <React.Suspense fallback={null}><ReaderAnalysisView analysis={analysis} /></React.Suspense>
            ) : null}
              </section>
              </div>
              {!modalData.savedReaderRecord&&<div className="reader-related-memory" hidden={contextTab!=='analysis'}><RelatedMemory featureId="global-feed" ownTitle={[displayArticle?.title, article?.title, modalData.title, modalData.originalTitle].filter(Boolean).join('\n')} article={{ articleId: modalData.canonicalArticleId, recordId: modalData.canonicalObjectId, url: getModalArticleUrl(modalData), titles: [displayArticle?.title, modalData.title, modalData.originalTitle].filter((title): title is string => typeof title === 'string' && Boolean(title.trim())) }} title="Related in Memory" /></div>}
          </aside>
          )}
        </div>
      </div>
    </WindowBase>
  );
}
