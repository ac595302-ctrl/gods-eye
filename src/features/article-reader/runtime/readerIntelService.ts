import { launchIntelSearchInvestigation } from '../../intel-search/runtime/execution/intelSearchBridge';
import { notify } from '../../../platform/notifications/notify';
import {
  useReaderIntelStore,
  type ReaderIntelKind,
  type GmailReaderIdentity,
  type ReaderIntelSourceSnapshot,
  type ReaderIntelTab,
} from '../../../store/useReaderIntelStore';

const privateReader = (input: { readerKind: string; gmailIdentity?: unknown }) => input.readerKind === 'gmail' || Boolean(input.gmailIdentity);
export { normalizeReaderIntelKey } from './readerIntelKey';


async function isServerGmailIdentityCurrent(identity: GmailReaderIdentity) {
  try {
    const response = await fetch('/api/integrations/gmail/status', { cache: 'no-store' });
    if (!response.ok) return false;
    const status = await response.json() as {
      connected?: boolean;
      connectorReadEnabled?: boolean;
      accountId?: string | null;
      accountEmail?: string | null;
      connectionGeneration?: string | null;
      mailboxKey?: string;
    };
    return status.connected === true
      && status.connectorReadEnabled === true
      && String(status.accountId || status.accountEmail || '').trim().toLowerCase() === identity.accountId
      && String(status.connectionGeneration || '') === identity.generation && status.mailboxKey === identity.mailboxKey;
  } catch {
    return false;
  }
}

function compactQuestion(question: string) {
  const cleaned = question.replace(/\s+/g, ' ').trim();
  return cleaned || 'What does this say, and what is still open?';
}

function tabTitleFor(question: string, sourceTitle: string) {
  const base = compactQuestion(question).replace(/[.?!]+$/g, '');
  // Window titles wrap; a question is shown whole, or the source's title when the question is very long.
  const title = base.length <= 120 ? base : '';
  return title || sourceTitle.trim() || 'Question';
}

export function readerQuestionPrompt(input: {
  question: string;
  sourceSnapshot: ReaderIntelSourceSnapshot;
  readerKind: ReaderIntelKind;
}) {
  const snapshot = input.sourceSnapshot;
  const analysis = snapshot.analysis ? JSON.stringify(snapshot.analysis, null, 2).slice(0, 18_000) : '';
  const frame = (snapshot.sourceFrameText || '').slice(0, 45_000), body = (snapshot.content || '').slice(0, 70_000);
  // The first paragraph is what Intel Search shows in its question field (intelHandoff), so it is the person's own words.
  return [
    compactQuestion(input.question),
    `Answer from the ${input.readerKind === 'gmail' ? 'message' : 'article'} below first. Use searches only to check, extend or disprove what it says.`,
    [
      `Title: ${snapshot.title || 'Untitled'}`,
      `Source: ${snapshot.source || snapshot.siteName || 'Unknown'}`,
      ...(snapshot.byline ? [`From: ${snapshot.byline}`] : []),
      ...(snapshot.publishedAt ? [`Date: ${snapshot.publishedAt}`] : []),
      ...(snapshot.url ? [`Address: ${snapshot.url}`] : []),
    ].join('\n'),
    `Text:\n${body}`,
    ...(frame && frame !== body ? [`Text of the publisher's page:\n${frame}`] : []),
    ...(analysis ? [`Earlier analysis of this text (its IDs only mean something inside it):\n${analysis}`] : []),
    'Begin with the direct answer. Keep what the text says apart from what you conclude and from what a search found, and name the source of each. Say what is contradicted or missing, and how sure you are.',
  ].join('\n\n');
}


export function startReaderIntelQuery(input: {
  readerKey: string;
  readerKind: ReaderIntelKind;
  readerData: unknown;
  sourceSnapshot: ReaderIntelSourceSnapshot;
  question: string;
  gmailIdentity?: GmailReaderIdentity;
}) {
  // The public pending bridge must never receive even a currently authorized private message.
  if (privateReader(input)) return null;
  const id = crypto.randomUUID();
  const now = Date.now();
  const title = tabTitleFor(input.question, input.sourceSnapshot.title || 'Question');
  const tab: ReaderIntelTab = {
    id,
    readerKey: input.readerKey,
    readerKind: input.readerKind,
    gmailIdentity: input.readerKind === 'gmail' ? input.gmailIdentity : undefined,
    readerData: input.readerData,
    title,
    query: compactQuestion(input.question),
    sourceTitle: input.sourceSnapshot.title || 'Reader item',
    sourceUrl: input.sourceSnapshot.url,
    status: 'queued',
    statusDetail: 'Opening in Intel Search.',
    sourceSnapshot: input.sourceSnapshot,
    logs: [{ timestamp: now, status: 'queued', detail: 'Reader intel query queued.' }],
    createdAt: now,
    updatedAt: now,
  };

  useReaderIntelStore.getState().upsertTab(tab);

  const prompt = readerQuestionPrompt({
    question: input.question,
    sourceSnapshot: input.sourceSnapshot,
    readerKind: input.readerKind,
  });

  const sessionId = launchIntelSearchInvestigation({
    scope: 'news-reader',
    source: input.readerKind === 'gmail' ? 'Gmail Reader' : 'Article Reader',
    title: input.sourceSnapshot.title || title,
    prompt,
    mode: 'standard',
    onStatus: (update) => {
      if (input.readerKind === 'gmail'
        && (!input.gmailIdentity || !useReaderIntelStore.getState().isCurrentGmailIdentity(input.gmailIdentity))) return;
      useReaderIntelStore.getState().updateTab(id, (current) => ({
        status: update.status === 'completed' ? 'completed' : update.status === 'error' ? 'error' : 'running',
        statusDetail: update.detail,
        intelSessionId: update.sessionId,
        logs: [
          ...current.logs,
          { timestamp: Date.now(), status: update.status, detail: update.detail },
        ],
      }));
    },
    onComplete: async ({ response, sessionId: completedSessionId }) => {
      if (input.readerKind === 'gmail') {
        const identity = input.gmailIdentity;
        if (!identity || !await isServerGmailIdentityCurrent(identity)
          || !useReaderIntelStore.getState().isCurrentGmailIdentity(identity)) {
          useReaderIntelStore.getState().removeTab(id);
          return;
        }
      }
      useReaderIntelStore.getState().updateTab(id, (current) => ({
        status: 'completed',
        statusDetail: 'Reader intel answer is ready.',
        answer: response,
        intelSessionId: completedSessionId,
        logs: [
          ...current.logs,
          { timestamp: Date.now(), status: 'completed', detail: 'Reader intel answer saved.' },
        ],
      }));

      // Nothing is written to Memory here. Public article questions go to Intel Search with the article as the selected
      // canonical record (canonicalArticleLaunch), and Intel Search keeps its answer with the article as parent. Until
      // 18 Dec 2026 a 'reader-intel' app-data copy was written here, but this callback never ran (the bridge does not
      // call onComplete, and public articles never came this way): the write was dead.
      if (input.readerKind === 'article') notify({
        key: `reader:${id}:done`,
        featureId: 'reader-intel',
        level: 'success',
        title: 'Reader intel ready',
        message: `${title} finished for ${input.sourceSnapshot.title || 'this reader item'}.`,
        timeoutMs: 0,
        action: {
          type: 'open-reader',
          readerKind: input.readerKind,
          readerKey: input.readerKey,
          tabId: id,
          data: input.readerData,
        },
      });
    },
    onError: ({ error, sessionId: failedSessionId }) => {
      if (input.readerKind === 'gmail'
        && (!input.gmailIdentity || !useReaderIntelStore.getState().isCurrentGmailIdentity(input.gmailIdentity))) {
        useReaderIntelStore.getState().removeTab(id);
        return;
      }
      useReaderIntelStore.getState().updateTab(id, (current) => ({
        status: 'error',
        statusDetail: error,
        error,
        intelSessionId: failedSessionId,
        logs: [
          ...current.logs,
          { timestamp: Date.now(), status: 'error', detail: error },
        ],
      }));
      if (input.readerKind === 'article') notify({
        key: `reader:${id}:failed`,
        featureId: 'reader-intel',
        level: 'error',
        title: 'Reader intel failed',
        message: error,
        timeoutMs: 0,
        action: {
          type: 'open-reader',
          readerKind: input.readerKind,
          readerKey: input.readerKey,
          tabId: id,
          data: input.readerData,
        },
      });
    },
  });

  useReaderIntelStore.getState().updateTab(id, {
    status: 'running',
    statusDetail: 'Intel Search session started.',
    intelSessionId: sessionId,
  });

  return id;
}
