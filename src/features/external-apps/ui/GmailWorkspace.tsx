import { notifyConnectorChange, onConnectorChange } from '../../../platform/connectorChanges';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { lazy } from '../../../platform/lazyView';
import { createPortal } from 'react-dom';
import { AlertTriangle, Archive, CheckCircle2, Clock3, ChevronLeft, FileText, Inbox, LoaderCircle, Mail, RefreshCw, Search, Send, ShieldAlert, ShieldCheck, SquarePen, Star, Tag, Trash2 } from 'lucide-react';
import { gmailClient, type GmailWriteOutcome } from '../runtime/gmailClient';
import { prepareGmailHtml } from '../../../utils/sanitizeHtml';
import {
  evidenceStateText,
  externalAppsClient,
  type ExternalAppsClient,
  type GmailLabel,
  type GmailMessage,
  type GmailStatus,
  type GmailWriteSettings,
  type ConnectorEvidencePreview,
} from './client';
import { ProviderAvatar, ProviderGlyph, SignInAgain, needsSignIn } from './WorkspacePrimitives';
import { useWorkspacePane } from './useWorkspacePane';
import { WorkspaceHeaderControls } from './WorkspaceHeaderControls';
import GmailMapGrant from './GmailMapGrant';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
const GmailNeuralGrant = lazy(() => import('./GmailNeuralGrant'));

type WorkspaceProps = {
  client?: ExternalAppsClient;
  openResearchItem?: { id: string; sequence: number; mailboxKey?: string; citation?: boolean } | null;
  searchTarget?: HTMLElement | null;
  controlsTarget?: HTMLElement | null;
  onConnectionChange?: (state: 'checking' | 'connected' | 'disconnected' | 'unavailable') => void;
  onConnect?: () => void;
  /** Opens the sign-in step of an account that is still listed as connected. */
  onSignInAgain?: () => void;
  onDiscussMessage?: (message: GmailMessage) => void;
  onAttachToResearch?: (message: GmailMessage, partId: string, filename: string) => void;
  connectAction?: React.ReactNode;
  connectionRevision?: number;
};
type ComposerMode = 'new' | 'reply';
type ComposerOwner = { writeOwner: string; email: string; generation: string; mailboxKey?: string };
type Composition = { owner: ComposerOwner; mode: ComposerMode; replyTarget: Pick<GmailMessage, 'id' | 'subject' | 'from'> | null };
// One open composition per sender, held only while this page is mounted.
// Never evict another account's unsent text or reconciliation state.
const MAX_OPEN_COMPOSITIONS = 4;

function changedConnection(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'connection_changed') {
    notifyConnectorChange('gmail');
    return true;
  }
  return false;
}
type WriteOperation = 'send' | 'draft';
type WriteState =
  | { kind: 'idle' }
  | { kind: 'awaiting_approval' | 'executing'; operation: WriteOperation; approvalId: string }
  | { kind: 'unknown_external_outcome'; operation: WriteOperation; approvalId?: string }
  | { kind: 'sent'; messageId: string }
  | { kind: 'draft_saved'; draftId: string }
  | { kind: 'denied' | 'expired' | 'stale' | 'failed_before_send'; operation: WriteOperation; approvalId?: string }
  | { kind: 'submission_unknown'; operation: WriteOperation; message: string }
  | { kind: 'error'; message: string };

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'The Gmail request failed.';
}

function recipientList(value: string) {
  return value.split(/[\n,;]/).map((part) => part.trim()).filter(Boolean);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] || character);
}

function plainTextHtml(value: string) {
  return escapeHtml(value).replace(/\r?\n/g, '<br>');
}

function requestKey() {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `external-apps:${uuid || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

function sameMessage(left: GmailMessage, right: GmailMessage) {
  return left.id === right.id;
}

function formatDate(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
}

function senderPresentation(value?: string) {
  const raw = value?.trim() || 'Unknown sender';
  const match = raw.match(/^\s*\"?([^\"<>]+?)\"?\s*<([^<>]+)>\s*$/);
  return match
    ? { name: match[1].trim(), email: match[2].trim() }
    : { name: raw, email: '' };
}

function GmailMessageBody({ message, onAttachToResearch }: { message: GmailMessage; onAttachToResearch?: (message: GmailMessage, partId: string, filename: string) => void }) {
  const htmlRef = useRef<HTMLDivElement>(null);
  const [attachmentError, setAttachmentError] = useState('');
  const [showOriginal, setShowOriginal] = useState(false);
  const [hideImages, setHideImages] = useState(false);
  const [failedImages, setFailedImages] = useState<{ messageId: string; sources: string[] }>({ messageId: '', sources: [] });
  const partUrl = (partId: string) => `/api/connectors/gmail/messages/${encodeURIComponent(message.id)}/parts/${encodeURIComponent(partId)}?mailbox=${encodeURIComponent(message.mailboxKey || '')}`;
  const attachPart = (partId: string, filename: string) => {
    if (!message.readRevision || !message.mailboxKey) return setAttachmentError('Reopen this message before selecting an attachment.');
    if (message.labelIds.includes('DRAFT')) return setAttachmentError('A draft can change. Download the attachment to review its contents first.');
    setAttachmentError('');
    onAttachToResearch?.(message, partId, filename);
  };
  const prepared = useMemo(() => prepareGmailHtml(message.bodyHtml || '', !hideImages, failedImages.messageId === message.id ? failedImages.sources : [], !showOriginal, Object.fromEntries((message.attachments || []).filter(part => part.contentId && part.partId && part.mimeType.startsWith('image/')).map(part => [part.contentId!, `${partUrl(part.partId!)}&inline=1`]))), [message.bodyHtml, message.attachments, message.id, message.mailboxKey, hideImages, showOriginal, failedImages]);
  const failedImageCount = failedImages.messageId === message.id ? failedImages.sources.length : 0;
  useLayoutEffect(() => {
    const node = htmlRef.current;
    if (!node) return;
    const hideFailedImage = (event: Event) => {
      const target = event.target as HTMLElement;
      if (target.tagName !== 'IMG') return;
      const src = target.getAttribute('src');
      target.remove();
      if (src) setFailedImages((current) => ({ messageId: message.id, sources: [...new Set([...(current.messageId === message.id ? current.sources : []), src])] }));
    };
    node.addEventListener('error', hideFailedImage, true);
    return () => node.removeEventListener('error', hideFailedImage, true);
  }, [message.id, prepared.html]);
  const body = message.bodyText || message.snippet || 'No message body was returned.';
  return <>{prepared.html && <div className="mt-4 flex flex-wrap items-center gap-3 text-[11px] text-(--ge-ink-3)"><button type="button" onClick={() => setShowOriginal(value => !value)} className="font-semibold text-(--ge-accent) hover:text-(--ge-ink)">{showOriginal ? 'Reader view' : 'Original layout'}</button>{prepared.remoteImageCount > 0 && <button type="button" onClick={() => setHideImages(value => !value)} className="hover:text-(--ge-ink-2)">{hideImages ? 'Show images' : 'Hide images'}</button>}{failedImageCount > 0 && <span>{failedImageCount} unavailable</span>}</div>}{prepared.html
    ? <div ref={htmlRef} className={`external-gmail-rich-body mt-4 min-w-0 overflow-x-auto break-words text-sm leading-7 text-(--ge-ink-2) [&_a]:text-(--ge-accent) [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-(--ge-hair) [&_blockquote]:pl-3 [&_img]:max-w-full [&_table]:max-w-full${showOriginal ? '' : ' external-gmail-reader-mode'}`} dangerouslySetInnerHTML={{ __html: prepared.html }} />
    : <p className="mt-5 whitespace-pre-wrap break-words text-sm leading-7 text-(--ge-ink-2)">{body.split(/(https?:\/\/[^\s<>]+)/g).map((piece, index) => /^https?:\/\//i.test(piece)
    ? <a key={index} href={piece} target="_blank" rel="noopener noreferrer" className="text-(--ge-accent) underline break-all">{piece}</a>
    : piece)}</p>}
    {message.attachments && message.attachments.length > 0 && <section className="mt-5 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3" aria-label="Gmail attachments">
      <h5 className="text-xs font-semibold text-(--ge-ink-2)">Attachments ({message.attachments.length})</h5>
      <ul className="mt-2 space-y-1">{message.attachments.map((attachment, index) => <li key={`${attachment.filename}-${index}`} className="flex min-w-0 items-center gap-2 text-xs text-(--ge-ink-2)"><FileText className="h-4 w-4 shrink-0 text-(--ge-accent)" aria-hidden="true" />{attachment.partId ? <a href={partUrl(attachment.partId)} download className="min-w-0 break-words text-(--ge-accent) hover:underline" title={attachment.filename}>{attachment.filename}</a> : <span className="min-w-0 break-words" title={attachment.filename}>{attachment.filename}</span>}<span className="shrink-0 text-(--ge-ink-3)">{attachment.size ? `${Math.ceil(attachment.size / 1024)} KB` : 'Size unavailable'}</span>{onAttachToResearch && attachment.partId && <button type="button" disabled={!attachment.size || attachment.size > 8 * 1024 * 1024} onClick={() => attachPart(attachment.partId!, attachment.filename)} className="shrink-0 text-(--ge-accent) hover:underline disabled:opacity-40">Use in Research</button>}</li>)}</ul>
      {attachmentError && <p role="alert" className="mt-2 text-xs text-amber-200">{attachmentError}</p>}
    </section>}
  </>;
}

function labelGlyph(name: string) {
  const label = name.toLowerCase();
  const className = 'h-4 w-4 shrink-0';
  if (label.includes('inbox')) return <Inbox className={className} aria-hidden="true" />;
  if (label.includes('star')) return <Star className={className} aria-hidden="true" />;
  if (label.includes('snooz')) return <Clock3 className={className} aria-hidden="true" />;
  if (label.includes('sent')) return <Send className={className} aria-hidden="true" />;
  if (label.includes('draft')) return <FileText className={className} aria-hidden="true" />;
  if (label.includes('all mail')) return <Archive className={className} aria-hidden="true" />;
  if (label.includes('spam')) return <ShieldAlert className={className} aria-hidden="true" />;
  if (label.includes('trash')) return <Trash2 className={className} aria-hidden="true" />;
  return <Tag className={className} aria-hidden="true" />;
}

function StatusPill({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'green' | 'amber' | 'red' | 'slate' }) {
  const colors = {
    green: 'border-[rgba(130,170,210,.22)] bg-[rgba(60,110,150,.18)] text-[#cfe2f3]',
    amber: 'border-amber-300/25 bg-amber-300/10 text-amber-100',
    red: 'border-rose-300/25 bg-rose-300/10 text-rose-200',
    slate: 'border-white/10 bg-white/5 text-slate-300',
  };
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold ${colors[tone]}`}>{children}</span>;
}

function Notice({ title, children, tone = 'info' }: { title: string; children: React.ReactNode; tone?: 'info' | 'warning' | 'error' | 'success' }) {
  const colors = {
    info: 'border-cyan-300/15 bg-cyan-300/[0.06] text-cyan-50',
    warning: 'border-amber-300/20 bg-amber-300/[0.06] text-amber-50',
    error: 'border-rose-300/20 bg-rose-300/[0.06] text-rose-50',
    success: 'border-[rgba(130,170,210,.22)] bg-[rgba(60,110,150,.18)] text-[#cfe2f3]',
  };
  return (
    <section className={`rounded-2xl border p-4 ${colors[tone]}`} role={tone === 'error' ? 'alert' : 'status'}>
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="mt-1.5 text-xs leading-5 text-(--ge-ink-2)">{children}</div>
    </section>
  );
}

function Panel({ children, className = '', style }: { children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  return <section className={`min-w-0 rounded-2xl border border-(--ge-hair) [background:var(--ge-inset)] ${className}`} style={style}>{children}</section>;
}

export default function GmailWorkspace({ client = externalAppsClient, openResearchItem = null, searchTarget = null, controlsTarget = null, onConnectionChange, onConnect, onSignInAgain, onDiscussMessage, onAttachToResearch, connectAction, connectionRevision = 0 }: WorkspaceProps) {
  const pane = useWorkspacePane();
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [readSettings, setReadSettings] = useState<{ readEnabled: boolean; labelsEnabled: boolean; mailboxKey?: string } | null>(null);
  const [readSettingsLoading, setReadSettingsLoading] = useState(true);
  const [readSettingsError, setReadSettingsError] = useState('');
  const [writeSettings, setWriteSettings] = useState<GmailWriteSettings | null>(null);
  const [writeSettingsError, setWriteSettingsError] = useState('');
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [confirmReadEnable, setConfirmReadEnable] = useState(false);
  const [confirmWriteEnable, setConfirmWriteEnable] = useState(false);

  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [selectedLabelId, setSelectedLabelId] = useState('INBOX');
  const [labelsLoaded, setLabelsLoaded] = useState(false);
  const [messages, setMessages] = useState<GmailMessage[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>();
  const [selectedMessage, setSelectedMessage] = useState<GmailMessage | null>(null);
  const [threadMessages, setThreadMessages] = useState<GmailMessage[] | null>(null);
  const [citationReaderRequested, setCitationReaderRequested] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [labelsLoading, setLabelsLoading] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messageLoading, setMessageLoading] = useState(false);
  const [threadLoading, setThreadLoading] = useState(false);
  const [readError, setReadError] = useState(''), [refused, setRefused] = useState('');
  const failRead = (error: unknown) => { if (changedConnection(error)) return; setReadError(errorText(error)); setRefused(needsSignIn(error) ? errorText(error) : ''); };
  const [compositions, setCompositions] = useState<Composition[]>([]);
  const [composerReturnToReader, setComposerReturnToReader] = useState(false);
  const composerWasOpenRef = useRef(false);
  const composerFocusFrameRef = useRef<number | null>(null);
  const readerFocusRef = useRef<HTMLHeadingElement>(null);
  const [evidenceReview, setEvidenceReview] = useState<{ previewToken: string; preview: ConnectorEvidencePreview } | null>(null);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [vaultPreparing, setVaultPreparing] = useState(false);
  const [vaultRestartRequired, setVaultRestartRequired] = useState(false);
  const [evidenceNotice, setEvidenceNotice] = useState('');
  const [savedMapEvidence, setSavedMapEvidence] = useState<{sourceId:string;messageId:string;contentRevision:string;title:string}|null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const readRequestId = useRef(0);
  const detailRequestId = useRef(0);
  const citationRequestRef = useRef<AbortController | null>(null);
  const researchCitationSequenceRef = useRef(0);
  const evidenceRequestId = useRef(0);

  const overviewRequestId = useRef(0);
  const loadOverview = useCallback(async (signal?: AbortSignal) => {
    const requestId = ++overviewRequestId.current;
    setStatusLoading(true);
    setReadSettingsLoading(true);
    setStatusError('');
    setReadSettingsError('');
    setWriteSettingsError('');
    const [statusResult, readSettingsResult, writeSettingsResult] = await Promise.allSettled([
      client.gmailStatus(signal),
      client.gmailReadSettings(signal),
      client.gmailWriteSettings(signal),
    ]);
    if (signal?.aborted || requestId !== overviewRequestId.current) return;
    if (statusResult.status === 'fulfilled') setStatus(statusResult.value);
    else {
      setStatus(null);
      setStatusError(errorText(statusResult.reason));
    }
    if (readSettingsResult.status === 'fulfilled') setReadSettings(readSettingsResult.value);
    else {
      setReadSettings(null);
      setReadSettingsError(errorText(readSettingsResult.reason));
    }
    if (writeSettingsResult.status === 'fulfilled') setWriteSettings(writeSettingsResult.value);
    else {
      setWriteSettings(null);
      setWriteSettingsError(errorText(writeSettingsResult.reason));
    }
    setStatusLoading(false);
    setReadSettingsLoading(false);
  }, [client]);

  useLayoutEffect(() => {
    const controller = new AbortController();
    setConfirmReadEnable(false);
    setConfirmWriteEnable(false);
    void loadOverview(controller.signal);
    return () => controller.abort();
  }, [loadOverview, refreshKey, connectionRevision]);

  const mailboxKey = readSettings?.mailboxKey;
  const operatorReadsEnabled = Boolean(readSettings?.readEnabled && readSettings?.labelsEnabled);
  const partialReadSetting = Boolean(readSettings && readSettings.readEnabled !== readSettings.labelsEnabled);
  const operatorWritesEnabled = Boolean(writeSettings?.sendEnabled && writeSettings?.draftEnabled);
  const partialWriteSetting = Boolean(writeSettings && writeSettings.sendEnabled !== writeSettings.draftEnabled);
  const oauthReadEnabled = status?.readEnabled === true;
  const ready = Boolean(!statusLoading && !readSettingsLoading && status?.connected);
  const readAccess = ready && oauthReadEnabled && operatorReadsEnabled && !readSettingsError;
  const mailboxMatched = Boolean(mailboxKey && /^[a-f0-9]{64}$/.test(mailboxKey) && mailboxKey === status?.mailboxKey);
  const canRead = readAccess && mailboxMatched && !settingsBusy;
  const email = status?.accountEmail?.trim().toLowerCase();
  const generation = status?.connectionGeneration?.trim();
  // A compose-only connection has no mailbox key. A conflicting inbox
  // snapshot, however, cannot identify a safe sender on this page.
  const ownerConflict = readAccess && !mailboxMatched;
  const writeOwner = ready && !ownerConflict && email && generation && status?.writeOwner && /^[a-f0-9]{64}$/.test(status.writeOwner)
    ? status.writeOwner : undefined;
  const canSend = Boolean(writeOwner && status?.sendEnabled);
  const canSaveDraft = Boolean(writeOwner && status?.composeEnabled);
  const checking = statusLoading || readSettingsLoading;
  const activeComposition = writeOwner ? compositions.find(item => item.owner.email === email) : checking ? compositions.at(-1) : undefined;
  const composerMode = activeComposition?.mode;
  const atCapacity = !activeComposition && compositions.length >= MAX_OPEN_COMPOSITIONS;
  const canCompose = !atCapacity && (canSend || canSaveDraft);
  useEffect(() => {
    onConnectionChange?.(statusLoading ? 'checking' : statusError ? 'unavailable' : status?.connected ? 'connected' : 'disconnected');
  }, [onConnectionChange, statusLoading, statusError, status?.connected]);

  useEffect(() => {
    if (composerFocusFrameRef.current !== null) {
      window.cancelAnimationFrame(composerFocusFrameRef.current);
      composerFocusFrameRef.current = null;
    }
    if (composerMode) {
      composerWasOpenRef.current = true;
      return;
    }
    if (!composerWasOpenRef.current) return;
    composerWasOpenRef.current = false;
    if (!composerReturnToReader || (!selectedMessage && !labelsLoaded)) return;
    composerFocusFrameRef.current = window.requestAnimationFrame(() => {
      composerFocusFrameRef.current = null;
      const heading = readerFocusRef.current;
      if (heading?.isConnected && heading.getClientRects().length) heading.focus({ preventScroll: true });
    });
    return () => {
      if (composerFocusFrameRef.current !== null) window.cancelAnimationFrame(composerFocusFrameRef.current);
      composerFocusFrameRef.current = null;
    };
  }, [composerMode, composerReturnToReader, labelsLoaded, selectedMessage]);

  useEffect(() => () => {
    if (composerFocusFrameRef.current !== null) window.cancelAnimationFrame(composerFocusFrameRef.current);
    citationRequestRef.current?.abort();
  }, []);
  const evidenceText = selectedMessage?.bodyText || '';
  const canReviewEvidence = Boolean(canRead && status?.evidenceSaveEnabled === true
    && selectedMessage && !messageLoading && evidenceText.trim() && !evidenceBusy);
  const selectedLabel = useMemo(() => labels.find((label) => label.id === selectedLabelId), [labels, selectedLabelId]);

  const clearReadData = useCallback(() => {
    pane.closeDetail();
    readRequestId.current += 1;
    detailRequestId.current += 1;
    citationRequestRef.current?.abort();
    citationRequestRef.current = null;
    evidenceRequestId.current += 1;
    setLabelsLoading(false); setMessagesLoading(false); setMessageLoading(false); setThreadLoading(false);
    setLabels([]);
    setLabelsLoaded(false);
    setMessages([]);
    setNextPageToken(undefined);
    setSelectedMessage(null);
    setThreadMessages(null);
    setCitationReaderRequested(false);
    setEvidenceReview(null);
    setEvidenceNotice('');
    setEvidenceBusy(false);
    setReadError('');
  }, [pane.closeDetail]);

  // An A → B switch can leave both read switches enabled. Retire all account-owned UI before paint.
  const currentOwner = canRead ? JSON.stringify([status?.accountEmail, status?.connectionGeneration, mailboxKey]) : '';
  const previousOwner = useRef('');
  const invalidate = useCallback(() => {
    clearReadData(); setSavedMapEvidence(null);
    setSearchInput(''); setActiveQuery(''); setSelectedLabelId('INBOX'); setRefused('');
  }, [clearReadData]);
  useLayoutEffect(() => {
    if (previousOwner.current !== currentOwner) invalidate();
    previousOwner.current = currentOwner;
  }, [currentOwner, invalidate]);
  useLayoutEffect(() => onConnectorChange('gmail', () => {
    ++overviewRequestId.current;
    invalidate(); setReadSettings(null); setStatus(null); setStatusLoading(true);
    setRefreshKey(value => value + 1);
  }), [invalidate]);

  const handleReadToggle = async () => {
    if (!readSettings || readSettingsLoading || settingsBusy) return;
    if (operatorReadsEnabled || partialReadSetting) {
      setSettingsBusy(true);
      clearReadData();
      try {
        const updated = await client.setGmailReadEnabled(false);
        setReadSettings(updated);
        notifyConnectorChange('gmail');
        setReadSettingsError('');
        if (updated.readEnabled || updated.labelsEnabled) {
          setReadSettingsError('The server did not turn off both Gmail read capabilities. Mail remains hidden until the state is resolved.');
        }
      } catch (error) {
        setReadSettingsError(errorText(error));
      } finally {
        setSettingsBusy(false);
      }
      return;
    }
    if (!status?.connected) return;
    setConfirmReadEnable(true);
  };

  const confirmEnableReads = async () => {
    if (settingsBusy || !status?.connected) return;
    setSettingsBusy(true);
    setReadSettingsError('');
    try {
      const updated = await client.setGmailReadEnabled(true);
      setReadSettings(updated);
      notifyConnectorChange('gmail');
      if (!updated.readEnabled || !updated.labelsEnabled) {
        setReadSettingsError('The server did not enable both Gmail read capabilities. No mailbox request was made.');
      } else {
        setConfirmReadEnable(false);
      }
    } catch (error) {
      setReadSettingsError(errorText(error));
    } finally {
      setSettingsBusy(false);
    }
  };

  const handleWriteToggle = async () => {
    if (!writeSettings || settingsBusy) return;
    if (operatorWritesEnabled || partialWriteSetting) {
      setSettingsBusy(true);
      setConfirmWriteEnable(false);
      try {
        const updated = await client.setGmailWriteEnabled(false);
        setWriteSettings(updated);
        setWriteSettingsError(updated.sendEnabled || updated.draftEnabled
          ? 'The server did not disable both Gmail write proposals. Compose remains unavailable until this is resolved.' : '');
      } catch (error) { setWriteSettingsError(errorText(error)); }
      finally { setSettingsBusy(false); }
      return;
    }
    if (status?.connected) setConfirmWriteEnable(true);
  };

  const confirmEnableWrites = async () => {
    if (settingsBusy || !status?.connected) return;
    setSettingsBusy(true);
    setWriteSettingsError('');
    try {
      const updated = await client.setGmailWriteEnabled(true);
      setWriteSettings(updated);
      if (!updated.sendEnabled || !updated.draftEnabled) {
        setWriteSettingsError('The server did not enable both Gmail approval capabilities. No write was submitted.');
      } else setConfirmWriteEnable(false);
    } catch (error) { setWriteSettingsError(errorText(error)); }
    finally { setSettingsBusy(false); }
  };

  const loadMessages = useCallback(async (options: { labelId?: string; query?: string; pageToken?: string; append?: boolean } = {}) => {
    if (!canRead) return;
    const requestId = ++readRequestId.current;
    const detailRequestAtStart = detailRequestId.current;
    const labelId = options.labelId ?? selectedLabelId;
    const query = options.query ?? activeQuery;
    setMessagesLoading(true);
    setReadError('');
    try {
      const result = await client.gmailSearch({
        limit: 25,
        ...(query.trim() ? { query: query.trim() } : {}),
        ...(labelId ? { labelIds: [labelId] } : {}),
        ...(options.pageToken ? { pageToken: options.pageToken } : {}),
      }, undefined, mailboxKey);
      if (requestId !== readRequestId.current) return;
      setMessages((current) => options.append
        ? [...current.filter((message) => !result.messages.some((next) => sameMessage(message, next))), ...result.messages]
        : result.messages);
      setNextPageToken(result.nextPageToken);
      setActiveQuery(query);
      if (detailRequestId.current === detailRequestAtStart) {
        setSelectedMessage(null);
        setThreadMessages(null);
        setCitationReaderRequested(false);
        evidenceRequestId.current += 1;
        setEvidenceReview(null);
        setEvidenceNotice('');
      }
    } catch (error) {
      if (requestId === readRequestId.current) failRead(error);
    } finally {
      if (requestId === readRequestId.current) setMessagesLoading(false);
    }
  }, [activeQuery, canRead, client, selectedLabelId, mailboxKey]);

  const loadInbox = async () => {
    if (!canRead) return;
    clearReadData();
    const requestId = ++readRequestId.current;
    setLabelsLoading(true);
    setReadError('');
    try {
      const loadedLabels = await client.gmailLabels(undefined, mailboxKey);
      if (requestId !== readRequestId.current) return;
      const inbox = loadedLabels.find((label) => label.id === 'INBOX');
      const firstLabel = inbox || loadedLabels[0];
      setLabels(loadedLabels);
      setLabelsLoaded(true);
      setSelectedLabelId(firstLabel?.id || '');
      setLabelsLoading(false);
      if (firstLabel) await loadMessages({ labelId: firstLabel.id, query: '' });
      else setReadError('Gmail returned no labels. No inbox list was requested.');
    } catch (error) {
      if (requestId === readRequestId.current) failRead(error);
    } finally {
      if (requestId === readRequestId.current) setLabelsLoading(false);
    }
  };

  const openMessage = async (message: GmailMessage) => {
    if (!canRead) return;
    pane.openDetail();
    citationRequestRef.current?.abort();
    citationRequestRef.current = null;
    const requestId = ++detailRequestId.current;
    evidenceRequestId.current += 1;
    setEvidenceReview(null);
    setEvidenceNotice('');
    setSelectedMessage(message);
    setThreadMessages(null);
    setCitationReaderRequested(false);
    setMessageLoading(true);
    setReadError('');
    try {
      const result = await client.gmailMessage(message.id, {
        labelIds: selectedLabelId ? [selectedLabelId] : undefined,
        includeBody: true,
      }, undefined, mailboxKey);
      if (requestId !== detailRequestId.current) return;
      setSelectedMessage(result.message);
      if (!result.message) setReadError('This message is no longer available under the selected label.');
    } catch (error) {
      if (requestId === detailRequestId.current) failRead(error);
    } finally {
      if (requestId === detailRequestId.current) setMessageLoading(false);
    }
  };

  const openThread = async () => {
    if (!canRead || !selectedMessage) return;
    citationRequestRef.current?.abort();
    citationRequestRef.current = null;
    const requestId = ++detailRequestId.current;
    setThreadLoading(true);
    setReadError('');
    try {
      const result = await client.gmailThread(selectedMessage.threadId, {
        labelIds: selectedLabelId ? [selectedLabelId] : undefined,
        includeBody: true,
      }, undefined, mailboxKey);
      if (requestId === detailRequestId.current) setThreadMessages(result.messages);
    } catch (error) {
      if (requestId === detailRequestId.current) failRead(error);
    } finally {
      if (requestId === detailRequestId.current) setThreadLoading(false);
    }
  };

  const openResearchCitation = useCallback(async (item: { id: string; sequence: number; mailboxKey?: string; citation?: boolean }) => {
    if (statusLoading || readSettingsLoading || !item.id || !Number.isSafeInteger(item.sequence) || item.sequence <= researchCitationSequenceRef.current) return;
    researchCitationSequenceRef.current = item.sequence;
    if (composerMode) {
      setReadError('Close the Gmail composer before opening a research citation. Your draft or reply remains unchanged; select the citation again after closing it.');
      return;
    }
    citationRequestRef.current?.abort();
    citationRequestRef.current = null;
    setCitationReaderRequested(true);
    setThreadMessages(null);
    setThreadLoading(false);
    setReadError('');
    evidenceRequestId.current += 1;
    setEvidenceReview(null);
    setEvidenceNotice('');
    setEvidenceBusy(false);
    pane.openDetail();

    if ((item.citation || item.mailboxKey) && (!item.mailboxKey || item.mailboxKey !== mailboxKey)) {
      setSelectedMessage(null); setMessageLoading(false);
      setReadError('Gmail access changed. Choose the message again in the current inbox.');
      return;
    }
    if (!canRead) {
      setSelectedMessage(null);
      setMessageLoading(false);
      setReadError('This cited message was not opened because Gmail read access is not currently granted. No provider request was made.');
      return;
    }

    const controller = new AbortController();
    citationRequestRef.current = controller;
    const requestId = ++detailRequestId.current;
    setSelectedMessage(null);
    setMessageLoading(true);
    try {
      // Citation reads use the same connector gateway as the mailbox reader; research retrieval remains metadata/snippet-only.
      const result = await client.gmailMessage(item.id, { includeBody: true }, controller.signal, mailboxKey);
      if (controller.signal.aborted || requestId !== detailRequestId.current) return;
      setSelectedMessage(result.message);
      if (!result.message) setReadError('This cited message is unavailable or outside the currently granted Gmail labels.');
    } catch (error) {
      if (!controller.signal.aborted && requestId === detailRequestId.current) failRead(error);
    } finally {
      if (requestId === detailRequestId.current) {
        citationRequestRef.current = null;
        setMessageLoading(false);
      }
    }
  }, [canRead, client, composerMode, pane.openDetail, mailboxKey, statusLoading, readSettingsLoading]);

  useEffect(() => {
    if (openResearchItem) void openResearchCitation(openResearchItem);
  }, [openResearchItem?.id, openResearchItem?.sequence, openResearchCitation]);

  const selectLabel = (labelId: string) => {
    setSelectedLabelId(labelId);
    setActiveQuery('');
    setSearchInput('');
    setThreadMessages(null);
    void loadMessages({ labelId, query: '' });
  };

  const submitSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = searchInput.trim();
    setActiveQuery(query);
    void loadMessages({ labelId: selectedLabelId || undefined, query });
  };

  const openComposer = (mode: ComposerMode, message?: GmailMessage | null) => {
    if (composerMode || !canCompose || !writeOwner || !email || !generation) return;
    if (mode === 'reply' && (!canRead || !message || !mailboxKey || (message.mailboxKey && message.mailboxKey !== mailboxKey))) return;
    const owner = { writeOwner, email, generation, ...(mode === 'reply' ? { mailboxKey } : {}) };
    const replyTarget = mode === 'reply' && message ? { id: message.id, subject: message.subject, from: message.from } : null;
    setCompositions(items => items.length >= MAX_OPEN_COMPOSITIONS || items.some(item => item.owner.email === email)
      ? items : [...items, { owner, mode, replyTarget }]);
    const returnToReader = mode === 'reply' || pane.detailOpen;
    setComposerReturnToReader(returnToReader);
    if (!pane.detailOpen) pane.openDetail();
  };

  const closeComposer = () => {
    if (!activeComposition || !writeOwner || activeComposition.owner.email !== email) return;
    setCompositions(items => items.filter(item => item !== activeComposition));
    if (composerReturnToReader && (selectedMessage || labelsLoaded)) {
      if (!pane.detailOpen) pane.openDetail();
    } else pane.closeDetail();
  };

  const reviewEvidence = async () => {
    if (!canReviewEvidence || !selectedMessage) return;
    const requestId = ++evidenceRequestId.current;
    setEvidenceBusy(true);
    setEvidenceReview(null);
    setEvidenceNotice('');
    try {
      const review = await client.previewGmailEvidence(selectedMessage.id, undefined, mailboxKey);
      if (requestId !== evidenceRequestId.current) return;
      setEvidenceReview(review);
      setEvidenceNotice('The server re-fetched this message from Gmail. Review the exact plain-text selection and policy below. Nothing is saved until you confirm.');
    } catch (error) {
      if (requestId === evidenceRequestId.current && !changedConnection(error)) setEvidenceNotice(errorText(error));
    } finally {
      if (requestId === evidenceRequestId.current) setEvidenceBusy(false);
    }
  };

  const prepareEvidenceVault = async () => {
    if (vaultPreparing) return;
    setVaultPreparing(true);
    setEvidenceNotice('');
    try {
      await client.prepareEvidenceVault();
      setVaultRestartRequired(true);
      setEvidenceNotice('The existing local vault key is ready in .env.local. Restart God’s Eye to enable evidence review. No email was saved.');
    } catch (error) {
      setEvidenceNotice(errorText(error));
    } finally {
      setVaultPreparing(false);
    }
  };

  const confirmEvidenceSave = async () => {
    if (!canRead || !evidenceReview || evidenceBusy) return;
    const requestId = ++evidenceRequestId.current;
    setEvidenceBusy(true);
    setEvidenceNotice('');
    try {
      const receipt = await client.saveGmailEvidence(evidenceReview.previewToken, evidenceReview.preview.previewDigest, undefined, mailboxKey);
      if (requestId !== evidenceRequestId.current) return;
      if (receipt.state === 'created' || receipt.state === 'reused') setSavedMapEvidence({sourceId:receipt.sourceId,messageId:evidenceReview.preview.remoteId,contentRevision:receipt.contentRevision,title:evidenceReview.preview.title});
      setEvidenceReview(null);
      setEvidenceNotice(`${evidenceStateText(receipt.state)} The Reader does not analyze it.`);
    } catch (error) {
      if (requestId === evidenceRequestId.current && !changedConnection(error)) setEvidenceNotice(errorText(error));
    } finally {
      if (requestId === evidenceRequestId.current) setEvidenceBusy(false);
    }
  };

  const refreshOverview = () => setRefreshKey((value) => value + 1);
  const searchForm = <form className="flex h-full w-full items-center gap-2" onSubmit={submitSearch}>
    <label className="sr-only" htmlFor="gmail-search">Search Gmail</label>
    <Search className="h-4 w-4 shrink-0 text-(--ge-ink-3)" aria-hidden="true" />
    <input id="gmail-search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)}
      placeholder={labelsLoaded ? 'Search Gmail' : 'Load inbox first'} maxLength={500}
      disabled={!canRead || !labelsLoaded}
      className="min-w-0 flex-1 bg-transparent text-xs text-(--ge-ink) outline-none placeholder:text-(--ge-ink-3) disabled:cursor-not-allowed" />
    <button type="submit" disabled={!canRead || !labelsLoaded || messagesLoading} className="ge-btn ge-btn-icon" aria-label="Search Gmail">
      <Search className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  </form>;

  return (
    <div className="external-workspace external-gmail-workspace">
      {searchTarget ? createPortal(searchForm, searchTarget) : labelsLoaded ? searchForm : null}
      <WorkspaceHeaderControls target={controlsTarget}>
      <div className="external-workspace-toolbar">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={refreshOverview} disabled={statusLoading || readSettingsLoading}
            className="ge-btn ge-btn-small">
            <RefreshCw className={`h-3.5 w-3.5 ${statusLoading ? 'animate-spin' : ''}`} aria-hidden="true" /><span className="external-action-label">Refresh status</span>
          </button>
          <button type="button" onClick={() => openComposer('new')} disabled={!canCompose || Boolean(composerMode)}
            className="ge-btn ge-btn-small">
            <SquarePen className="h-3.5 w-3.5" aria-hidden="true" /><span className="external-action-label">Compose</span>
          </button>
        </div>
      </div>

      <details className="external-access-settings" open={controlsTarget ? undefined : !canRead}>
        <summary className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          <span>Gmail read access</span>
          {readSettingsLoading ? <StatusPill>Loading</StatusPill>
            : readSettingsError || statusError || !readSettings || (readAccess && !mailboxMatched) ? <StatusPill tone="amber">Unknown</StatusPill>
              : operatorReadsEnabled ? <StatusPill tone="green">On</StatusPill>
              : partialReadSetting ? <StatusPill tone="amber">Mixed · fail-closed</StatusPill>
                : <StatusPill tone="amber">Off</StatusPill>}
        </summary>
        <div className="external-access-panel">
          <div className="flex flex-wrap items-center gap-2 text-xs text-(--ge-ink-3)">
            <ProviderGlyph provider="gmail" />
            <span>{statusLoading ? 'Checking connection' : statusError || !status ? 'Connection unavailable' : status.connected ? 'Connected' : 'Disconnected'}</span>
            {status?.accountEmail && <span className="break-all">{status.accountEmail}</span>}
            {statusError && <span className="text-rose-200" role="status">{statusError}</span>}
            {!statusLoading && status && !status.connected && <span className="text-amber-100" role="status">No inbox request was made.</span>}
            {status?.connected && !status.readEnabled && <span className="text-amber-100" role="status">Reconnect with read scope to browse mail.</span>}
          </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-(--ge-hair) pt-2">
          <p className="max-w-3xl text-xs leading-5 text-(--ge-ink-3)">
            Reads are bounded to explicit label, search, and message actions. Mail stays in this page session; there is no background polling or automatic memory ingest. Enabling this setting does not grant OAuth scope.
          </p>
          <button type="button" role="switch" aria-checked={operatorReadsEnabled} aria-label="Gmail read access"
            onClick={handleReadToggle}
            disabled={readSettingsLoading || settingsBusy || !readSettings || (!status?.connected && !operatorReadsEnabled && !partialReadSetting) || Boolean(readSettingsError)}
            className={`inline-flex shrink-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${operatorReadsEnabled ? 'border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-accent)' : 'border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-ink-2)'}`}>
            <span className={`relative h-4 w-7 rounded-full transition ${operatorReadsEnabled ? '[background:var(--ge-inset)]' : '[background:var(--ge-inset)]'}`} aria-hidden="true">
              <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition ${operatorReadsEnabled ? 'left-[14px]' : 'left-0.5'}`} />
            </span>
            {settingsBusy ? 'Updating…' : operatorReadsEnabled || partialReadSetting ? 'Disable reads' : 'Enable reads'}
          </button>
        </div>
        {readSettingsError && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-rose-100" role="alert">
          <span>{readSettingsError}</span>
          <button type="button" onClick={refreshOverview} className="ge-btn ge-btn-small ge-btn-danger">Retry setting</button>
        </div>}
        {writeSettingsError && <p className="mt-2 text-xs text-amber-200" role="status">Gmail send/draft approval setting is unknown: {writeSettingsError}</p>}
        {partialReadSetting && <p className="mt-2 text-xs text-amber-200">Only one of the two reading switches is on. Nothing is read until both are on.</p>}
        {confirmReadEnable && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200/20 bg-amber-200/[0.05] p-3" role="group" aria-label="Confirm Gmail read access">
          <p className="min-w-[16rem] flex-1 text-xs leading-5 text-(--ge-ink-2)">Let the app read your Gmail labels and messages? It asks Gmail only when you choose Load inbox, search, or open a message.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={confirmEnableReads} disabled={settingsBusy || !status?.connected}
              className="ge-btn ge-btn-small">
              {settingsBusy ? 'Enabling…' : 'Confirm Gmail read access'}
            </button>
            <button type="button" onClick={() => setConfirmReadEnable(false)} disabled={settingsBusy}
              className="ge-btn ge-btn-small">Cancel</button>
          </div>
        </div>}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-(--ge-hair) pt-3">
          <p className="text-xs text-(--ge-ink-2)">Send and Save draft act immediately when you ask. Google authorization is still required.</p>
        </div>
        <details className="mt-3"><summary className="text-xs text-(--ge-ink-3)">Advanced · reviewed automation writes</summary>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-(--ge-hair) pt-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-(--ge-ink-2)">Gmail drafts and sends <StatusPill tone={operatorWritesEnabled ? 'green' : 'amber'}>{operatorWritesEnabled ? 'On' : 'Off'}</StatusPill></p>
            <p className="mt-1 text-xs leading-5 text-(--ge-ink-3)">These settings apply to reviewed mission and automation writes. The interactive composer sends directly.</p>
            {status?.connected && (!status.sendEnabled || !status.composeEnabled) && <p className="mt-1 text-xs text-amber-200">Google has not granted the required send/compose scope. Reconnect Gmail from Connections before enabling writes.</p>}
            {partialWriteSetting && <p className="mt-1 text-xs text-amber-200">Write capabilities disagree. Compose remains blocked until both are enabled or disabled together.</p>}
          </div>
          <button type="button" role="switch" aria-checked={operatorWritesEnabled} aria-label="Gmail write proposals"
            onClick={() => void handleWriteToggle()} disabled={!writeSettings || settingsBusy || !status?.connected || (!operatorWritesEnabled && (!status.sendEnabled || !status.composeEnabled))}
            className="ge-btn ge-btn-small shrink-0">
            {settingsBusy ? 'Updating…' : operatorWritesEnabled || partialWriteSetting ? 'Disable write proposals' : 'Enable write proposals'}
          </button>
        </div>
        {confirmWriteEnable && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200/20 bg-amber-200/[0.05] p-3" role="group" aria-label="Confirm Gmail write proposals">
          <p className="min-w-[16rem] flex-1 text-xs leading-5 text-(--ge-ink-2)">Allow this app to propose Gmail drafts and sends. Every individual write still needs your review and approval; enabling this does not send anything.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void confirmEnableWrites()} disabled={settingsBusy} className="ge-btn ge-btn-small">Confirm write proposals</button>
            <button type="button" onClick={() => setConfirmWriteEnable(false)} disabled={settingsBusy} className="ge-btn ge-btn-small">Cancel</button>
          </div>
        </div>}
        </details>
        </div>
      </details>
      </WorkspaceHeaderControls>

      {!statusLoading && !labelsLoaded && !composerMode && !citationReaderRequested && (!status?.connected || !operatorReadsEnabled || !status.readEnabled) && <div className="external-connect-empty">
        <ProviderGlyph provider="gmail" />
        <h2>{statusError ? 'Connection status unavailable' : status?.connected ? 'Gmail is connected' : 'Connect your Gmail'}</h2>
        <p>{statusError || (status?.connected ? 'Your mail stays private. Enable read access above, then choose Load inbox to browse it.' : 'Connect securely with Google. Your mail is not loaded, shared with an agent, or saved to memory just by connecting.')}</p>
        {connectAction || (onConnect && <button type="button" onClick={onConnect} className="external-header-action">{status?.connected ? 'Connection details' : 'Connect Gmail'}</button>)}
      </div>}

      {!checking && !activeComposition && compositions.length > 0 && <Notice title="Gmail work held on this page" tone="warning">
        Return to the original account to recover your text. Closing this page will discard unsaved work.
        {atCapacity && <p>Close an earlier composition in its original account before starting another.</p>}
      </Notice>}
      {ownerConflict && <Notice title="Gmail account could not be verified" tone="warning">
        Refresh status before opening the inbox. No mailbox request was made.
        <button type="button" onClick={refreshOverview} className="ge-btn ge-btn-small ml-2">Check account</button>
      </Notice>}
      {ready && !ownerConflict && !writeOwner && (status?.sendEnabled || status?.composeEnabled) && <Notice title="Sender unavailable" tone="warning">
        Check the Gmail connection before composing a message.
      </Notice>}
      {canCompose && <p className="flex shrink-0 items-center gap-1.5 text-[11px] text-(--ge-ink-3)">
        <CheckCircle2 className="h-3.5 w-3.5 text-[#9fc3e0]" aria-hidden="true" /> Send acts immediately. A pending approval is still waiting for confirmation.
      </p>}

      {readError && <Notice title="Gmail read did not complete" tone="error">{readError}{readError === refused && <div><SignInAgain onConnect={onSignInAgain || onConnect} /></div>}</Notice>}

      {canRead && !composerMode && !labelsLoaded && (
        <div className="external-connect-empty">
          <ProviderGlyph provider="gmail" />
          <h2>Inbox is ready when you are</h2>
          <p>Nothing has been read yet. Load your folders and the first page of your inbox.</p>
          <button type="button" onClick={loadInbox} disabled={labelsLoading} className="ge-btn ge-btn-primary">
            {labelsLoading ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Inbox aria-hidden="true" />}
            {labelsLoading ? 'Loading inbox…' : 'Load inbox'}
          </button>
        </div>
      )}

      {(labelsLoaded || compositions.length > 0 || citationReaderRequested) && (
        <div style={!labelsLoaded && !composerMode && !citationReaderRequested ? { display: 'none' } : undefined} className={`external-provider-body${labelsLoaded ? '' : ' external-provider-body-full-reader'}`}
          data-detail-open={pane.detailOpen || Boolean(composerMode) ? 'true' : 'false'} data-full-reader={labelsLoaded ? 'false' : 'true'}>
          <Panel className="external-provider-nav flex min-h-0 flex-col p-2" style={!labelsLoaded ? { display: 'none' } : undefined}>
            <div className="flex items-center gap-2 px-2 py-2 text-xs font-semibold text-(--ge-ink-2)">
              <Tag className="h-4 w-4" aria-hidden="true" /> Folders
            </div>
            <nav aria-label="Gmail labels" className="mt-1 space-y-1">
              {labels.map((label) => (
                <button key={label.id} type="button" onClick={() => selectLabel(label.id)}
                  aria-current={label.id === selectedLabelId ? 'page' : undefined}
                  className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${label.id === selectedLabelId ? '[background:var(--ge-sidebar-selection)] font-semibold text-(--ge-sel-ink)' : 'text-(--ge-ink-2) hover:bg-white/[0.06]'}`}>
                  {labelGlyph(label.name)}<span className="break-words">{label.name}</span>
                </button>
              ))}
              {!labels.length && <p className="px-2 py-3 text-xs text-(--ge-ink-3)">No labels were returned.</p>}
            </nav>
          </Panel>

          <Panel className="external-provider-list flex min-h-0 flex-col overflow-hidden" style={!labelsLoaded ? { display: 'none' } : undefined}>
            <div className="border-b border-(--ge-hair) p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="break-words text-sm font-semibold text-(--ge-ink)">{selectedLabel?.name || 'Messages'}</h3>
                <button type="button" onClick={() => void loadMessages()} disabled={messagesLoading}
                  className="rounded-lg p-2 text-(--ge-ink-3) hover:bg-white/[0.06] hover:text-(--ge-ink) disabled:opacity-50" aria-label="Refresh message list">
                  <RefreshCw className={`h-4 w-4 ${messagesLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar" aria-live="polite">
              {messagesLoading && <LoadingSkeleton label="Loading messages" shape="inbox" className="p-2" />}
              {!messagesLoading && !messages.length && <div className="p-5 text-xs leading-5 text-(--ge-ink-3)">No messages were returned for this label and query.</div>}
              {messages.map((message) => {
                const sender = senderPresentation(message.from);
                return (
                <button key={message.id} type="button" onClick={() => void openMessage(message)}
                  aria-current={selectedMessage?.id === message.id ? 'true' : undefined}
                  className="external-list-row flex items-center gap-3 text-left transition">
                  <ProviderAvatar name={sender.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="break-words text-sm font-semibold text-(--ge-ink)">{sender.name}</span>
                      <time dateTime={message.receivedAt} className="shrink-0 text-(--ge-ink-3)">{formatDate(message.receivedAt)?.split(',')[0]}</time>
                    </div>
                    <div className="mt-0.5 break-words text-sm text-(--ge-ink-2)">{message.subject || '(no subject)'}</div>
                    <p className="mt-0.5 text-[13px] leading-5 text-(--ge-ink-3)">{message.snippet || 'No preview text.'}</p>
                  </div>
                </button>
                );
              })}
              {nextPageToken && <button type="button" onClick={() => void loadMessages({ pageToken: nextPageToken, append: true })} disabled={messagesLoading}
                className="ge-btn ge-btn-small m-2 w-[calc(100%-1rem)]">Load more</button>}
            </div>
          </Panel>

          <Panel className="external-provider-detail flex min-h-0 flex-col overflow-hidden"
            style={!labelsLoaded ? { gridColumn: '1 / -1' } : undefined}>
            {!composerMode && <button ref={pane.backButtonRef} type="button" onClick={pane.closeDetail} className="external-back" aria-label="Back to messages">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Back to messages
            </button>}
            {compositions.map(item => (
              <GmailComposer
                key={item.owner.writeOwner}
                owner={item.owner}
                visible={item === activeComposition}
                checking={checking}
                canReadReply={canRead}
                current={item.owner.writeOwner === writeOwner && item.owner.generation === generation
                  && item.owner.email === email && (item.mode === 'new' || (canRead && item.owner.mailboxKey === mailboxKey))}
                mode={item.mode}
                replyTarget={item.replyTarget}
                canSend={canSend}
                canSaveDraft={canSaveDraft}
                onClose={closeComposer}
              />
            ))}
            {!composerMode && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--ge-hair) p-3">
                  {!selectedMessage && <h3 ref={readerFocusRef} tabIndex={-1} className="text-xs font-semibold text-(--ge-ink-2)">Message</h3>}
                  {selectedMessage && <div className="flex flex-wrap gap-2">
                    {onDiscussMessage && <button type="button" onClick={() => onDiscussMessage(selectedMessage)} disabled={messageLoading || !selectedMessage.mailboxKey || !selectedMessage.readRevision || (!selectedMessage.bodyText && !selectedMessage.bodyHtml)}
                      className="ge-btn ge-btn-small" title={selectedMessage.readRevision ? "Prepare a chat draft. Nothing is shared until you send it." : "Reopen this message to confirm Gmail access."}>Discuss this email</button>}
                    <button type="button" onClick={() => void openThread()} disabled={threadLoading}
                      className="ge-btn ge-btn-small">{threadLoading ? 'Loading thread…' : 'Load full thread'}</button>
                    <button type="button" onClick={() => openComposer('reply', selectedMessage)} disabled={!canSend || atCapacity}
                      className="ge-btn ge-btn-small">Reply</button>
                  </div>}
                </div>
                {selectedMessage && status?.evidenceSaveEnabled !== true && evidenceNotice && <p className="border-b border-amber-200/10 px-3 py-2 text-xs text-amber-100" role="status">{evidenceNotice}</p>}
                {!selectedMessage && <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-8 text-center">
                  <Mail className="h-8 w-8 text-(--ge-ink-3)" aria-hidden="true" />
                  <h3 className="mt-3 text-sm font-semibold text-(--ge-ink-2)">{messageLoading ? 'Opening cited message…' : citationReaderRequested ? 'Cited message unavailable' : 'Choose a message'}</h3>
                  <p className="mt-1 max-w-xs text-xs leading-5 text-(--ge-ink-3)">{messageLoading ? 'The selected source is loading through the Gmail connector.' : citationReaderRequested ? 'No message content is shown unless the connector returns it under current access.' : 'Message content will be fetched only after you select an inbox row.'}</p>
                </div>}
                {selectedMessage && <div className="external-reader min-h-0 flex-1 overflow-y-auto custom-scrollbar">
                  <div className="flex justify-end"><span className="inline-flex items-center gap-1.5 text-xs text-(--ge-ink-3)"><ProviderGlyph provider="gmail" /> Gmail</span></div>
                  <h3 ref={readerFocusRef} tabIndex={-1} className="external-gmail-reader-heading mt-4 break-words text-(--ge-ink)">{selectedMessage.subject || '(no subject)'}</h3>
                  {(() => {
                    const sender = senderPresentation(selectedMessage.from);
                    return <div className="mt-4 flex items-center gap-3">
                      <ProviderAvatar name={sender.name} className="h-10 w-10 text-sm" />
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold text-(--ge-ink)">{sender.name}</p>
                        {sender.email && <p className="break-words text-sm text-(--ge-ink-3)">{sender.email}</p>}
                        <p className="mt-0.5 text-xs text-(--ge-ink-3)">{formatDate(selectedMessage.receivedAt) || 'Date unavailable'}</p>
                      </div>
                    </div>;
                  })()}
                  <div className="my-4 border-t border-(--ge-hair)" />
                  {messageLoading ? <LoadingSkeleton label="Loading message" shape="article" className="mt-6" />
                    : threadMessages ? <div className="mt-5 space-y-4">
                      {threadMessages.map((message) => <article key={message.id} className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-(--ge-ink-3)"><span>{senderPresentation(message.from).name}</span><span>{formatDate(message.receivedAt)}</span></div>
                        <h4 className="mt-1 text-sm font-semibold text-(--ge-ink-2)">{message.subject || '(no subject)'}</h4>
                        <GmailMessageBody message={message} onAttachToResearch={onAttachToResearch} />
                      </article>)}
                    </div> : <GmailMessageBody message={selectedMessage} onAttachToResearch={onAttachToResearch} />}
                  {threadMessages && threadMessages.length > 0 && <button type="button" onClick={() => openComposer('reply', threadMessages[threadMessages.length - 1])} disabled={!canSend}
                    className="ge-btn ge-btn-small mt-4">Reply to latest</button>}
                  {threadMessages?.length === 0 && <p className="mt-4 text-xs text-(--ge-ink-3)">No authorized messages are available in this thread.</p>}
                  <section className="mt-6 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-4" aria-label="Save Gmail message as evidence">
                    <h4 className="text-sm font-semibold text-(--ge-accent)">Save as evidence</h4>
                    {status?.evidenceSaveEnabled === true
                      ? <button type="button" onClick={() => void reviewEvidence()} disabled={!canReviewEvidence} className="ge-btn ge-btn-small mt-3">{evidenceBusy && !evidenceReview ? 'Reviewing…' : 'Review save'}</button>
                      : <button type="button" onClick={() => void prepareEvidenceVault()} disabled={vaultPreparing || vaultRestartRequired} className="ge-btn ge-btn-small mt-3">{vaultPreparing ? 'Preparing vault…' : vaultRestartRequired ? 'Restart required' : 'Set up local vault'}</button>}
                    <p className="mt-1 text-xs leading-5 text-(--ge-ink-3)">
                      A separate server read verifies this message’s bounded plain-text selection. It is stored with a 30-day retention choice, is not exported or automatically analyzed, and is never projected to Reader Intel.
                    </p>
                    {status?.evidenceSaveEnabled !== true && <p className="mt-3 rounded-lg border border-amber-200/15 bg-amber-200/[0.04] p-3 text-xs text-amber-100/90">Evidence review needs this server’s stable vault key. Use “Set up evidence review” above to reuse the existing key without rotating it, then restart the server. This does not read or save an email.</p>}
                    {evidenceNotice && <p className="mt-2 text-[11px] leading-4 text-(--ge-ink-2)" role="status">{evidenceNotice}</p>}
                    {savedMapEvidence && selectedMessage.id===savedMapEvidence.messageId && <GmailMapGrant key={savedMapEvidence.sourceId} {...savedMapEvidence}/>}
                    {savedMapEvidence && selectedMessage.id===savedMapEvidence.messageId && <React.Suspense fallback={null}><GmailNeuralGrant key={savedMapEvidence.sourceId} {...savedMapEvidence}/></React.Suspense>}
                    {evidenceReview && selectedMessage.id === evidenceReview.preview.remoteId && <div className="mt-3 rounded-lg border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                      <div className="text-[11px] font-semibold text-(--ge-ink-2)">Preview · kept 30 days, encrypted</div>
                      <div className="mt-1 text-[11px] text-(--ge-ink-3)">It cannot be exported, and no AI reads it on its own.</div>
                      <pre className="mt-3 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-5 text-(--ge-ink-2)">{evidenceReview.preview.selectedText}</pre>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" onClick={() => void confirmEvidenceSave()} disabled={evidenceBusy}
                          className="ge-btn ge-btn-small">
                          {evidenceBusy ? 'Saving…' : 'Confirm save to evidence'}
                        </button>
                        <button type="button" onClick={() => { evidenceRequestId.current += 1; setEvidenceReview(null); setEvidenceNotice('Evidence preview discarded; nothing was saved.'); }} disabled={evidenceBusy}
                          className="ge-btn ge-btn-small">Discard preview</button>
                      </div>
                    </div>}
                  </section>
                </div>}
              </>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}

function GmailComposer({
  owner, current, visible, checking, canReadReply,
  mode,
  replyTarget,
  canSend,
  canSaveDraft,
  onClose,
}: {
  owner: ComposerOwner;
  current: boolean;
  visible: boolean;
  checking: boolean;
  canReadReply: boolean;
  mode: ComposerMode;
  replyTarget: Composition['replyTarget'];
  canSend: boolean;
  canSaveDraft: boolean;
  onClose: () => void;
}) {
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [subject, setSubject] = useState(mode === 'reply' && replyTarget?.subject
    ? (/^re:/i.test(replyTarget.subject) ? replyTarget.subject : `Re: ${replyTarget.subject}`)
    : '');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [writeState, setWriteState] = useState<WriteState>({ kind: 'idle' });
  const [statusCheckError, setStatusCheckError] = useState('');
  const keyRef = useRef<{ signature: string; value: string } | null>(null);

  const blockedUntilReconciled = writeState.kind === 'awaiting_approval'
    || writeState.kind === 'executing'
    || writeState.kind === 'unknown_external_outcome'
    || writeState.kind === 'submission_unknown'
    || writeState.kind === 'sent'
    || writeState.kind === 'draft_saved';
  const fieldsDisabled = busy || blockedUntilReconciled;

  const handleOutcome = (outcome: GmailWriteOutcome, operation: WriteOperation) => {
    setStatusCheckError('');
    if (outcome.status === 'awaiting_approval' || outcome.status === 'executing') {
      setWriteState({ kind: outcome.status, operation, approvalId: outcome.approvalId });
      return;
    }
    if (outcome.status === 'unknown_external_outcome') {
      setWriteState({ kind: outcome.status, operation, ...(outcome.approvalId ? { approvalId: outcome.approvalId } : {}) });
      return;
    }
    if (outcome.status === 'sent') {
      setWriteState({ kind: 'sent', messageId: outcome.messageId });
      keyRef.current = null;
      return;
    }
    if (outcome.status === 'draft_saved') {
      setWriteState({ kind: 'draft_saved', draftId: outcome.draftId });
      keyRef.current = null;
      return;
    }
    if (outcome.status === 'denied' || outcome.status === 'expired' || outcome.status === 'stale' || outcome.status === 'failed_before_send') {
      setWriteState({ kind: outcome.status, operation, ...(outcome.approvalId ? { approvalId: outcome.approvalId } : {}) });
      keyRef.current = null;
    }
  };

  const send = async (operation: WriteOperation) => {
    const retryingSameRequest = writeState.kind === 'submission_unknown' && writeState.operation === operation;
    if (!current || busy || (blockedUntilReconciled && !retryingSameRequest)
      || (writeState.kind === 'submission_unknown' && !retryingSameRequest)
      || (operation === 'send' && !canSend)
      || (operation === 'draft' && !canSaveDraft)) return;
    const recipients = recipientList(to);
    if (mode === 'new' && operation === 'send' && !recipients.length) {
      setWriteState({ kind: 'error', message: 'Add at least one recipient before sending.' });
      return;
    }
    const signature = JSON.stringify({ mode, operation, replyId: replyTarget?.id, to: recipients, cc: recipientList(cc), bcc: recipientList(bcc), subject, body });
    if (!keyRef.current || keyRef.current.signature !== signature) keyRef.current = { signature, value: requestKey() };
    const stableKey = keyRef.current.value;
    const payload = {
      execution: 'direct' as const,
      requestKey: stableKey,
      ...(recipients.length ? { to: recipients } : {}),
      ...(recipientList(cc).length ? { cc: recipientList(cc) } : {}),
      ...(recipientList(bcc).length ? { bcc: recipientList(bcc) } : {}),
      subject,
      html: plainTextHtml(body),
      text: body,
    };
    setBusy(true);
    setWriteState({ kind: 'idle' });
    try {
      const outcome = operation === 'draft'
        ? await gmailClient.saveGmailDraft({ ...payload, to: recipients }, owner)
        : mode === 'reply' && replyTarget
          ? await gmailClient.replyGmail({ ...payload, messageId: replyTarget.id }, owner)
          : await gmailClient.sendGmail({ ...payload, to: recipients }, owner);
      handleOutcome(outcome, operation);
    } catch (error) {
      setWriteState({ kind: 'submission_unknown', operation, message: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  const checkApproval = async () => {
    if (!visible || checking || !('approvalId' in writeState) || !writeState.approvalId || busy) return;
    setBusy(true);
    setStatusCheckError('');
    try {
      const outcome = await gmailClient.gmailApprovalOutcome(writeState.approvalId, writeState.operation);
      handleOutcome(outcome, writeState.operation);
    } catch (error) {
      setStatusCheckError(`${errorText(error)} Do not submit a second request until the approval outcome is clear.`);
    } finally {
      setBusy(false);
    }
  };

  const stateMessage = (() => {
    switch (writeState.kind) {
      case 'awaiting_approval': return { title: 'Awaiting approval · nothing sent', body: 'The request is pending in Connector approvals. Gmail has not confirmed a send or draft save.', tone: 'warning' as const };
      case 'executing': return { title: 'Approval is executing', body: 'Gmail has not confirmed it yet. Do not send it again.', tone: 'warning' as const };
      case 'unknown_external_outcome': return { title: 'Outcome unknown · do not resend', body: 'Gmail may have done this, but it did not confirm it. Look in Gmail before you try again.', tone: 'error' as const };
      case 'sent': return { title: 'Sent · confirmed receipt', body: `Gmail confirmed message ${writeState.messageId}.`, tone: 'success' as const };
      case 'draft_saved': return { title: 'Draft saved · confirmed receipt', body: `Gmail confirmed draft ${writeState.draftId}.`, tone: 'success' as const };
      case 'denied': return { title: 'Approval denied · nothing sent', body: 'The message is still here for editing. A new request will require a new approval.', tone: 'warning' as const };
      case 'expired': return { title: 'Approval expired · nothing sent', body: 'The message is still here. Review it and request a fresh approval if you still want to send it.', tone: 'warning' as const };
      case 'stale': return { title: 'Approval is stale · nothing sent', body: 'The account or reviewed action changed. Review the message and request a fresh approval.', tone: 'warning' as const };
      case 'failed_before_send': return { title: 'Gmail did not send', body: 'The gateway confirmed that the provider write did not occur. The message is still available for editing.', tone: 'warning' as const };
      case 'submission_unknown': return { title: 'Approval request outcome unknown', body: `${writeState.message} The composer is locked; retry only this same request key to reconcile the outcome.`, tone: 'error' as const };
      case 'error': return { title: 'Gmail outcome not confirmed', body: writeState.message, tone: 'error' as const };
      default: return null;
    }
  })();

  const pendingApproval = writeState.kind === 'awaiting_approval' || writeState.kind === 'executing' || writeState.kind === 'unknown_external_outcome';
  const canCheckApproval = pendingApproval && 'approvalId' in writeState && Boolean(writeState.approvalId);
  const retryingSend = writeState.kind === 'submission_unknown' && writeState.operation === 'send';
  const retryingDraft = writeState.kind === 'submission_unknown' && writeState.operation === 'draft';
  const retryingSubmission = retryingSend || retryingDraft;

  // Keep the composition mounted, but never leave old fields, reply metadata,
  // receipts or retry controls in the replacement account's DOM.
  if (!visible) return null;
  if (!current) return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4" aria-label="Interrupted Gmail composition">
      <Notice title={checking ? 'Checking Gmail access' : 'Gmail access changed'} tone="warning">
        {checking ? 'Your work is held on this page.' : 'This connection cannot submit the old message. Copy your text before closing it.'}
        {!checking && (busy || blockedUntilReconciled) && <p>Check the original account and approvals before trying again. Closing this page cannot cancel an existing request.</p>}
      </Notice>
      {!checking && <>
        {stateMessage && <Notice title={stateMessage.title} tone={stateMessage.tone}>
          {stateMessage.body}
          {canCheckApproval && <button type="button" onClick={checkApproval} disabled={busy} className="ge-btn ge-btn-small mt-2">Check approval outcome</button>}
          {statusCheckError && <p role="alert">{statusCheckError}</p>}
        </Notice>}
        <label>Message text<textarea className="mt-2 block w-full rounded-lg bg-(--ge-field) p-3" rows={10} readOnly value={body} /></label>
        {(mode === 'new' || canReadReply) && <textarea aria-label="Recipients and subject" readOnly rows={4} value={['To ' + to, 'Cc ' + cc, 'Bcc ' + bcc, 'Subject ' + subject].join('\n')} />}
      </>}
      {!checking && <button type="button" disabled={busy} onClick={onClose} className="ge-btn ge-btn-small self-start">Discard local copy and close</button>}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 custom-scrollbar" aria-label="Gmail composer">
      <div className="flex items-center justify-between gap-2 border-b border-(--ge-hair) pb-3">
        <div>
          <h3 className="text-sm font-semibold text-(--ge-ink)">{mode === 'reply' ? 'Reply' : 'New message'}</h3>
          {replyTarget && <p className="mt-1 max-w-xs break-words text-[11px] text-(--ge-ink-3)">Replying to {replyTarget.from || 'selected message'}</p>}
        </div>
        <button type="button" onClick={onClose} disabled={blockedUntilReconciled || busy} className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-(--ge-ink-3) hover:bg-white/[0.06] hover:text-(--ge-ink) disabled:cursor-not-allowed disabled:opacity-40">Close</button>
      </div>
      {stateMessage && <Notice title={stateMessage.title} tone={stateMessage.tone}>{stateMessage.body}
        {pendingApproval && <div className="mt-2 font-semibold text-(--ge-ink-2)">Approval ID: <span className="font-mono">{'approvalId' in writeState ? writeState.approvalId || 'unavailable' : 'unavailable'}</span></div>}
        {canCheckApproval && <button type="button" onClick={checkApproval} disabled={busy} className="ge-btn ge-btn-small mt-3">{busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}Check approval outcome</button>}
        {statusCheckError && <p className="mt-2 text-xs text-rose-100" role="alert">{statusCheckError}</p>}
        {(writeState.kind === 'sent' || writeState.kind === 'draft_saved') && <button type="button" onClick={onClose} className="ge-btn ge-btn-small mt-3">Done</button>}
      </Notice>}

      <div className="mt-4 space-y-3">
        <label className="block text-[11px] font-semibold text-(--ge-ink-3)">To
          <input autoFocus value={to} onChange={(event) => setTo(event.target.value)} disabled={fieldsDisabled} maxLength={2000}
            placeholder={mode === 'reply' ? 'Optional · leave blank to use Gmail reply target' : 'name@example.com'}
            className="mt-1.5 w-full rounded-lg border border-(--ge-hair) bg-(--ge-field) px-3 py-2.5 text-xs text-(--ge-ink) outline-none placeholder:text-(--ge-ink-3) disabled:opacity-50" />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[11px] font-semibold text-(--ge-ink-3)">Cc
            <input value={cc} onChange={(event) => setCc(event.target.value)} disabled={fieldsDisabled} maxLength={2000}
              className="mt-1.5 w-full rounded-lg border border-(--ge-hair) bg-(--ge-field) px-3 py-2.5 text-xs text-(--ge-ink) outline-none disabled:opacity-50" />
          </label>
          <label className="block text-[11px] font-semibold text-(--ge-ink-3)">Bcc
            <input value={bcc} onChange={(event) => setBcc(event.target.value)} disabled={fieldsDisabled} maxLength={2000}
              className="mt-1.5 w-full rounded-lg border border-(--ge-hair) bg-(--ge-field) px-3 py-2.5 text-xs text-(--ge-ink) outline-none disabled:opacity-50" />
          </label>
        </div>
        <label className="block text-[11px] font-semibold text-(--ge-ink-3)">Subject
          <input value={subject} onChange={(event) => setSubject(event.target.value)} disabled={fieldsDisabled} maxLength={240}
            className="mt-1.5 w-full rounded-lg border border-(--ge-hair) bg-(--ge-field) px-3 py-2.5 text-xs text-(--ge-ink) outline-none disabled:opacity-50" />
        </label>
        <label className="block text-[11px] font-semibold text-(--ge-ink-3)">Message
          <textarea value={body} onChange={(event) => setBody(event.target.value)} disabled={fieldsDisabled} maxLength={100_000} rows={12}
            className="mt-1.5 min-h-[12rem] w-full resize-y rounded-lg border border-(--ge-hair) bg-(--ge-field) px-3 py-3 text-xs leading-5 text-(--ge-ink) outline-none disabled:opacity-50" />
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-(--ge-hair) pt-4">
        <button type="button" onClick={() => void send(retryingDraft ? 'draft' : 'send')} disabled={(retryingDraft ? !canSaveDraft : !canSend) || busy || (blockedUntilReconciled && !retryingSubmission)}
          className="ge-btn ge-btn-small">
          {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Send className="h-3.5 w-3.5" aria-hidden="true" />}
          {retryingSend ? 'Check same send request' : retryingDraft ? 'Check same draft request' : 'Send'}
        </button>
        {!retryingSubmission && <button type="button" onClick={() => void send('draft')} disabled={!canSaveDraft || busy || blockedUntilReconciled}
          className="ge-btn ge-btn-small">{retryingDraft ? 'Check same draft request' : 'Save draft'}</button>}
        {!canSend && !canSaveDraft && <span className="text-[11px] text-amber-200">Reconnect Gmail from Connections to grant Google's send and draft permissions.</span>}
      </div>
      <p className="mt-3 text-[11px] leading-4 text-(--ge-ink-3)">Nothing is sent while you type. Send acts immediately; success appears only after Gmail confirms it.</p>
    </div>
  );
}
