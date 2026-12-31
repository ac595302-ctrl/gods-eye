import { onConnectorChange } from '../../platform/connectorChanges';
import { requestGmailSourceHandoff } from '../../features/external-apps/runtime/gmailSourceHandoff';
import type { GmailSelection } from '../../shared/externalResearch';
import { noJson } from '../../shared/noJson';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { ExternalLink, RefreshCw } from 'lucide-react';
import '../../features/article-reader/ui/ArticleReader.css';
import WindowBase from '../ui/WindowBase';
import { useAppStore } from '../../store/useAppStore';
import { useTimeStore } from '../../store/useTimeStore';
import { UnifiedAI, Type } from '../../platform/ai/runtime/aiProvider';
import { streamGenerateContent, parseJsonFromModelText } from '../../platform/ai/runtime/aiStreamGenerate';
import ModelThinkingPanel from '../ai/ModelThinkingPanel';
import { DEEPSEEK_V4_FLASH_ROUTE } from '../../platform/ai/runtime/aiModelRoutes';
import ReaderIntelPanel from './ReaderIntelPanel';
import { normalizeReaderIntelKey } from '../../features/article-reader/runtime/readerIntelService';
import { useReaderIntelStore, type GmailReaderIdentity } from '../../store/useReaderIntelStore';
import {
  normalizeKnowledgeExtractionPacket,
  readerKnowledgePromptContract,
  READER_KNOWLEDGE_RESPONSE_SCHEMA,
} from '../../features/article-reader/runtime/readerKnowledgePacket';
import type { KnowledgeExtractionPacket } from '../../types/readerKnowledge';

type GmailArticle = {
  title: string;
  content: string;
  htmlContent: string;
  excerpt: string;
  byline: string;
  siteName: string;
  length?: number;
};

type GmailAnalysis = {
  summary: string;
  keySignals: string[];
  entities: string[];
  timeline: string[];
  recommendedActions: string[];
  knowledge: KnowledgeExtractionPacket;
};

type GmailViewMode = 'iframe' | 'text';
const GMAIL_ANALYSIS_TIMEOUT_MS = 45_000;
/** A shorter message says everything itself. */
const SHORTEST_ANALYZED = 120;

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function plainTextToHtml(value: string) {
  return `<div class="gmail-plain-text">${escapeHtml(value || 'No email body was available.').replace(/\n/g, '<br />')}</div>`;
}

function textFromHtml(html: string) {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') return html.replace(/<[^>]+>/g, ' ');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body?.textContent || '').replace(/\s+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim();
}

function sanitizeEmailHtml(html: string) {
  if (!html || typeof DOMParser === 'undefined') return plainTextToHtml(textFromHtml(html));
  // DOMPurify first for threat-model parity with the article reader; the
  // custom pass below only adds link/image hardening on the surviving markup.
  // Style blocks are forbidden so a hostile email cannot repaint the reader
  // chrome into a phishing lookalike; inline layout styles are kept for fidelity.
  const purified = DOMPurify.sanitize(html, {
    FORBID_TAGS: [
      'style', 'svg', 'math', 'form', 'input', 'button', 'textarea', 'select',
      'option', 'iframe', 'object', 'embed', 'meta', 'link', 'base', 'dialog',
    ],
    FORBID_ATTR: ['srcdoc'],
    ALLOW_DATA_ATTR: false,
  });
  const doc = new DOMParser().parseFromString(purified, 'text/html');
  doc.querySelectorAll('*').forEach((node) => {
    Array.from(node.attributes).forEach((attribute) => {
      const name = attribute.name.toLowerCase();
      const value = attribute.value || '';
      if (name.startsWith('on')) node.removeAttribute(attribute.name);
      if ((name === 'href' || name === 'src' || name === 'xlink:href') && /^\s*javascript:/i.test(value)) {
        node.removeAttribute(attribute.name);
      }
      if (name === 'style' && /url\s*\(/i.test(value)) {
        node.removeAttribute(attribute.name);
      }
      if (
        ['src', 'srcset', 'poster', 'background', 'xlink:href'].includes(name)
        && /^\s*(?:https?:)?\/\//i.test(value)
      ) {
        node.removeAttribute(attribute.name);
        if (node.tagName.toLowerCase() === 'img') {
          const originalAlt = node.getAttribute('alt')?.trim();
          node.setAttribute('alt', originalAlt ? `[Remote image blocked] ${originalAlt}` : '[Remote image blocked]');
          node.setAttribute('title', 'Remote image blocked to prevent email tracking');
        }
      }
      if (name === 'srcdoc') node.removeAttribute(attribute.name);
    });
    if (node.tagName.toLowerCase() === 'a') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
    if (node.tagName.toLowerCase() === 'img') {
      node.setAttribute('loading', 'lazy');
      node.setAttribute('referrerpolicy', 'no-referrer');
    }
  });
  return doc.body?.innerHTML || plainTextToHtml(doc.documentElement.textContent || '');
}

function buildEmailDocument(article: GmailArticle) {
  const body = sanitizeEmailHtml(article.htmlContent || plainTextToHtml(article.content));
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <base target="_blank" />
    <style>
      :root { color-scheme: light; }
      html, body { min-height: 100%; }
      body {
        margin: 0;
        padding: 24px;
        background: #ffffff;
        color: #1f2937;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        line-height: 1.55;
        overflow-wrap: anywhere;
      }
      a { color: #0369a1; }
      img, video { max-width: 100%; height: auto; }
      table { max-width: 100%; border-collapse: collapse; }
      td, th { vertical-align: top; }
      pre, code, .gmail-plain-text { white-space: pre-wrap; }
      blockquote { border-left: 3px solid #cbd5e1; margin-left: 0; padding-left: 12px; color: #475569; }
    </style>
  </head>
  <body>${body}</body>
</html>`;
}

function SecureGmailIframe({ html }: { html: string }) {
  const [frameUrl, setFrameUrl] = useState<string | null>(null);

  useEffect(() => {
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    setFrameUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [html]);

  if (!frameUrl) return null;

  return (
    <iframe
      src={frameUrl}
      title="Secure Gmail message"
      className="mail-frame"
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
    />
  );
}

function extractGmailMessageId(data: any) {
  const candidates = [
    data?.gmailMessageId,
    data?.metadata?.gmailMessageId,
    data?.article?.gmailMessageId,
    typeof data?.id === 'string' && data.id.startsWith('gmail-') ? data.id.replace(/^gmail-/, '') : '',
    typeof data?.link === 'string' ? data.link.split('/').pop() : '',
    typeof data?.url === 'string' ? data.url.split('/').pop() : '',
  ].filter(Boolean);
  const id = String(candidates[0] || '').replace(/^gmail-/, '').trim();
  return /^[A-Za-z0-9_-]{8,160}$/.test(id) ? id : '';
}

function articleFromModalData(data: any): GmailArticle {
  const sourceArticle = data?.article || data?.metadata?.article || {};
  const content = String(sourceArticle.content || data?.content || data?.summary || data?.contentSnippet || '');
  const htmlContent = String(sourceArticle.htmlContent || sourceArticle.contentHtml || data?.htmlContent || '');
  return {
    title: String(sourceArticle.title || data?.title || 'Gmail message'),
    content,
    htmlContent,
    excerpt: String(sourceArticle.excerpt || data?.summary || data?.contentSnippet || content.slice(0, 500)),
    byline: String(sourceArticle.byline || data?.source || 'Gmail'),
    siteName: String(sourceArticle.siteName || 'Gmail'),
    length: typeof sourceArticle.length === 'number' ? sourceArticle.length : content.length,
  };
}

function readableTextFromArticle(article: GmailArticle) {
  const htmlText = textFromHtml(article.htmlContent);
  return (article.content && article.content.length >= htmlText.length * 0.75 ? article.content : htmlText || article.content).trim();
}

async function analyzeGmailReadableText(
  article: GmailArticle,
  readableText: string,
  timeContext: string,
  sourceUrl?: string,
  onThinking?: (thinking: string) => void,
  parentSignal?: AbortSignal,
) {
  const ai = new UnifiedAI();
  const prompt = `Analyze this Gmail message as a complete intelligence packet. ${timeContext}. Use the email body below, not the visual iframe chrome. Preserve concrete names, dates, commitments, requests, dependencies, risks, and recommended follow-up. ${readerKnowledgePromptContract()} Return ONLY valid JSON.

Subject: ${article.title}
From: ${article.byline}

Email body:
${readableText.slice(0, 60000)}

JSON shape:
{
  "summary": "concise but substantive operational summary",
  "keySignals": ["specific signal or implication"],
  "entities": ["named entity and its role"],
  "timeline": ["actual date or timeframe - event"],
  "recommendedActions": ["specific next action"],
  "knowledge": { "synopsis": "dense factual synthesis", "classifiers": [], "entities": [], "events": [], "connections": [], "causalLinks": [], "evidence": [], "uncertainties": [] }
}`;
  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) abortFromParent();
  else parentSignal?.addEventListener('abort', abortFromParent, { once: true });
  const timeoutId = window.setTimeout(() => controller.abort(), GMAIL_ANALYSIS_TIMEOUT_MS);
  try {
    const { text } = await streamGenerateContent(ai, {
      model: DEEPSEEK_V4_FLASH_ROUTE,
      signal: controller.signal,
      contents: prompt,
      config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          keySignals: { type: Type.ARRAY, items: { type: Type.STRING } },
          entities: { type: Type.ARRAY, items: { type: Type.STRING } },
          timeline: { type: Type.ARRAY, items: { type: Type.STRING } },
          recommendedActions: { type: Type.ARRAY, items: { type: Type.STRING } },
          knowledge: READER_KNOWLEDGE_RESPONSE_SCHEMA,
        },
        required: ['summary', 'keySignals', 'entities', 'timeline', 'recommendedActions', 'knowledge'],
      },
      },
    }, {
      onThinking: (thinking) => onThinking?.(thinking),
    });
    const parsed = parseJsonFromModelText(text) as Omit<GmailAnalysis, 'knowledge'> & { knowledge?: unknown };
    return {
      ...parsed,
      knowledge: normalizeKnowledgeExtractionPacket(parsed.knowledge, {
        kind: 'gmail',
        title: article.title,
        content: readableText,
        url: sourceUrl,
        publisher: 'Gmail',
        modelRoute: DEEPSEEK_V4_FLASH_ROUTE,
      }),
    };
  } finally {
    window.clearTimeout(timeoutId);
    parentSignal?.removeEventListener('abort', abortFromParent);
  }
}

function gmailIdentityFromStatus(value: any): GmailReaderIdentity | null {
  const accountId = String(value?.accountId || value?.accountEmail || '').trim().toLowerCase();
  const generation = String(value?.connectionGeneration || '').trim();
  return value?.connected === true && value?.connectorReadEnabled === true && accountId && generation
    ? { accountId, generation, mailboxKey: value.mailboxKey }
    : null;
}

function gmailIdentityFromMessage(value: any): GmailReaderIdentity | null {
  const accountId = String(value?.accountId || '').trim().toLowerCase();
  const generation = String(value?.connectionGeneration || '').trim();
  return accountId && generation ? { accountId, generation, mailboxKey: value.gmailSelection?.mailboxKey } : null;
}

function sameGmailIdentity(left: GmailReaderIdentity | null, right: GmailReaderIdentity | null) {
  return Boolean(left && right && left.accountId === right.accountId && left.generation === right.generation && left.mailboxKey === right.mailboxKey);
}

async function isServerGmailReaderIdentityCurrent(identity: GmailReaderIdentity) {
  try {
    const response = await fetch('/api/integrations/gmail/status', { cache: 'no-store' });
    if (!response.ok) return false;
    return sameGmailIdentity(identity, gmailIdentityFromStatus(await response.json()));
  } catch {
    return false;
  }
}

export default function GmailReaderModal({ windowId }: { windowId: string }) {
  const windowState = useAppStore((state) => state.windows.find((window) => window.id === windowId));
  const openWindow = useAppStore((state) => state.openWindow);
  const showNativeReasoning = useAppStore((state) => state.settings.showNativeReasoning !== false);

  const [article, setArticle] = useState<GmailArticle | null>(null);
  const [loadedMessageId, setLoadedMessageId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<GmailViewMode>('iframe');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [mailSelection, setMailSelection] = useState<GmailSelection>();
  const readController = useRef<AbortController | null>(null);
  const [analysis, setAnalysis] = useState<GmailAnalysis | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisThinking, setAnalysisThinking] = useState('');
  const [readerIdentity, setReaderIdentity] = useState<GmailReaderIdentity | null>(null);
  const readerIdentityRef = useRef<GmailReaderIdentity | null>(null);
  const messageLoadGenerationRef = useRef(0);
  const analysisRunRef = useRef(0);
  const analysisControllerRef = useRef<AbortController | null>(null);

  const modalData = windowState?.data;
  const messageId = useMemo(() => extractGmailMessageId(modalData), [modalData]);

  // Persisted window packets are not proof of ownership by the current OAuth
  // account. Only a fresh, generation-bound server response may be displayed.
  const verifiedArticle = readerIdentity && loadedMessageId === messageId ? article : null;
  const emailDocument = useMemo(() => verifiedArticle ? buildEmailDocument(verifiedArticle) : '', [verifiedArticle]);
  const readableText = useMemo(() => verifiedArticle ? readableTextFromArticle(verifiedArticle) : '', [verifiedArticle]);

  const invalidateReaderIdentity = (identity: GmailReaderIdentity) => {
    if (!sameGmailIdentity(readerIdentityRef.current, identity)) return;
    readerIdentityRef.current = null;
    setReaderIdentity(null);
    setMailSelection(undefined);
    setArticle(null);
    setLoadedMessageId(null);
    if (useReaderIntelStore.getState().isCurrentGmailIdentity(identity)) {
      useReaderIntelStore.getState().setGmailConnectionIdentity(null);
    }
  };

  const resetAnalysis = () => {
    analysisRunRef.current++;
    analysisControllerRef.current?.abort();
    analysisControllerRef.current = null;
    setAnalysis(null); setAnalysisThinking(''); setAnalysisLoading(false); setAnalysisError(null);
  };
  useEffect(() => onConnectorChange('gmail', () => {
    messageLoadGenerationRef.current++;
    readController.current?.abort();
    resetAnalysis();
    const identity = readerIdentityRef.current;
    if (identity) invalidateReaderIdentity(identity);
    setError('Gmail access changed. Reopen this message from your inbox.');
    setRefreshing(false); setLoading(false);
  }), []);
  const reviewQuestion = (question: string) => {
    if (!mailSelection || !readerIdentity || refreshing || !useReaderIntelStore.getState().isCurrentGmailIdentity(readerIdentity)) return false;
    const target = openWindow('flash-wire', 'External Apps', { provider: 'gmail' });
    if (!target) return false;
    requestGmailSourceHandoff(target, mailSelection.messageId, mailSelection.mailboxKey, { selection: mailSelection, question });
    return true;
  };
  const runAnalysisForArticle = async (sourceArticle: GmailArticle) => {
    const text = readableTextFromArticle(sourceArticle);
    if (text.length < SHORTEST_ANALYZED) return;
    const identity = readerIdentityRef.current;
    if (!identity || !mailSelection || refreshing) return;
    const runId = analysisRunRef.current + 1;
    analysisRunRef.current = runId;
    analysisControllerRef.current?.abort();
    const controller = new AbortController();
    analysisControllerRef.current = controller;
    setAnalysisLoading(true);
    setAnalysisError(null);
    setAnalysisThinking('');
    try {
      if (!await isServerGmailReaderIdentityCurrent(identity)) {
        invalidateReaderIdentity(identity);
        throw new Error('The Gmail connection changed. Open this message again, then analyze it.');
      }
      if (controller.signal.aborted || analysisRunRef.current !== runId) return;
      // Direct Reader analysis uses a longer representation than the Research excerpt.
      // Re-read the exact visible body and confirm its grant before handing it to the selected model.
      const check = await fetch(`/api/integrations/gmail/messages/${encodeURIComponent(mailSelection.messageId)}`, {
        cache: 'no-store', signal: controller.signal, headers: { 'X-GE-Mailbox': mailSelection.mailboxKey },
      });
      const checked = await check.json().catch(noJson);
      if (controller.signal.aborted || analysisRunRef.current !== runId) return;
      const current = articleFromModalData({ ...checked.event?.metadata, article: checked.article || checked.event?.metadata?.article,
        source: checked.event?.source, title: checked.event?.title, summary: checked.event?.summary });
      if (!check.ok || !sameGmailIdentity(identity, gmailIdentityFromMessage(checked)) ||
          checked.gmailSelection?.revision !== mailSelection.revision || checked.gmailSelection?.mailboxKey !== mailSelection.mailboxKey ||
          current.title !== sourceArticle.title || current.byline !== sourceArticle.byline || readableTextFromArticle(current) !== text) {
        throw new Error('The message or its permissions changed. Read the message again before analyzing it.');
      }
      const timeContext = useTimeStore.getState().getTimeContext();
      const gmailSourceUrl = String(
        modalData?.link
        || modalData?.url
        || (messageId ? `https://mail.google.com/mail/u/0/#inbox/${messageId}` : ''),
      );
      const nextAnalysis = await analyzeGmailReadableText(sourceArticle, text, timeContext, gmailSourceUrl, value => {
        if (!controller.signal.aborted && analysisRunRef.current === runId) setAnalysisThinking(value);
      }, controller.signal);
      if (controller.signal.aborted || analysisRunRef.current !== runId) return;
      if (!await isServerGmailReaderIdentityCurrent(identity)) {
        invalidateReaderIdentity(identity);
        throw new Error('The Gmail connection changed during the analysis. Open this message again.');
      }
      if (controller.signal.aborted || analysisRunRef.current !== runId) return;
      setAnalysis(nextAnalysis);
    } catch (analysisFailure: any) {
      if (controller.signal.aborted || analysisRunRef.current !== runId) return;
      setAnalysis(null);
      setAnalysisError(
        analysisFailure?.name === 'AbortError'
          ? 'The analysis took longer than 45 seconds and was stopped.'
          : analysisFailure?.message || 'The analysis did not finish.'
      );
    } finally {
      if (analysisRunRef.current === runId) {
        analysisControllerRef.current = null;
        setAnalysisLoading(false);
      }
    }
  };

  const runAnalysis = async () => {
    if (!verifiedArticle) return;
    await runAnalysisForArticle(verifiedArticle);
  };

  const fetchFullGmailMessage = async (silent = false) => {
    if (!messageId) return null;
    const identity = readerIdentityRef.current;
    if (!identity) return null;
    const requestGeneration = ++messageLoadGenerationRef.current;
    readController.current?.abort();
    const controller = new AbortController(); readController.current = controller;
    resetAnalysis();
    if (!silent) setRefreshing(true);
    setError(null);
    try {
      const response = await fetch(`/api/integrations/gmail/messages/${encodeURIComponent(messageId)}`, { cache: 'no-store', signal: controller.signal, headers: mailSelection ? { 'X-GE-Mailbox': mailSelection.mailboxKey } : {} });
      const data = await response.json().catch(noJson);
      if (!response.ok) throw new Error(data.error || `Gmail did not give the message (HTTP ${response.status}).`);
      if (requestGeneration !== messageLoadGenerationRef.current || controller.signal.aborted) return null;
      if (!sameGmailIdentity(identity, gmailIdentityFromMessage(data))
        || !useReaderIntelStore.getState().isCurrentGmailIdentity(identity)) {
        invalidateReaderIdentity(identity);
        setError('Gmail access changed. Reopen the message from your inbox.');
        return null;
      }
      const nextArticle = articleFromModalData({
        ...data.event?.metadata,
        article: data.article || data.event?.metadata?.article,
        source: data.event?.source,
        title: data.event?.title,
        summary: data.event?.summary,
      });
      setMailSelection(data.gmailSelection);
      setArticle(nextArticle);
      setLoadedMessageId(messageId);
      return nextArticle;
    } catch (fetchError: any) {
      if (requestGeneration !== messageLoadGenerationRef.current || controller.signal.aborted) return null;
      invalidateReaderIdentity(identity);
      setError(fetchError?.message || 'The message could not be read again.');
      return null;
    } finally {
      if (!silent && requestGeneration === messageLoadGenerationRef.current) setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!modalData) return;
    let mounted = true;
    const loadGeneration = ++messageLoadGenerationRef.current;
    const controller = new AbortController();
    readController.current?.abort(); readController.current = controller;
    setMailSelection(undefined);
    setRefreshing(false);
    resetAnalysis();
    setArticle(null);
    setLoadedMessageId(null);
    setLoading(true);
    setError(null);
    setAnalysis(null);
    setAnalysisError(null);
    setReaderIdentity(null);
    readerIdentityRef.current = null;

    void (async () => {
      let approvedIdentity: GmailReaderIdentity | null = null;
      try {
        const statusResponse = await fetch('/api/integrations/gmail/status', { cache: 'no-store', signal: controller.signal });
        const status = await statusResponse.json().catch(noJson);
        if (!statusResponse.ok) throw new Error(status.error || `Gmail did not answer (HTTP ${statusResponse.status}).`);
        const identity = gmailIdentityFromStatus(status);
        if (!identity) throw new Error(status.connected ? 'Reading the inbox is switched off. Switch it on in External Apps.' : 'Gmail is not connected.');
        if (!mounted || loadGeneration !== messageLoadGenerationRef.current) return;
        approvedIdentity = identity;
        readerIdentityRef.current = identity;
        setReaderIdentity(identity);
        useReaderIntelStore.getState().setGmailConnectionIdentity(identity);

        if (!messageId) throw new Error('This item no longer points to a message. Open it again from the inbox.');
        const response = await fetch(`/api/integrations/gmail/messages/${encodeURIComponent(messageId)}`, { cache: 'no-store', signal: controller.signal, headers: identity.mailboxKey ? { 'X-GE-Mailbox': identity.mailboxKey } : {} });
        const data = await response.json().catch(noJson);
        if (!response.ok) throw new Error(data.error || `Gmail did not give the message (HTTP ${response.status}).`);
        if (!sameGmailIdentity(identity, gmailIdentityFromMessage(data))) {
          throw new Error('The Gmail account changed while this message was read. Open it again from the inbox.');
        }
        if (!mounted || loadGeneration !== messageLoadGenerationRef.current
          || !useReaderIntelStore.getState().isCurrentGmailIdentity(identity)) return;
        setMailSelection(data.gmailSelection);
        setArticle(articleFromModalData({
          ...data.event?.metadata,
          article: data.article || data.event?.metadata?.article,
          source: data.event?.source,
          title: data.event?.title,
          summary: data.event?.summary,
        }));
        setLoadedMessageId(messageId);
      } catch (fetchError: any) {
        if (mounted && loadGeneration === messageLoadGenerationRef.current) {
          readerIdentityRef.current = null;
          setReaderIdentity(null);
          setArticle(null);
          setLoadedMessageId(null);
          if (!approvedIdentity) useReaderIntelStore.getState().setGmailConnectionIdentity(null);
          setError(fetchError?.message || 'The message could not be read.');
        }
      } finally {
        if (mounted && loadGeneration === messageLoadGenerationRef.current) setLoading(false);
      }
    })();

    return () => {
      mounted = false;
      messageLoadGenerationRef.current++;
      readController.current?.abort();
      analysisRunRef.current++;
      analysisControllerRef.current?.abort();
    };
  }, [modalData, messageId, attempt]);

  if (!windowState || !modalData) return null;

  const gmailUrl = String(modalData.link || modalData.url || (messageId ? `https://mail.google.com/mail/u/0/#inbox/${messageId}` : ''));
  const readerIntelKey = normalizeReaderIntelKey({
    kind: 'gmail',
    messageId,
    gmailIdentity: readerIdentity || undefined,
    url: gmailUrl,
    title: verifiedArticle?.title,
    source: verifiedArticle?.byline || 'Gmail',
  });
  const readerIntelSnapshot = {
    title: verifiedArticle?.title || 'Gmail message',
    url: gmailUrl,
    source: 'Gmail',
    byline: verifiedArticle?.byline,
    siteName: verifiedArticle?.siteName || 'Gmail',
    excerpt: verifiedArticle?.excerpt,
    content: readableText,
    sourceFrameText: readableText,
    analysis,
  };

  const namesOf = (packet: KnowledgeExtractionPacket) => {
    const names = new Map([...packet.entities.map(item => [item.id, item.name] as const), ...packet.events.map(item => [item.id, item.label] as const)]);
    return packet.connections.flatMap(link => {
      const from = names.get(link.sourceId), to = names.get(link.targetId);
      return from && to ? [{ id: link.id, from, to, how: link.predicate }] : [];
    }).slice(0, 5);
  };
  const links = analysis ? namesOf(analysis.knowledge) : [];
  const short = Boolean(verifiedArticle) && readableText.length < SHORTEST_ANALYZED;

  return (
    <WindowBase windowId={windowId} title="Gmail Reader" className="article-reader-window" contentClassName="!overflow-hidden overscroll-none">
      <div className="article-reader mail-reader flex h-full flex-col text-(--ge-ink-2)">
        <div className="reader-toolbar">
          <div className="reader-publisher">{verifiedArticle && <><strong>{verifiedArticle.byline}</strong><span>Gmail</span></>}</div>
          <div className="reader-toolbar-actions">
            <div className="reader-view-switch" role="group" aria-label="View">
              {([['text', 'Text', 'The words of the message'], ['iframe', 'Message', 'The message as it was sent']] as const).map(([mode, label, title]) =>
                <button type="button" key={mode} title={title} disabled={!verifiedArticle} aria-pressed={viewMode === mode} onClick={() => setViewMode(mode)}>{label}</button>)}
            </div>
            <div className="reader-quiet-actions">
              <button type="button" aria-label="Read the message again" title="Read the message again" disabled={!verifiedArticle || refreshing} onClick={() => void fetchFullGmailMessage(false)}><RefreshCw className={refreshing ? 'animate-spin' : ''} aria-hidden="true" /></button>
              {gmailUrl && <a href={gmailUrl} target="_blank" rel="noopener noreferrer" aria-label="Open in Gmail" title="Open in Gmail"><ExternalLink aria-hidden="true" /></a>}
            </div>
          </div>
        </div>

        <div className={`reader-columns ${verifiedArticle ? '' : 'reader-columns-collapsed'}`}>
          <section className="reader-article mail-message" aria-label="Message">
            {loading && <p className="reader-note" role="status">Reading the message…</p>}
            {error && !verifiedArticle && <div className="ge-start" role="alert">
              <h3>The message could not be opened</h3>
              <p>{error}</p>
              <div className="ge-start-actions"><button type="button" className="ge-btn" onClick={() => setAttempt(value => value + 1)}>Try again</button>
                <button type="button" className="ge-btn" onClick={() => openWindow('external-apps', 'External Apps')}>Open External Apps</button></div>
            </div>}
            {verifiedArticle && <>
              <h1 className="reader-article-title">{verifiedArticle.title}</h1>
              {error && <p className="reader-note" role="alert">{error}</p>}
              {viewMode === 'iframe'
                ? <SecureGmailIframe html={emailDocument} />
                : <div className="mail-text">{readableText || 'This message has no text.'}</div>}
            </>}
          </section>

          {verifiedArticle && <aside className="reader-context flex flex-col overflow-y-auto" aria-label="Analysis">
            {readerIdentity && <ReaderIntelPanel
              readerKey={readerIntelKey}
              readerKind="gmail"
              readerData={modalData}
              sourceSnapshot={readerIntelSnapshot}
              gmailIdentity={readerIdentity}
              onMailQuestion={reviewQuestion}
            />}
            <div className="mail-analyze">
              {analysisLoading
                ? <><p className="reader-note" role="status">Reading the message for its main points…</p><button type="button" className="ge-btn ge-btn-small" onClick={() => analysisControllerRef.current?.abort()}>Stop</button></>
                : <button type="button" className="ge-btn" disabled={!readableText || short || !mailSelection || refreshing} onClick={() => void runAnalysis()}>{analysis ? 'Analyze again' : 'Analyze this message'}</button>}
              {!mailSelection && <p className="reader-note">Reopen in External Apps to check message access.</p>}
              {short && <p className="reader-note">This message is too short to analyze.</p>}
              {analysisError && <p className="reader-note" role="alert">{analysisError}</p>}
            </div>
            {analysisThinking && showNativeReasoning && <ModelThinkingPanel thinking={analysisThinking} status={analysisLoading ? 'streaming' : 'done'} />}
            {analysis && <div className="reader-analysis-details">
              <p className="reader-analysis-synopsis">{analysis.summary || analysis.knowledge.synopsis}</p>
              {([
                ['What stands out', analysis.keySignals],
                ['People and organizations', analysis.entities],
                ['Dates', analysis.timeline],
                ['What to do next', analysis.recommendedActions],
              ] as const).map(([label, items]) => items?.length ? <section key={label}><h3>{label}</h3><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul></section> : null)}
              {links.length > 0 && <section><h3>How they are connected</h3><ul>{links.map(link => <li key={link.id}><strong>{link.from}</strong> {link.how} <strong>{link.to}</strong></li>)}</ul></section>}
            </div>}
          </aside>}
        </div>
      </div>
    </WindowBase>
  );
}
