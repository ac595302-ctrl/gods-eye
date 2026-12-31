import React, { useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { conversationClient } from '../../ask-ai/ui/research/conversationClient';
import type { SavedResearchConversation } from '../../../shared/researchConversations';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useWidgetRead } from '../../../platform/widgets/widgetRead';
import { WidgetProblem, WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { publishedLabel } from '../../../shared/publishedLabel';
/** The same question asked again is one row: its latest conversation, with how many times it was asked (owner, 25 Nov
 * 2026: the overview listed one question twice). Every conversation stays in Intel Search. */
export function latestByQuestion(conversations: SavedResearchConversation[]) {
  const rows = new Map<string, { chat: SavedResearchConversation; count: number }>();
  for (const chat of conversations.filter(item => !item.archived).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const key = chat.title.trim().replace(/\s+/g, ' ').toLowerCase(), row = rows.get(key);
    if (row) row.count += 1; else rows.set(key, { chat, count: 1 });
  }
  return [...rows.values()];
}
type Row = { id: string; title: string; updatedAt: string; count: number };
export default React.memo(function ResearchWidget({ variant, onOpen, refreshKey = 0 }: FeatureWidgetProps) {
  const read = useWidgetRead<Row[]>('research', async signal => latestByQuestion((await conversationClient.list(signal)).conversations).slice(0, 6).map(({ chat, count }) => ({ id: chat.id, title: chat.title, updatedAt: chat.updatedAt, count })), { refreshKey, freshMs: 0 });
  const [draft, setDraft] = useState('');
  return <div className="cw-ask">
    {read.value ? !read.value.length ? <p className="cw-quiet">Your questions stand here, the last one first.</p> : <div className="cw-rows">{read.value.slice(0, variant === 'detail' ? 5 : 3).map(row => <button type="button" key={row.id} onClick={() => onOpen({ conversationId: row.id })}>
      <strong>{row.title}</strong><span>{publishedLabel(row.updatedAt)}{row.count > 1 ? `, asked ${row.count} times, the latest shown` : ''}</span>
    </button>)}</div> : read.state === 'failed' ? <WidgetProblem onRetry={read.retry}>Your saved questions could not be read.</WidgetProblem> : <WidgetWaiting label="Reading your questions" rows={3} height={56} />}
    <form className="ge-composer ge-composer-line" onSubmit={event => { event.preventDefault(); if (draft.trim()) { onOpen({ question: draft.trim(), source: 'Command Center widget' }); setDraft(''); } }}><input aria-label="Widget research question" placeholder="Ask Intel Search…" maxLength={4000} value={draft} onChange={event => setDraft(event.target.value)} /><button className="ge-composer-send" disabled={!draft.trim()} aria-label="Continue in Intel Search"><ArrowUp /></button></form>
  </div>;
});
