import {noJson} from '../../../shared/noJson';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import type {Article} from '../../../store/useNewsStore';
import {modelLabel} from '../../../shared/modelName';
import {normalizeName} from '../../../shared/questionCoverage';
import WaitButton from '../../../shared/ui/WaitButton';
import ReaderResearchControl from '../../article-reader/ui/ReaderResearchControl';
import type {ResearchSelection} from '../../ask-ai/runtime/researchSelection';
import {moveRecordsToTrash, restoreFromTrash} from '../../recycle-bin/ui/memoryTrashClient';
import {when} from '../../unified-memory/ui/review/reviewWords';
import {articlesToRead} from './coverageSides';
import type {FieldSource} from './CoverageField';
import PublisherMark from './PublisherMark';
import './storyFacts.css';

type Said = {text: string; citations: string[]};
export type StoryFactsData = {headline?: string; facts: Said[]; differences: Array<{about: string; versions: Said[]}>; articles: Array<{id: string; link: string; title: string; publisher: string}>; leftOut: number; model: string; createdAt: string};
type Kept = {facts: StoryFactsData; recordId?: string};

const call = async <T,>(path: string, body: unknown, signal?: AbortSignal): Promise<T> => {
  const response = await fetch(path, {method: 'POST', signal, credentials: 'same-origin', headers: {'Content-Type': 'application/json', Accept: 'application/json'}, body: JSON.stringify(body)}), value = await response.json().catch(noJson);
  if (!response.ok) throw Error(typeof value.error === 'string' ? value.error : `Request failed (${response.status}).`);
  return value;
};

/** A story's own headline and summary (owner, 23 Dec 2026), from what at least two publishers report. Opening a story only
 * reads a kept one (free); writing one is one model call when the person asks. It is kept in Memory, not in this window. */
export function useStoryFacts(id: string, title: string, sources: FieldSource[]) {
  const [state, setState] = useState<{id: string; kept: Kept | null; busy: boolean; error: string; removed: string[]}>({id, kept: null, busy: false, error: '', removed: []});
  const mine = state.id === id ? state : {id, kept: null, busy: false, error: '', removed: []}, now = useRef(id); now.current = id;
  // One report of each publisher; the sides take turns, so the summary does not stand on one of them.
  const body = () => ({storyTitle: title.slice(0, 400), articles: articlesToRead(sources, 40).map(({article, publisher}) => ({link: (article.link || article.url || article.id).slice(0, 2000), title: article.title.slice(0, 400), publisher: publisher.slice(0, 200), ...(article.pubDate ? {publishedAt: String(article.pubDate).slice(0, 40)} : {})}))});
  const set = (change: Partial<typeof state>) => { if (now.current === id) setState(current => ({...(current.id === id ? current : {id, kept: null, busy: false, error: '', removed: []}), ...change})); };
  const lookup = (signal?: AbortSignal) => call<{kept: Kept | null}>('/api/predictions/story-facts/lookup', body(), signal).then(({kept}) => { if (!signal?.aborted) set({kept: kept || null}); }, () => undefined);
  const alone = sources.length < 2;
  useEffect(() => { if (alone) return; const controller = new AbortController(); void lookup(controller.signal); return () => controller.abort(); }, [id, alone]); // eslint-disable-line react-hooks/exhaustive-deps
  return {...mine,
    write: (selection: ResearchSelection) => { set({busy: true, error: '', removed: []}); return call<{kept: Kept}>('/api/predictions/story-facts', {...body(), model: selection.model, effort: selection.effort || undefined}).then(({kept}) => { set({kept, busy: false}); return true; }, error => { set({busy: false, error: error instanceof Error ? error.message : 'The summary could not be written.'}); return false; }); },
    remove: () => { const record = mine.kept?.recordId; if (record) void moveRecordsToTrash([record]).then(done => set(done.moved.length ? {kept: null, error: '', removed: done.moved.map(item => item.sourceId)} : {error: 'The summary could not be moved to the Recycle Bin.'}), error => set({error: error instanceof Error ? error.message : 'The summary could not be removed.'})); },
    undo: () => { const ids = mine.removed; set({removed: []}); void restoreFromTrash({ids}).then(() => lookup(), error => set({error: error instanceof Error ? error.message : 'The summary could not be restored.'})); },
  };
}
export type OwnStory = ReturnType<typeof useStoryFacts>;

/** The reports behind a sentence, as the publishers' marks; a press opens the report. */
function Reports({ids, facts, sources, onOpen, named = false}: {ids: string[]; facts: StoryFactsData; sources: FieldSource[]; onOpen(article: Article): void; named?: boolean}) {
  const known = useMemo(() => { const map = new Map<string, Article>(); for (const source of sources) for (const article of source.records) for (const key of [article.title, article.link, article.url]) if (key && !map.has(key)) map.set(key, article); for (const source of sources) if (!map.has(normalizeName(source.publisher))) map.set(normalizeName(source.publisher), source.article); return map; }, [sources]);
  const found = ids.flatMap(id => { const report = facts.articles.find(item => item.id === id), article = report && (known.get(report.link) || known.get(report.title) || known.get(normalizeName(report.publisher))); return report ? [{report, article}] : []; });
  const most = named ? 6 : 4;
  return <span className="cv-reports-of">{found.slice(0, most).map(({report, article}) => article
    ? <button key={report.id} type="button" title={article.title} aria-label={`Read ${report.publisher}: ${article.title}`} onClick={() => onOpen(article)}><PublisherMark article={article} withName={named}/></button>
    : <span key={report.id} className="cv-report-name">{report.publisher}</span>)}{found.length > most && <span title={found.slice(most).map(item => item.report.publisher).join(', ')}>+{found.length - most}</span>}</span>;
}

/** The summary: each sentence is one fact, with the reports that state it beside it. */
export function FactSentences({facts, sources, onOpen}: {facts: StoryFactsData; sources: FieldSource[]; onOpen(article: Article): void}) {
  return <p className="cv-facts">{facts.facts.map(fact => <span key={fact.text}>{/[.!?]$/.test(fact.text) ? fact.text : fact.text + '.'} <Reports ids={fact.citations} facts={facts} sources={sources} onOpen={onOpen}/> </span>)}</p>;
}

/** Where the words above come from, and the one control that writes, renews or removes the story's own. */
export function StoryWriter({own, publisher, publishers}: {own: OwnStory; publisher: string; publishers: number}) {
  const [open, setOpen] = useState(false), [selection, setSelection] = useState<ResearchSelection | null>(null), facts = own.kept?.facts;
  useEffect(() => setOpen(false), [own.id]);
  const write = async () => { if (selection && await own.write(selection)) setOpen(false); };
  return <div className="cv-writer">
    <p className="cv-first">{facts ? `Only what at least two publishers report. Written by ${modelLabel(facts.model)}, ${when(facts.createdAt)}, from ${facts.articles.length} reports.` : publishers > 2 ? `Headline and summary from ${publisher}, the plainest wording of ${publishers} publishers.` : `Headline and summary from ${publisher}.`}
      {publishers > 1 && <> <button type="button" className="cv-link" aria-expanded={open} onClick={() => setOpen(value => !value)}>{facts ? 'Write again' : 'Write a neutral one'}</button></>}
      {facts && own.kept?.recordId && <> <button type="button" className="cv-link" onClick={own.remove}>Remove</button></>}</p>
    {own.removed.length > 0 && <p className="cv-first" role="status">The summary is in the Recycle Bin. <button type="button" className="cv-link" onClick={own.undo}>Undo</button></p>}
    {open && <div className="cv-write"><p>A fact stays only when at least two publishers report it. What they report differently is shown as such, without a verdict.</p>
      <div><ReaderResearchControl remember="Story summary" contextLabel="Story summary model" onSelection={setSelection} disabled={own.busy}/><WaitButton className="ge-btn ge-btn-primary" disabled={!selection || own.busy} onPress={write} waiting="Writing">Write</WaitButton><small>One model call</small></div></div>}
    {own.error && <p className="cv-write-error" role="alert">{own.error}</p>}
  </div>;
}

/** What the reports state differently: each version with the publishers that give it, side by side and without a verdict. */
export function StoryDifferences({facts, sources, onOpen}: {facts: StoryFactsData; sources: FieldSource[]; onOpen(article: Article): void}) {
  return <section className="cv-differ" aria-label="Reported differently"><h2>Reported differently</h2>
    <ul>{facts.differences.map(item => <li key={item.about}><h3>{item.about}</h3><ul>{item.versions.map(version => <li key={version.text}><p>{version.text}</p><Reports ids={version.citations} facts={facts} sources={sources} onOpen={onOpen} named/></li>)}</ul></li>)}</ul></section>;
}
