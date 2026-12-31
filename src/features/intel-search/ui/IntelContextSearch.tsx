import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Database, FileText, Network } from 'lucide-react';
import type { ResearchWorkspaceSnapshot } from '../../ask-ai/ui/research/ResearchPanel';
import type { ResearchCitation } from '../../../shared/externalResearch';
import type { IntelWorkflow } from '../../../shared/intelWorkflow';
import { intelContextSearchResultSchema, type IntelContextSearchResult } from '../../../shared/intelInvestigation';
import { evidenceFor } from './IntelInvestigationPanel';
import { intelRoleLabels } from './intelRoleLabels';
import { UnifiedSearch, type SearchSuggestionGroup } from '../../unified-memory/ui/search/UnifiedSearchLazy';

type NewsPage = { query: string; sources: IntelContextSearchResult['sources']; nextOffset?: number | null; nextCursor?: string | null; loading: boolean; error: string };

/** Intel Search on the shared Unified Memory search (owner, 20 Nov 2026). This investigation's
 * profiles, citations, turns and notes match as you type (local, no request). Memory and the indexed
 * news catalog run only on Enter, with no model call, as before. */
export default function IntelContextSearch({ graph, snapshot, onCanvas, onOpenCitation, onDraft, onClose }: { graph: IntelWorkflow; snapshot: ResearchWorkspaceSnapshot; onCanvas(id?: string): void; onOpenCitation(citation: ResearchCitation): void; onDraft(text: string): void; onClose(): void }) {
  const [query, setQuery] = useState('');
  const [news, setNews] = useState<NewsPage | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);
  // It opens from the bar's search button or Cmd/Ctrl+K, ready for typing.
  useEffect(() => {
    const focus = () => rootRef.current?.querySelector<HTMLInputElement>('input')?.focus();
    focus();
    const waiting = new MutationObserver(() => { if (rootRef.current?.querySelector('input')) { waiting.disconnect(); focus(); } });
    if (rootRef.current && !rootRef.current.querySelector('input')) waiting.observe(rootRef.current, { childList: true, subtree: true });
    return () => waiting.disconnect();
  }, []);
  const invalidate = () => { controllerRef.current?.abort(); controllerRef.current = null; setNews(null); };
  const searchNews = async (text: string, page?: { offset: number; cursor?: string | null }) => {
    controllerRef.current?.abort();
    const controller = new AbortController(); controllerRef.current = controller;
    const timer = setTimeout(() => controller.abort(), 10000);
    setNews((current) => ({ query: text, sources: page && current?.query === text ? current.sources : [], nextOffset: null, nextCursor: null, loading: true, error: '' }));
    try {
      const response = await fetch('/api/connectors/research/intel/context-search', { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: text, kind: 'news', offset: page?.offset || 0, ...(page?.cursor ? { cursor: page.cursor } : {}) }), signal: controller.signal });
      if (!response.ok) {
        const detail = response.status === 400 || response.status === 409 ? await response.json().catch(() => null) : null;
        throw new Error(typeof detail?.error === 'string' ? detail.error.slice(0, 500) : `News catalog unavailable (HTTP ${response.status}).`);
      }
      const value = intelContextSearchResultSchema.parse(await response.json());
      if (controllerRef.current === controller) setNews((current) => ({ query: text, sources: [...(page && current?.query === text ? current.sources : []), ...value.sources], nextOffset: value.nextOffset, nextCursor: value.nextCursor, loading: false, error: '' }));
    } catch (error) {
      if (controllerRef.current === controller) setNews((current) => ({ query: text, sources: current?.sources || [], loading: false, error: controller.signal.aborted ? 'Search timed out. Try again; the current chat is unchanged.' : error instanceof Error ? error.message : 'News catalog search failed.' }));
    } finally { clearTimeout(timer); if (controllerRef.current === controller) controllerRef.current = null; }
  };
  const groups = (text: string): SearchSuggestionGroup[] => {
    const needle = text.toLowerCase();
    const matches = (value: string) => !!needle && value.toLowerCase().includes(needle);
    const nodes = graph.nodes.filter(node => matches(`${node.name} ${node.role} ${node.prompt}`));
    const citations = evidenceFor(snapshot).filter(source => matches(`${source.citation.title} ${source.citation.author || ''}`)).slice(0, 12);
    // Only already-visible native items: commentary, final text, plans and the readable reasoning summary.
    const turns = snapshot.turns.filter(turn => matches(`${turn.question} ${turn.answer} ${(turn.messages || []).map(message => message.text).join('\n')}`)).slice(-8);
    const notes = snapshot.conversation?.investigation?.annotations.filter(note => matches(note.text)) || [];
    const local: SearchSuggestionGroup = { id: 'investigation', label: 'This investigation', items: [
      ...nodes.map(node => ({ id: 'node-' + node.id, label: node.name, detail: intelRoleLabels[node.role], icon: <Network size={15} />, onSelect: () => onCanvas(node.id) })),
      ...citations.map(source => ({ id: `cite-${source.turnId}:${source.citation.id}`, label: source.citation.title, detail: `${source.citation.provider} · ${source.citation.id}`, icon: <Database size={15} />, onSelect: () => onOpenCitation(source.citation) })),
      ...turns.map(turn => ({ id: 'turn-' + turn.id, label: turn.question, detail: snapshot.running ? 'Chat turn · available when the run finishes' : 'Chat turn · prepare follow-up', icon: <FileText size={15} />, onSelect: () => { if (!snapshot.running) onDraft(turn.question); } })),
      ...notes.map(note => ({ id: 'note-' + note.id, label: note.text, detail: `Operator ${note.kind} · prepare question`, icon: <FileText size={15} />, onSelect: () => { if (!snapshot.running) onDraft(`Investigate this ${note.kind}: ${note.text}`); } })),
    ] };
    // A failed search is a row of the open list (a line under the field was covered by it); choosing it tries again.
    const newsGroup: SearchSuggestionGroup = news && news.query === text ? { id: 'news', label: news.loading && !news.sources.length ? 'Indexed news · searching…' : `Indexed news · ${news.sources.length}`, items: [
      ...(news.error ? [{ id: 'news-error', label: news.error, detail: 'Try again', keepOpen: true, onSelect: () => void searchNews(text) }] : []),
      ...news.sources.map(source => ({ id: 'news-' + source.id, label: source.title, detail: source.author || source.provider, icon: <Database size={15} />, onSelect: () => onOpenCitation(source) })),
      ...(news.nextCursor || news.nextOffset != null ? [{ id: 'news-next', label: news.loading ? 'Loading more…' : 'Next results', icon: <ChevronDown size={15} />, keepOpen: true, onSelect: () => { if (!news.loading) void searchNews(text, news.nextCursor ? { offset: 0, cursor: news.nextCursor } : { offset: news.nextOffset || 0 }); } }] : []),
    ] } : { id: 'news', label: '', items: [] };
    return [local, newsGroup];
  };
  return <div className="intel-context-search" ref={rootRef} onKeyDown={event => { if (event.key === 'Escape' && !query) onClose(); }}>
    <UnifiedSearch
      host="intel-search"
      className="intel-unified-search"
      ariaLabel="Search investigation context"
      placeholder="Search this investigation, your Memory and the news"
      clearLabel="Clear context search"
      value={query}
      onChange={(next) => { invalidate(); setQuery(next); }}
      searchOn="submit"
      groups={groups}
      submitLabel={(text) => `Search Memory and indexed news for “${text}”`}
      onSubmit={(text) => void searchNews(text)}
      // A Memory record opens in place as an investigation citation, as the canonical catalog did.
      onOpenRecord={(hit) => onOpenCitation({ id: hit.object.id, provider: 'memory', remoteId: hit.object.id, title: hit.object.displayLabel, excerpt: String((hit.object as { description?: unknown }).description || '').slice(0, 2000) } as ResearchCitation)}
    />
  </div>;
}
