import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, LoaderCircle, RefreshCw, ShieldCheck, X } from 'lucide-react';
import {
  connectorApprovalClient,
  type ConnectorApprovalAttachmentMetadata,
  type ConnectorApprovalReview,
  type ConnectorApprovalSummary,
} from '../../features/external-apps/runtime/connectorApprovalClient';
import GmailApprovalControl from './GmailApprovalControl';
import { readAppApprovalPreview } from './appApprovalPreview';

interface ConnectorApprovalInboxProps {
  isOpen: boolean;
  onClose: () => void;
}

interface GmailPreviewAction {
  kind: 'send' | 'draft';
  recipients: { to: string[]; cc: string[]; bcc: string[] };
  subject: string;
  text: string;
  html: string;
  [key: string]: unknown;
}

interface GmailEditDraft {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  text: string;
}

interface AttachmentReviewState {
  loading?: boolean;
  blobUrl?: string;
  reviewed?: boolean;
  error?: string;
}

const PAGE_SIZE = 20;
const MAX_LOADED_APPROVALS = 100;
const MAX_GMAIL_PROPOSAL_BYTES = 12 * 1024 * 1024;
const DIGEST_PATTERN = /^[a-f0-9]{64}$/;
const SENSITIVE_KEY_PATTERN = /(?:token|secret|credential|password|authorization|api.?key)/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function redactSensitiveFields(value: unknown, depth = 0): unknown {
  if (depth > 12) return '[nested content omitted]';
  if (Array.isArray(value)) return value.map((item) => redactSensitiveFields(item, depth + 1));
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !SENSITIVE_KEY_PATTERN.test(key))
      .map(([key, child]) => [key, redactSensitiveFields(child, depth + 1)]));
  }
  return value;
}

function plainJson(value: unknown) {
  try { return JSON.stringify(redactSensitiveFields(value), null, 2) ?? String(value); }
  catch { return 'Preview could not be formatted as text.'; }
}

function getGmailAction(review: ConnectorApprovalReview | null): GmailPreviewAction | null {
  if (!review || !review.operationId.startsWith('gmail.') || !isRecord(review.preview)) return null;
  const action = review.preview.action;
  if (!isRecord(action)) return null;
  const recipients = action.recipients;
  if ((action.kind !== 'send' && action.kind !== 'draft')
    || !isRecord(recipients)
    || !['to', 'cc', 'bcc'].every((field) => {
      const values = recipients[field];
      return Array.isArray(values) && values.every((address: unknown) => typeof address === 'string');
    })
    || typeof action.subject !== 'string'
    || typeof action.text !== 'string'
    || typeof action.html !== 'string') return null;
  return action as unknown as GmailPreviewAction;
}

function getAttachmentMetadata(action: GmailPreviewAction | null): ConnectorApprovalAttachmentMetadata[] | null {
  if (!action || !Array.isArray(action.attachments) || action.attachments.length > 8) return null;
  const metadata: ConnectorApprovalAttachmentMetadata[] = [];
  for (const item of action.attachments) {
    if (!isRecord(item) || typeof item.filename !== 'string' || !item.filename.trim()
      || typeof item.contentType !== 'string' || !Number.isSafeInteger(item.sizeBytes) || (item.sizeBytes as number) < 1
      || typeof item.sha256 !== 'string' || !DIGEST_PATTERN.test(item.sha256) || Object.hasOwn(item, 'data')) return null;
    metadata.push({ filename: item.filename, contentType: item.contentType, sizeBytes: item.sizeBytes as number, sha256: item.sha256 });
  }
  return metadata;
}

function canEditGmailReview(review: ConnectorApprovalReview | null, action: GmailPreviewAction | null) {
  if (!review || !action || review.status !== 'pending' || review.payloadPurged
    || !review.previewDigest || !DIGEST_PATTERN.test(review.previewDigest)) return false;
  return Array.isArray(action.attachments) && action.attachments.length === 0;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function formatRecipients(values: string[]) {
  return values.length ? values.join(', ') : '—';
}

function formatBytes(value: number) {
  if (value < 1024) return `${value} bytes`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MiB`;
}

function recipientList(value: string) {
  return value.split(/[\n,;]/).map((part) => part.trim()).filter(Boolean);
}

function makeEditedGmailInput(action: GmailPreviewAction, draft: GmailEditDraft) {
  const input: Record<string, unknown> = {
    kind: action.kind,
    to: recipientList(draft.to),
    cc: recipientList(draft.cc),
    bcc: recipientList(draft.bcc),
    subject: draft.subject,
    text: draft.text,
  };
  for (const field of ['draftId', 'threadId', 'inReplyTo', 'references', 'sourceType', 'missionId', 'runId']) {
    if (typeof action[field] === 'string') input[field] = action[field];
  }
  return input;
}

function statusLabel(status: string) {
  return status.replace(/_/g, ' ');
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Connector approval request failed.';
}

function FocusTrapDialog({
  onClose,
  titleId,
  descriptionId,
  children,
}: {
  onClose: () => void;
  titleId: string;
  descriptionId: string;
  children: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const priorFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current, view = dialog?.ownerDocument.defaultView || window;
    dialog?.focus();
    const frame = view.requestAnimationFrame(() => { if (dialog && !dialog.contains(dialog.ownerDocument.activeElement)) dialog.focus(); });
    // The menu that opened this dialog may take the focus with it when it closes: Escape still closes the dialog on view.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || dialog?.contains(event.target as Node)) return;
      const focused = dialog?.ownerDocument.activeElement;
      if (!focused || focused === dialog?.ownerDocument.body || !focused.closest('[role=dialog],[role=alertdialog]')) onCloseRef.current();
    };
    view.addEventListener('keydown', escape);
    return () => {
      view.cancelAnimationFrame(frame); view.removeEventListener('keydown', escape);
      priorFocus?.focus();
    };
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onCloseRef.current();
      return;
    }
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((element) => !element.hasAttribute('aria-hidden'));
    if (!focusable.length) {
      event.preventDefault();
      dialogRef.current.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-2 backdrop-blur-md sm:p-5">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className="ge-sheet-panel liquid-app-scope relative flex max-h-[94vh] min-h-[min(620px,88vh)] w-full max-w-6xl flex-col overflow-hidden text-(--ge-ink) outline-none sm:rounded-[28px]"
      >
        {children}
      </div>
    </div>
  );
}

export default function ConnectorApprovalInbox({ isOpen, onClose }: ConnectorApprovalInboxProps) {
  const titleId = useId();
  const descriptionId = useId();
  const listRequestId = useRef(0);
  const listAbort = useRef<AbortController | null>(null);
  const detailAbort = useRef<AbortController | null>(null);
  const decisionAbort = useRef<AbortController | null>(null);
  const [items, setItems] = useState<ConnectorApprovalSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [listState, setListState] = useState<'idle' | 'loading' | 'loading_more' | 'ready' | 'error'>('idle');
  const [listError, setListError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [review, setReview] = useState<ConnectorApprovalReview | null>(null);
  const [detailState, setDetailState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [approvalConfirmed, setApprovalConfirmed] = useState(false);
  const [denyConfirmed, setDenyConfirmed] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editDraft, setEditDraft] = useState<GmailEditDraft>({ to: '', cc: '', bcc: '', subject: '', text: '' });
  const [attachmentReviewState, setAttachmentReviewState] = useState<{ key: string; items: Record<number, AttachmentReviewState> }>({ key: '', items: {} });
  const attachmentRequests = useRef(new Map<string, AbortController>());
  const attachmentObjectUrls = useRef(new Map<string, string>());

  const reviewKey = `${review?.id || ''}:${review?.previewDigest || ''}`;
  const attachmentReviews = attachmentReviewState.key === reviewKey ? attachmentReviewState.items : {};

  useEffect(() => {
    setAttachmentReviewState({ key: reviewKey, items: {} });
    return () => {
      for (const controller of attachmentRequests.current.values()) controller.abort();
      attachmentRequests.current.clear();
      for (const url of attachmentObjectUrls.current.values()) URL.revokeObjectURL(url);
      attachmentObjectUrls.current.clear();
    };
  }, [reviewKey]);

  const loadPending = useCallback(async (cursor?: string, append = false) => {
    listAbort.current?.abort();
    const controller = new AbortController();
    listAbort.current = controller;
    const requestId = ++listRequestId.current;
    setListError(null);
    setListState(append ? 'loading_more' : 'loading');
    if (!append) {
      setItems([]);
      setNextCursor(null);
      setTotal(0);
    }
    try {
      const page = await connectorApprovalClient.listPending({ limit: PAGE_SIZE, afterId: cursor, signal: controller.signal });
      if (controller.signal.aborted || requestId !== listRequestId.current) return;
      setItems((current) => {
        const combined = append ? [...current, ...page.items] : page.items;
        const seen = new Set<string>();
        return combined.filter((item) => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        }).slice(0, MAX_LOADED_APPROVALS);
      });
      setTotal(page.total);
      setNextCursor(page.nextCursor);
      setListState('ready');
    } catch (error) {
      if (controller.signal.aborted || requestId !== listRequestId.current) return;
      setListError(errorMessage(error));
      setListState('error');
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setSelectedId(null);
      setReview(null);
      setDetailState('idle');
      setApprovalConfirmed(false);
      setDenyConfirmed(false);
      setEditOpen(false);
      setDecisionBusy(false);
      setDecisionError(null);
      setAnnouncement('');
      listAbort.current?.abort();
      detailAbort.current?.abort();
      decisionAbort.current?.abort();
      decisionAbort.current = null;
      return undefined;
    }
    void loadPending();
    return () => {
      listAbort.current?.abort();
      detailAbort.current?.abort();
      decisionAbort.current?.abort();
    };
  }, [isOpen, loadPending]);

  useEffect(() => {
    if (!isOpen || !selectedId) {
      detailAbort.current?.abort();
      setReview(null);
      setDetailError(null);
      setDetailState('idle');
      return undefined;
    }
    detailAbort.current?.abort();
    const controller = new AbortController();
    detailAbort.current = controller;
    setReview(null);
    setDetailError(null);
    setDetailState('loading');
    setDecisionError(null);
    const requestId = selectedId;
    void connectorApprovalClient.getApproval(selectedId, { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted && requestId === selectedId) {
        setReview(value);
        setDetailState('ready');
      }
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setDetailError(errorMessage(error));
      setDetailState('error');
    });
    return () => controller.abort();
  }, [isOpen, selectedId, detailRetry]);

  useEffect(() => {
    setApprovalConfirmed(false);
    setDenyConfirmed(false);
    setEditOpen(false);
  }, [review?.id, review?.previewDigest]);

  const gmailAction = getGmailAction(review);
  const attachmentMetadata = getAttachmentMetadata(gmailAction);
  const editable = canEditGmailReview(review, gmailAction);
  const digest = review?.previewDigest || '';
  // A God's Eye connector proposal (alert, report draft, map picture) has its own readable preview and no attachments.
  const appAction = review ? readAppApprovalPreview(review.operationId, review.preview) : null;
  const hasReviewableAction = Boolean(((gmailAction && attachmentMetadata) || appAction)
    && isRecord(review?.preview)
    && typeof review.preview.providerAccount === 'string'
    && review.preview.providerAccount.trim());
  const allAttachmentsReviewed = Boolean(appAction || (attachmentMetadata
    && attachmentMetadata.every((_, index) => attachmentReviews[index]?.blobUrl && attachmentReviews[index]?.reviewed)));
  const canApprovePreview = approvalConfirmed && allAttachmentsReviewed && hasReviewableAction && DIGEST_PATTERN.test(digest);
  const canDecide = review?.status === 'pending' && detailState === 'ready' && !decisionBusy;

  const updateAttachmentReview = (index: number, update: AttachmentReviewState) => {
    setAttachmentReviewState((current) => ({
      key: reviewKey,
      items: { ...(current.key === reviewKey ? current.items : {}), [index]: update },
    }));
  };

  const inspectAttachment = async (index: number, metadata: ConnectorApprovalAttachmentMetadata) => {
    if (!selectedId || !review || !canDecide) return;
    const requestKey = `${review.id}:${review.previewDigest}:${index}`;
    attachmentRequests.current.get(requestKey)?.abort();
    const controller = new AbortController();
    attachmentRequests.current.set(requestKey, controller);
    const existingUrl = attachmentObjectUrls.current.get(requestKey);
    if (existingUrl) {
      URL.revokeObjectURL(existingUrl);
      attachmentObjectUrls.current.delete(requestKey);
    }
    updateAttachmentReview(index, { loading: true });
    try {
      const blob = await connectorApprovalClient.getAttachment(selectedId, index, metadata, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const objectUrl = URL.createObjectURL(blob);
      attachmentObjectUrls.current.set(requestKey, objectUrl);
      updateAttachmentReview(index, { blobUrl: objectUrl, reviewed: false });
      setAnnouncement(`Attachment ${metadata.filename} downloaded and verified against its preview metadata.`);
    } catch (error) {
      if (controller.signal.aborted) return;
      updateAttachmentReview(index, { error: errorMessage(error) });
    } finally {
      if (attachmentRequests.current.get(requestKey) === controller) attachmentRequests.current.delete(requestKey);
    }
  };

  const handleDecision = async (decision: 'approve' | 'deny', editedInput?: unknown) => {
    if (!selectedId || !review || !canDecide) return;
    if (decision === 'approve' && !canApprovePreview) return;
    if (decision === 'deny' && !denyConfirmed) return;
    decisionAbort.current?.abort();
    const controller = new AbortController();
    decisionAbort.current = controller;
    setDecisionBusy(true);
    setDecisionError(null);
    setAnnouncement('Submitting operator decision…');
    try {
      const result = await connectorApprovalClient.decide(selectedId, decision === 'deny'
        ? { decision: 'deny' }
        : {
          decision: 'approve',
          previewDigest: digest,
          ...(editedInput === undefined ? {} : { editedInput }),
          ...(editedInput === undefined && attachmentMetadata?.length
            ? { reviewedAttachments: attachmentMetadata.map((attachment, index) => ({ index, sha256: attachment.sha256 })) }
            : {}),
        },
      { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (result.status === 'pending_approval') {
        setAnnouncement('Edit received. No provider action was taken. Review the updated preview and confirm its new digest to approve.');
        setApprovalConfirmed(false);
        setEditOpen(false);
        setDetailRetry((value) => value + 1);
        await loadPending();
      } else if (result.status === 'approved' || result.status === 'denied') {
        setAnnouncement(result.status === 'approved' ? 'Approval completed.' : 'Request denied.');
        setSelectedId(null);
        setReview(null);
        setApprovalConfirmed(false);
        setDenyConfirmed(false);
        setEditOpen(false);
        await loadPending();
      } else {
        setAnnouncement(`Decision was not completed: ${statusLabel(result.status)}. Refresh the review state before taking another action.`);
        setApprovalConfirmed(false);
        setDenyConfirmed(false);
        setDetailRetry((value) => value + 1);
        await loadPending();
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setDecisionError(`${errorMessage(error)} Refresh the approval state before attempting another decision.`);
      setApprovalConfirmed(false);
      setDenyConfirmed(false);
      setDetailRetry((value) => value + 1);
    } finally {
      if (decisionAbort.current === controller) {
        decisionAbort.current = null;
        setDecisionBusy(false);
      }
    }
  };

  const startEdit = () => {
    if (!gmailAction || !editable) return;
    setEditDraft({
      to: gmailAction.recipients.to.join(', '),
      cc: gmailAction.recipients.cc.join(', '),
      bcc: gmailAction.recipients.bcc.join(', '),
      subject: gmailAction.subject,
      text: gmailAction.text,
    });
    setApprovalConfirmed(false);
    setDenyConfirmed(false);
    setEditOpen(true);
  };

  if (!isOpen) return null;

  const selectedSummary = items.find((item) => item.id === selectedId);
  const canLoadMore = Boolean(nextCursor) && items.length < MAX_LOADED_APPROVALS;

  return (
    <FocusTrapDialog onClose={() => { if (!decisionBusy) onClose(); }} titleId={titleId} descriptionId={descriptionId}>
      <header className="relative flex shrink-0 items-center justify-between gap-3 border-b border-(--ge-hair) px-4 py-3.5 sm:px-6">
        <div className="min-w-0">
          <h2 id={titleId} className="break-words text-[15px] font-semibold text-(--ge-ink)">Connector approvals</h2>
          <p id={descriptionId} className="mt-0.5 text-xs text-(--ge-ink-3)">Gmail sends and drafts wait here. Nothing is sent until you approve it.</p>
        </div>
        <button type="button" onClick={onClose} disabled={decisionBusy} aria-label="Close connector approvals" className="ge-btn ge-btn-icon">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      <GmailApprovalControl />

      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[minmax(230px,0.78fr)_minmax(0,1.55fr)]">
        <aside aria-label="Pending approval inbox" className="flex min-h-0 flex-col border-b border-(--ge-hair) md:border-b-0 md:border-r">
          <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-3">
            <div>
              <h3 className="text-[13px] font-semibold text-(--ge-ink-2)">Waiting for review</h3>
              <p className="mt-0.5 text-[11px] text-(--ge-ink-3)">{total} waiting{items.length < total ? ` · ${items.length} shown` : ''}</p>
            </div>
            <button type="button" onClick={() => void loadPending()} disabled={listState === 'loading' || listState === 'loading_more'} aria-label="Refresh pending approvals" className="ge-btn ge-btn-icon">
              {listState === 'loading' ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
            </button>
          </div>

          {listError && <div className="mx-3 mb-2 rounded-xl border border-rose-300/20 bg-rose-400/[0.06] p-3 text-xs text-rose-100" role="alert">
            <p>{listError}</p>
            <button type="button" onClick={() => void loadPending()} className="ge-btn ge-btn-small ge-btn-danger mt-2">Retry inbox</button>
          </div>}

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3 custom-scrollbar" aria-busy={listState === 'loading' || listState === 'loading_more'}>
            {listState === 'loading' && items.length === 0 && <div className="flex items-center gap-2 px-2 py-6 text-xs text-(--ge-accent)"><LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />Loading pending approvals</div>}
            {listState !== 'loading' && items.length === 0 && !listError && <p className="px-2 py-6 text-center text-xs leading-relaxed text-(--ge-ink-3)">No pending connector approvals.</p>}
            {items.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => setSelectedId(item.id)}
                aria-pressed={item.id === selectedId}
                className={`w-full rounded-2xl border p-3 text-left transition focus-visible:outline-none ${item.id === selectedId ? 'border-(--ge-sel-border) [background:var(--ge-sidebar-selection)] text-(--ge-sel-ink) shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]' : 'border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-ink-2) hover:border-(--ge-hair) hover:bg-white/[0.06]'}`}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block break-words text-xs font-semibold">{item.summary}</span>
                    <span className="mt-1 block break-all font-mono text-[11px] text-(--ge-ink-3)">{item.operationId}</span>
                  </span>
                  {item.edited && <span className="shrink-0 rounded-full border border-amber-200/20 bg-amber-200/[0.06] px-2 py-0.5 text-[11px] font-semibold text-amber-100">Edited</span>}
                </span>
                <span className="mt-2 flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-(--ge-ink-3)"><span>Created {formatDate(item.createdAt)}</span><span>·</span><span>Expires {formatDate(item.expiresAt)}</span></span>
              </button>
            ))}
            {canLoadMore && <button type="button" onClick={() => void loadPending(nextCursor || undefined, true)} disabled={listState === 'loading_more'} className="ge-btn ge-btn-small w-full">
              {listState === 'loading_more' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
              Load more · max {MAX_LOADED_APPROVALS}
            </button>}
            {items.length >= MAX_LOADED_APPROVALS && nextCursor && <p className="px-2 text-center text-[11px] text-(--ge-ink-3)">Inbox display capped at {MAX_LOADED_APPROVALS}. Refresh to start at the newest page.</p>}
          </div>
        </aside>

        <main className="flex min-h-0 min-w-0 flex-col overflow-y-auto custom-scrollbar">
          {!selectedId && <div className="flex min-h-56 flex-1 flex-col items-center justify-center p-6 text-center">
            {total ? <>
              <p className="text-[13px] font-medium text-(--ge-ink-2)">Select a request to review it.</p>
              <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-(--ge-ink-3)">The full message loads when you select it, shown as plain text.</p>
            </> : <p className="max-w-sm text-xs leading-relaxed text-(--ge-ink-3)">When God’s Eye asks to send or draft a Gmail message, it appears on the left for your review.</p>}
          </div>}

          {selectedId && <>
            <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-(--ge-hair) px-4 py-4 sm:px-6">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-(--ge-ink)">{review?.summary || selectedSummary?.summary || 'Approval review'}</h3>
                  {review && <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${review.status === 'pending' ? 'border-amber-200/25 bg-amber-200/[0.07] text-amber-100' : 'border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-ink-2)'}`}>{statusLabel(review.status)}</span>}
                </div>
                <p className="mt-1 break-all font-mono text-[11px] text-(--ge-ink-3)">{review?.operationId || selectedSummary?.operationId} · {selectedId}</p>
              </div>
              <button type="button" onClick={() => setDetailRetry((value) => value + 1)} disabled={detailState === 'loading'} className="ge-btn ge-btn-small">
                <RefreshCw className={`h-3.5 w-3.5 ${detailState === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh review
              </button>
            </div>

            {detailState === 'loading' && <div className="flex flex-1 items-center justify-center gap-2 p-8 text-xs text-(--ge-accent)" role="status"><LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />Fetching selected approval detail</div>}
            {detailState === 'error' && <div className="m-4 rounded-2xl border border-rose-300/20 bg-rose-400/[0.06] p-4 text-sm text-rose-100" role="alert">
              <p>{detailError}</p><button type="button" onClick={() => setDetailRetry((value) => value + 1)} className="ge-btn ge-btn-small ge-btn-danger mt-3">Retry detail</button>
            </div>}

            {detailState === 'ready' && review && <>
              <div className="space-y-4 p-4 sm:p-6">
                <section className="ge-card p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-[11px] font-semibold text-(--ge-accent)">Request metadata</h4>
                    {review.edited && <span className="text-[11px] font-semibold text-amber-100">Edited proposal · reconfirm required</span>}
                  </div>
                  <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
                    <div><dt className="text-[11px] text-(--ge-ink-3)">Status</dt><dd className="mt-0.5 text-(--ge-ink-2)">{statusLabel(review.status)}</dd></div>
                    <div><dt className="text-[11px] text-(--ge-ink-3)">Expires</dt><dd className="mt-0.5 text-(--ge-ink-2)">{formatDate(review.expiresAt)}</dd></div>
                    {review.failureCode && <div><dt className="text-[11px] text-(--ge-ink-3)">Result code</dt><dd className="mt-0.5 break-all font-mono text-(--ge-ink-2)">{review.failureCode}</dd></div>}
                  </dl>
                </section>

                {review.payloadPurged || !Object.hasOwn(review, 'preview') ? <div className="rounded-2xl border border-amber-200/20 bg-amber-200/[0.05] p-4 text-xs leading-relaxed text-amber-100" role="status">The exact action cannot be shown, so it cannot be approved here.</div>
                  : gmailAction ? <section aria-labelledby={`${titleId}-preview`} className="ge-card space-y-3 p-4">
                    <div>
                      <h4 id={`${titleId}-preview`} className="text-[11px] font-semibold text-(--ge-accent)">Gmail message preview</h4>
                      <p className="mt-1 text-[11px] text-(--ge-ink-3)">HTML is shown only as source text below; no markup or remote content is rendered.</p>
                    </div>
                    {isRecord(review.preview) && typeof review.preview.providerAccount === 'string' && <div><div className="text-[11px] font-semibold text-(--ge-ink-3)">Connected account</div><div className="mt-1 break-all text-xs text-(--ge-ink-2)">{review.preview.providerAccount}</div></div>}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {(['to', 'cc', 'bcc'] as const).map((field) => <div key={field} className="min-w-0">
                        <div className="text-[11px] font-semibold text-(--ge-ink-3)">{field}</div>
                        <div className="mt-1 break-words text-xs text-(--ge-ink-2)">{formatRecipients(gmailAction.recipients[field])}</div>
                      </div>)}
                    </div>
                    <div><div className="text-[11px] font-semibold text-(--ge-ink-3)">Subject</div><div className="mt-1 whitespace-pre-wrap break-words text-sm font-semibold text-(--ge-ink)">{gmailAction.subject}</div></div>
                    <div><div className="text-[11px] font-semibold text-(--ge-ink-3)">Plain-text body</div><pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 font-sans text-xs leading-relaxed text-(--ge-ink-2) custom-scrollbar">{gmailAction.text}</pre></div>
                    <details className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)]">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-[11px] font-semibold text-(--ge-ink-3) focus-visible:outline-none">
                        <span>HTML source · plain text only</span><ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </summary>
                      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words border-t border-(--ge-hair) p-3 font-mono text-[11px] leading-relaxed text-(--ge-ink-3) custom-scrollbar">{gmailAction.html}</pre>
                    </details>
                    {attachmentMetadata === null && <div className="rounded-xl border border-rose-200/20 bg-rose-300/[0.05] p-3 text-xs text-rose-100" role="alert">Attachment preview metadata is invalid. This proposal cannot be approved.</div>}
                    {attachmentMetadata && attachmentMetadata.length > 0 && <fieldset className="space-y-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3" aria-describedby={`${titleId}-attachment-limit`}>
                      <legend className="px-1 text-[11px] font-semibold text-(--ge-accent)">Attachments · {attachmentMetadata.length}</legend>
                      <p id={`${titleId}-attachment-limit`} className="text-[11px] leading-relaxed text-(--ge-ink-3)">Proposal size cap: 12 MiB total JSON request, including base64-encoded attachments. Oversized requests are rejected; attachments are never silently removed. Downloads are served as octet-stream and checksum-verified before review.</p>
                      {attachmentMetadata.map((attachment, index) => {
                        const attachmentState = attachmentReviews[index] || {};
                        const checkboxId = `${titleId}-attachment-${index}-reviewed`;
                        const infoId = `${titleId}-attachment-${index}-info`;
                        return <div key={`${index}:${attachment.sha256}`} className="space-y-2 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                          <div className="min-w-0">
                            <h5 className="break-words text-xs font-semibold text-(--ge-ink)">{attachment.filename}</h5>
                            <dl id={infoId} className="mt-2 grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-2">
                              <div><dt className="text-(--ge-ink-3)">Declared type</dt><dd className="break-all text-(--ge-ink-2)">{attachment.contentType}</dd></div>
                              <div><dt className="text-(--ge-ink-3)">Size</dt><dd className="text-(--ge-ink-2)">{formatBytes(attachment.sizeBytes)} ({attachment.sizeBytes} bytes)</dd></div>
                              <div className="sm:col-span-2"><dt className="text-(--ge-ink-3)">SHA-256</dt><dd className="break-all font-mono text-[11px] text-(--ge-accent)">{attachment.sha256}</dd></div>
                            </dl>
                          </div>
                          {attachmentState.blobUrl
                            ? <a href={attachmentState.blobUrl} download={attachment.filename} type="application/octet-stream" className="ge-btn ge-btn-small">Download verified attachment · {attachment.filename}</a>
                            : <button type="button" onClick={() => void inspectAttachment(index, attachment)} disabled={!canDecide || attachmentState.loading} aria-describedby={infoId} className="ge-btn ge-btn-small">
                              {attachmentState.loading ? 'Fetching and verifying…' : 'Fetch attachment for inspection'}
                            </button>}
                          {attachmentState.error && <p className="text-[11px] text-rose-100" role="alert">{attachmentState.error}</p>}
                          <label htmlFor={checkboxId} className="flex items-start gap-2 text-[11px] font-semibold text-(--ge-ink-2)">
                            <input id={checkboxId} type="checkbox" checked={Boolean(attachmentState.reviewed)} disabled={!attachmentState.blobUrl || !canDecide} onChange={(event) => updateAttachmentReview(index, { ...attachmentState, reviewed: event.target.checked })} className="mt-0.5 h-4 w-4 shrink-0 accent-cyan-300 focus-visible:outline-none disabled:opacity-40" />
                            <span>I inspected and reviewed this exact attachment.</span>
                          </label>
                        </div>;
                      })}
                    </fieldset>}
                    <details className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)]">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-[11px] font-semibold text-(--ge-ink-3) focus-visible:outline-none">
                        <span>Additional action metadata</span><ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </summary>
                      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words border-t border-(--ge-hair) p-3 font-mono text-[11px] leading-relaxed text-(--ge-ink-3) custom-scrollbar">{plainJson(Object.fromEntries(Object.entries(gmailAction).filter(([key]) => !['recipients', 'subject', 'text', 'html'].includes(key))))}</pre>
                    </details>
                  </section> : appAction ? <section aria-labelledby={`${titleId}-preview`} className="ge-card space-y-3 p-4">
                    <h4 id={`${titleId}-preview`} className="text-[11px] font-semibold text-(--ge-accent)">{appAction.heading}</h4>
                    <dl className="grid gap-2 text-xs sm:grid-cols-2">
                      {appAction.rows.map(row => <div key={row.label}><dt className="text-[11px] text-(--ge-ink-3)">{row.label}</dt><dd className="mt-0.5 break-words text-(--ge-ink-2)">{row.value}</dd></div>)}
                    </dl>
                    {appAction.lists.map(list => <div key={list.label}>
                      <div className="text-[11px] text-(--ge-ink-3)">{list.label}</div>
                      {list.items.length > 0 && <ul className="mt-1 space-y-1 text-xs text-(--ge-ink-2)">{list.items.map((item, index) => <li key={`${index}:${item}`} className="break-words">{item}</li>)}</ul>}
                    </div>)}
                    {appAction.body && <div>
                      <div className="text-[11px] text-(--ge-ink-3)">{appAction.body.label}</div>
                      <div className="mt-1 max-h-[34vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 text-xs leading-relaxed text-(--ge-ink-2)">{appAction.body.text}</div>
                    </div>}
                    <p className="text-[11px] leading-relaxed text-(--ge-ink-3)">{appAction.note}</p>
                  </section> : <section aria-labelledby={`${titleId}-preview`} className="ge-card p-4">
                    <h4 id={`${titleId}-preview`} className="text-[11px] font-semibold text-(--ge-accent)">Action preview · plain text</h4>
                    <pre className="mt-3 max-h-[34vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 font-mono text-[11px] leading-relaxed text-(--ge-ink-2) custom-scrollbar">{plainJson(review.preview)}</pre>
                  </section>}

                {review.status === 'pending' && !review.payloadPurged && Object.hasOwn(review, 'preview') && !hasReviewableAction && <div className="rounded-xl border border-amber-200/20 bg-amber-200/[0.05] p-3 text-[11px] leading-relaxed text-amber-100" role="alert">Approval is unavailable because this action cannot be fully reviewed here. The preview is incomplete, malformed, missing account details, or uses an unsupported operation. You may deny this request; do not approve it through another route.</div>}
                {review.status === 'pending' && !review.payloadPurged && Object.hasOwn(review, 'preview') && !editable && hasReviewableAction && (!attachmentMetadata || attachmentMetadata.length === 0) && <div className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 text-[11px] leading-relaxed text-(--ge-ink-3)" role="note">Editing is unavailable because this preview does not contain enough information to reconstruct the validated original input without inventing or dropping data. Review the proposal or deny it.</div>}
                {review.status === 'pending' && attachmentMetadata && attachmentMetadata.length > 0 && <p className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 text-[11px] leading-relaxed text-(--ge-ink-3)" role="note">Attachment bytes are not included in approval JSON. Use the verified download above to inspect each file; all individual acknowledgements reset whenever the proposal digest changes.</p>}

                {editable && gmailAction && review.status === 'pending' && <section className="rounded-2xl border border-amber-200/15 bg-amber-200/[0.035] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div><h4 className="text-[11px] font-semibold text-amber-100">Edit and reconfirm</h4><p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-(--ge-ink-3)">Edits are limited to attachment-free Gmail proposals. Saving sends an updated proposal for review; it does not send the message. The body is resubmitted as plain text and Gmail normalization generates a new HTML preview.</p></div>
                    <button type="button" onClick={editOpen ? () => setEditOpen(false) : startEdit} className="ge-btn ge-btn-small shrink-0">
                      {editOpen ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}{editOpen ? 'Close editor' : 'Edit proposal'}
                    </button>
                  </div>
                  {editOpen && <form className="mt-4 grid grid-cols-1 gap-3" onSubmit={(event) => { event.preventDefault(); void handleDecision('approve', makeEditedGmailInput(gmailAction, editDraft)); }}>
                    {(['to', 'cc', 'bcc'] as const).map((field) => <label key={field} className="text-[11px] font-semibold text-(--ge-ink-3)">{field} recipients
                      <input value={editDraft[field]} onChange={(event) => setEditDraft((current) => ({ ...current, [field]: event.target.value }))} autoComplete="off" className="mt-1 w-full rounded-xl border border-(--ge-hair) bg-(--ge-field) px-3 py-2.5 text-xs font-normal normal-case tracking-normal text-(--ge-ink) outline-none" placeholder="Separate addresses with commas or new lines" />
                    </label>)}
                    <label className="text-[11px] font-semibold text-(--ge-ink-3)">Subject
                      <input value={editDraft.subject} onChange={(event) => setEditDraft((current) => ({ ...current, subject: event.target.value }))} className="mt-1 w-full rounded-xl border border-(--ge-hair) bg-(--ge-field) px-3 py-2.5 text-xs font-normal normal-case tracking-normal text-(--ge-ink) outline-none" />
                    </label>
                    <label className="text-[11px] font-semibold text-(--ge-ink-3)">Plain-text body
                      <textarea value={editDraft.text} onChange={(event) => setEditDraft((current) => ({ ...current, text: event.target.value }))} rows={7} className="mt-1 w-full resize-y rounded-xl border border-(--ge-hair) bg-(--ge-field) px-3 py-2.5 font-mono text-xs font-normal normal-case tracking-normal leading-relaxed text-(--ge-ink) outline-none" />
                    </label>
                    <button type="submit" disabled={!canDecide || !canApprovePreview} className="ge-btn ge-btn-small justify-self-start">
                      {decisionBusy ? 'Submitting…' : 'Save edit and request reconfirmation'}
                    </button>
                  </form>}
                </section>}

                {review.status === 'pending' && !review.payloadPurged && Object.hasOwn(review, 'preview') && <section className="ge-card p-4">
                  <h4 className="text-[11px] font-semibold text-(--ge-accent)">Decision confirmation</h4>
                  <p className="mt-1 text-[11px] leading-relaxed text-(--ge-ink-3)">Review the action above, then confirm it. The server binds your decision to this action digest; any edit requires another review.</p>
                  <div className="mt-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                    <div className="text-[11px] font-semibold text-(--ge-ink-3)">Action digest</div>
                    {review.previewDigest && DIGEST_PATTERN.test(review.previewDigest)
                      ? <code className="mt-1 block break-all font-mono text-[11px] leading-relaxed text-(--ge-accent)">{review.previewDigest}</code>
                      : <p className="mt-1 text-xs text-amber-100">A valid digest is unavailable; approval is disabled.</p>}
                  </div>
                  <label className="mt-3 flex items-start gap-2 text-[11px] font-semibold text-(--ge-ink-2)">
                    <input type="checkbox" checked={approvalConfirmed} onChange={(event) => setApprovalConfirmed(event.target.checked)} disabled={!hasReviewableAction || !allAttachmentsReviewed || !review.previewDigest || !DIGEST_PATTERN.test(review.previewDigest)} className="mt-0.5 h-4 w-4 shrink-0 accent-cyan-300 focus-visible:outline-none disabled:opacity-40" aria-describedby={`${titleId}-digest-help`} />
                    <span>{appAction ? 'I have reviewed this proposal exactly as shown above.' : attachmentMetadata?.length ? 'I reviewed the recipients, message content, connected account, and each attachment above.' : 'I have reviewed the recipients, content, and connected account. This action has no attachments.'}</span>
                  </label>
                  <p id={`${titleId}-digest-help`} className="mt-1 text-[11px] text-(--ge-ink-3)">The confirmation resets if the action changes. Approval stays disabled until the action, every attachment, and its digest are reviewed.</p>
                  <div className="mt-4 flex flex-col gap-3 border-t border-(--ge-hair) pt-4 sm:flex-row sm:items-end sm:justify-between">
                    <label className="flex max-w-xl items-start gap-2 text-[11px] leading-relaxed text-(--ge-ink-3)">
                      <input type="checkbox" checked={denyConfirmed} onChange={(event) => setDenyConfirmed(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-rose-400 focus-visible:outline-none" />
                      <span>I explicitly deny this proposal. Denial cannot be undone from this inbox.</span>
                    </label>
                    <div className="flex flex-wrap gap-2 sm:justify-end">
                      <button type="button" onClick={() => void handleDecision('deny')} disabled={!canDecide || !denyConfirmed || editOpen} className="ge-btn ge-btn-small ge-btn-danger">{decisionBusy ? 'Submitting…' : 'Deny'}</button>
                      <button type="button" onClick={() => void handleDecision('approve')} disabled={!canDecide || !canApprovePreview || editOpen} className="ge-btn ge-btn-small"><Check className="h-3.5 w-3.5" aria-hidden="true" />{decisionBusy ? 'Submitting…' : 'Approve exact preview'}</button>
                    </div>
                  </div>
                </section>}

                {review.status !== 'pending' && <div className="ge-card p-4 text-xs text-(--ge-ink-3)" role="status">This approval is {statusLabel(review.status)}. No further decision is available here.</div>}
                {decisionError && <div className="rounded-xl border border-rose-300/20 bg-rose-400/[0.06] p-3 text-xs leading-relaxed text-rose-100" role="alert"><AlertTriangle className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />{decisionError}</div>}
              </div>
            </>}
          </>}
        </main>
      </div>

      <footer className={`flex shrink-0 items-center justify-end px-4 text-[11px] text-(--ge-accent) sm:px-6 ${announcement || decisionBusy ? 'border-t border-(--ge-hair) py-2' : ''}`}>
        <span aria-live="polite">{announcement || (decisionBusy ? 'Decision in progress…' : '')}</span>
      </footer>
    </FocusTrapDialog>
  );
}
