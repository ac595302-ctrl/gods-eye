import { noJson } from '../../../shared/noJson';
import { WindowCache } from '../../../platform/windowCache';
import { memoryRecordLabel } from '../../../shared/memoryRecordLabel';
import { useState, useEffect, useRef } from 'react';
import { CheckCircle2, FileText, Library, Network, RotateCw, Search } from 'lucide-react';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import { intelRuntimeClient } from '../../../application/clients/intelRuntimeClient';
import { useAppStore } from '../../../store/useAppStore';
import type { WorldMemoryObject } from '../../../types/worldMemory';
import type { UniversalHandoffDestination, UniversalHandoffRequest } from '../../../shared/universalHandoff';
import { buildUniversalHandoffLaunch, type ResolvedUniversalHandoff } from '../../../shared/universalHandoff';
import { planAppMemoryWrite } from '../../../platform/memory/adapter/appDataAdapter';
import { ingestWorldMemory } from '../../unified-memory/runtime/worldMemoryClient';
import type { CanonicalParentPin } from '../../../shared/canonicalParentPins';
import { findRetainedAppRecord } from '../../../platform/memory/adapter/appDataReceiver';
import { momentText } from '../runtime/readableDates';
import { whenToolsClose } from './investigate/session';
import { JoinedPicture } from './ToolPictures';

export type TransformationRecipeId =
  | 'incident-chronology-brief'
  | 'market-snapshot-comparison'
  | 'source-construct-staging';

interface TransformationRecipeSpec {
  id: TransformationRecipeId;
  title: string;
  subtitle: string;
  acceptedDescription: string;
  destination: UniversalHandoffDestination;
  /** What the search asks Unified Memory for, so every saved record that fits can be found, not only the newest. */
  read: { kinds?: WorldMemoryObject['kind'][]; apps?: string[] };
  filter?: (record: WorldMemoryObject) => boolean;
}

export const TRANSFORMATION_RECIPES: readonly TransformationRecipeSpec[] = [
  {
    id: 'incident-chronology-brief',
    title: 'Timeline brief',
    subtitle: 'What happened, in order. Opens in Report Studio.',
    acceptedDescription: 'Takes events, people, organizations, places, notes and articles.',
    destination: 'report-studio',
    read: { kinds: ['event', 'entity', 'evidence', 'location'] },
  },
  {
    id: 'market-snapshot-comparison',
    title: 'Market comparison',
    subtitle: 'Saved prices side by side. Opens in Report Studio.',
    acceptedDescription: 'Takes what you saved in Stock Desk and Analytics.',
    destination: 'report-studio',
    read: { apps: ['stock-desk', 'alco', 'analytics'] },
  },
  {
    id: 'source-construct-staging',
    title: 'Arrange in Neural Map',
    subtitle: 'Your sources and the links between them.',
    acceptedDescription: 'Takes any saved record that Ask AI may read.',
    destination: 'neural-map',
    read: {},
    filter: (r) => r.sensitivity !== 'restricted',
  },
];
const DESTINATION: Partial<Record<UniversalHandoffDestination, string>> = { 'report-studio': 'Report Studio', 'neural-map': 'Neural Map' };
const LIMIT = 20;
const PAGE = 50;

/** The first page of each recent search, so that coming back shows it at once while it is read again. */
const kept = new WindowCache<{ objects: WorldMemoryObject[]; hasMore: boolean }>('tool-records', 8, 2 ** 20, true);
whenToolsClose(() => kept.clear());

async function resolveTransformation(
  destination: UniversalHandoffDestination,
  records: UniversalHandoffRequest['records'],
): Promise<ResolvedUniversalHandoff> {
  const request: UniversalHandoffRequest = {
    version: 1,
    origin: 'tools',
    intent: destination === 'neural-map' ? 'refine' : 'send',
    destination,
    records,
  };
  const response = await fetch('/api/world-memory/handoff', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await response.json().catch(noJson);
  if (!response.ok) throw Error(body.error || 'These sources could not be prepared. Try again.');
  return body;
}

function reopenTransformation(destination: UniversalHandoffDestination, pins: CanonicalParentPin[]) {
  return resolveTransformation(destination, pins.map(pin => ({
    objectId: pin.objectId,
    expectedRevision: pin.revision,
    expectedSources: pin.sources,
  })));
}

/** The day on the person's own calendar, as the look-ups write it. */
const savedDay = (time: string | number) => momentText(new Date(time).getTime()).split(',')[0];
/** Public facts for a picture until the person has saved three records of their own. */
const EVENTS = [['20 Jul 1969', 'Moon landing'], ['9 Nov 1989', 'Berlin Wall opens'], ['4 Jul 2012', 'Higgs boson found']];
const SIDE_BY_SIDE = [['', 'Apple', 'Microsoft'], ['Symbol', 'AAPL', 'MSFT'], ['Listed', '12 Dec 1980', '13 Mar 1986']];
/** What each kind makes, drawn with the person's own newest records. */
function RecipePicture({ recipe, records }: { recipe: TransformationRecipeId; records: WorldMemoryObject[] }) {
  const names = (longest: number) => records.filter((record) => record.displayLabel.length <= longest);
  const three = names(26).slice(0, 3), around = names(16).slice(0, 5).map((record) => record.displayLabel);
  const dated = three.length === 3 ? three.map((record) => [savedDay(record.updatedAt), record.displayLabel]) : EVENTS;
  const [middle, ...joined] = around.length === 5 ? around : ['Article', 'Person', 'Place', 'Company', 'Event'];
  return <div className="tool-pic" aria-hidden="true">{recipe === 'incident-chronology-brief'
    ? <ol className="tool-pic-dated">{dated.map(([day, name]) => <li key={name}><b>{day}</b><span>{name}</span></li>)}</ol>
    : recipe === 'market-snapshot-comparison'
      ? <ul className="tool-pic-table">{SIDE_BY_SIDE.map(([label, left, right]) => <li key={label}><b>{label}</b><span>{left}</span><span>{right}</span></li>)}</ul>
      : <JoinedPicture middle={middle} around={joined} />}</div>;
}

export default function EvidenceTransformations() {
  const [recipeId, setRecipeId] = useState<TransformationRecipeId>('incident-chronology-brief');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<WorldMemoryObject[]>([]);
  const [read, setRead] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<{
    recordId: string;
    title: string;
    destination: UniversalHandoffDestination;
    parentPins: CanonicalParentPin[];
    parentCount: number;
    localOnly: boolean;
  } | null>(null);

  const openWindow = useAppStore((state) => state.openWindow);
  const activeRecipe = TRANSFORMATION_RECIPES.find((r) => r.id === recipeId) || TRANSFORMATION_RECIPES[0];
  const words = query.trim(), scope = `${recipeId}:${words.toLowerCase()}`;
  const [page, setPage] = useState<{ scope: string; objects: WorldMemoryObject[]; hasMore: boolean }>(() => ({ scope, ...(kept.get(scope) || { objects: [], hasMore: false }) }));
  const shown = page.scope === scope ? page : { scope, ...(kept.get(scope) || { objects: [], hasMore: false }) };

  // The pictures keep the records that were there first: they do not change while the person types or ticks.
  const [own, setOwn] = useState<WorldMemoryObject[]>(() => kept.get('incident-chronology-brief:')?.objects || []);
  const fetchPage = (offset: number, signal: AbortSignal) => intelRuntimeClient.listWorldMemoryObjects({
    query: words, collection: 'all', limit: PAGE, offset, includeRelations: false, includeTotal: false, policyProfile: 'operator-catalog', signal,
    ...(activeRecipe.read.kinds ? { kinds: activeRecipe.read.kinds } : {}),
    ...(activeRecipe.read.apps ? { provenance: { apps: activeRecipe.read.apps } } : {}),
  }).then((body) => ({ objects: activeRecipe.filter ? body.objects.filter(activeRecipe.filter) : body.objects, hasMore: body.hasMore }));

  useEffect(() => {
    const owner = new AbortController();
    setLoading(true); setLoadError('');
    const timer = setTimeout(() => {
      fetchPage(0, owner.signal).then((next) => {
        if (owner.signal.aborted) return;
        kept.set(scope, next);
        if (!words) setOwn((current) => (current.length ? current : next.objects));
        setPage({ scope, ...next }); setLoading(false);
      }).catch(() => {
        if (owner.signal.aborted) return;
        setLoadError('Unified Memory did not answer.'); setLoading(false);
      });
    }, words ? 180 : 0);
    return () => { clearTimeout(timer); owner.abort(); };
  }, [scope, read]);

  // "Show more" adds the next page to what is on screen; a new search or recipe drops an answer that comes late.
  const [offset, setOffset] = useState(PAGE), [adding, setAdding] = useState(false), [moreError, setMoreError] = useState('');
  useEffect(() => { setOffset(PAGE); setAdding(false); setMoreError(''); }, [scope, read]);
  const currentScope = useRef(scope); currentScope.current = scope;
  const showMore = () => {
    setAdding(true); setMoreError('');
    void fetchPage(offset, AbortSignal.timeout(20_000)).then((next) => {
      if (currentScope.current !== scope) return;
      setPage((current) => ({ scope, objects: [...current.objects, ...next.objects.filter((row) => !current.objects.some((item) => item.id === row.id))], hasMore: next.hasMore }));
      setOffset((value) => value + PAGE);
    }).catch(() => { if (currentScope.current === scope) setMoreError('Unified Memory did not answer. The records above are kept.'); }).finally(() => setAdding(false));
  };

  // What was chosen stays in sight, first, when the search no longer lists it.
  const rows = [...chosen.filter((item) => !shown.objects.some((row) => row.id === item.id)), ...shown.objects];
  // Nothing to search and nothing to prepare yet: only the next step stands under the cards.
  const bare = !words && !rows.length && !loading && !loadError, market = recipeId === 'market-snapshot-comparison';
  const toggle = (record: WorldMemoryObject) => setChosen((current) =>
    current.some((item) => item.id === record.id) ? current.filter((item) => item.id !== record.id) : current.length >= LIMIT ? current : [...current, record]);
  const openPrepared = (current: ResolvedUniversalHandoff) => {
    const launch = buildUniversalHandoffLaunch(current, { title: 'Tactical Tools · Transformations' });
    openWindow(launch.type, launch.title, launch.data, launch.size);
  };

  const runTransformation = async () => {
    if (!chosen.length || running) return;
    setRunning(true);
    setError('');
    setReceipt(null);
    try {
      const destination = activeRecipe.destination;
      const resolved = await resolveTransformation(destination,
        chosen.map(record => ({ objectId: record.id, expectedRevision: record.revision })));
      const parentPins = resolved.items.map(({ objectId, revision, sourceIds }) => ({
        objectId, revision, sources: sourceIds.map(({ sourceId, version }) => ({ sourceId, version })),
      }));
      const transformId = `transform-${recipeId}-${resolved.handoffId}`;
      const title = `${activeRecipe.title} · ${chosen.length} source${chosen.length === 1 ? '' : 's'}`;
      const plan = planAppMemoryWrite('tools', {
        id: transformId,
        type: 'evidence_bundle',
        scope: `tactical-transform:${transformId}`,
        timestamp: Date.now(),
        content: {
          title,
          summary: `${activeRecipe.title} prepared from ${chosen.length} chosen record${chosen.length === 1 ? '' : 's'} of Unified Memory.`,
          recipeId,
          handoffId: resolved.handoffId,
          destination,
          items: resolved.items.map(({ objectId, revision, textRevision, title: sourceTitle }) => ({
            objectId, revision, textRevision, title: sourceTitle,
          })),
        },
      }, { memory: {
        record: 'evidence_bundle',
        labels: ['Transformation', activeRecipe.title],
        parentRecordPins: parentPins,
        sensitivity: resolved.policyFloor.sensitivity,
        titleFields: ['content.title'],
      } });
      if (plan.mode !== 'retained') throw Error('Unified Memory did not take this. Try again.');
      const retained = await ingestWorldMemory(plan.packet);
      const foundRef = await findRetainedAppRecord(retained.source.id, AbortSignal.timeout(10_000));
      if (!foundRef) throw Error('Unified Memory did not confirm that this was saved. Try again.');
      window.dispatchEvent(new CustomEvent('world-memory:invalidated'));

      setReceipt({
        recordId: foundRef.recordId,
        title,
        destination,
        parentPins,
        parentCount: parentPins.length,
        localOnly: resolved.policyFloor.modelProcessing === 'local_only',
      });
      openPrepared(await reopenTransformation(destination, parentPins));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This could not be prepared. Try again.');
    } finally {
      setRunning(false);
    }
  };

  const openPreparedDestination = async () => {
    if (!receipt || running) return;
    setRunning(true);
    setError('');
    try {
      openPrepared(await reopenTransformation(receipt.destination, receipt.parentPins));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This could not be opened again. Try once more.');
    } finally {
      setRunning(false);
    }
  };
  const openReceiptInFiles = () => {
    if (!receipt?.recordId) return;
    openWindow('files', 'Unified Files', { objectId: receipt.recordId });
  };

  return (
    <section className="tools-make" aria-label="Transformations" data-testid="evidence-transformations">
      <h1>What do you want to make?</h1>

      <div className="tools-results" role="radiogroup" aria-label="What to make">
        {TRANSFORMATION_RECIPES.map((recipe) => (
          <button
            key={recipe.id}
            type="button"
            className="ge-card"
            title={recipe.acceptedDescription}
            role="radio"
            aria-checked={recipe.id === recipeId}
            onClick={() => {
              if (recipe.id === recipeId) return;
              setRecipeId(recipe.id);
              setChosen([]);
              setReceipt(null);
              setError('');
            }}
          >
            <RecipePicture recipe={recipe.id} records={own} />
            <span><strong>{recipe.title}</strong><small>{recipe.subtitle}</small></span>
          </button>
        ))}
      </div>

      {receipt && (
        <section aria-label="Transformation receipt" className="tools-make-done">
          <div>
            <strong><CheckCircle2 aria-hidden="true" />{receipt.title}</strong>
            <p>
              {receipt.parentCount} source{receipt.parentCount === 1 ? '' : 's'} checked. Saved to Unified Memory and opened in {DESTINATION[receipt.destination]}.
              {receipt.localOnly && ' One of the sources allows only models on this computer.'}
            </p>
          </div>
          <div className="tools-make-actions">
            <button type="button" className="ge-btn" disabled={running} onClick={openPreparedDestination}>
              {receipt.destination === 'neural-map' ? <Network /> : <FileText />}Open in {DESTINATION[receipt.destination]}
            </button>
            {receipt.recordId && <button type="button" className="ge-btn" onClick={openReceiptInFiles}><Library />Open saved record</button>}
          </div>
        </section>
      )}

      <section className={bare ? "tools-make-sources" : "tools-make-sources ge-card"} aria-label="Your sources">
        {!bare && <div className="tools-make-bar">
          <label className="ge-field"><Search size={15} aria-hidden="true" /><input type="search" aria-label="Search your saved records" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search your saved records" spellCheck={false} /></label>
          <span role="status">{chosen.length ? `${chosen.length} of ${LIMIT} chosen` : `Choose up to ${LIMIT}`}</span>
          {chosen.length > 0 && <button type="button" className="ge-btn" onClick={() => setChosen([])}>Clear</button>}
          <button type="button" disabled={running || !chosen.length} onClick={() => void runTransformation()} className="ge-btn ge-btn-primary">
            {activeRecipe.destination === 'neural-map' ? <Network /> : <FileText />}{running ? 'Preparing…' : activeRecipe.destination === 'report-studio' ? 'Prepare report' : 'Open in Neural Map'}
          </button>
        </div>}
        {error && <p role="alert" className="tools-make-error">{error}</p>}
        {loadError ? (
          <div className="tools-make-empty"><p role="alert">{loadError}</p><button type="button" className="ge-btn" onClick={() => setRead((value) => value + 1)}><RotateCw />Try again</button></div>
        ) : !rows.length ? (
          loading ? <LoadingSkeleton label="Reading your saved records" shape="rows" count={6} height={44} />
            : words ? <div className="tools-make-empty"><p>Nothing saved matches “{words}” here. Try another word.</p></div>
            : <div className="tools-make-empty"><p>{market ? 'Save a chart or a calculation in Stock Desk first. It then stands here to choose.' : 'Save an article or a note first. It then stands here to choose.'}</p>
              <button type="button" className="ge-btn ge-btn-primary" onClick={() => (market ? openWindow('alco', 'Stock Desk', {}) : openWindow('global-feed', 'Global Feed', {}))}>{market ? 'Open Stock Desk' : 'Open Global Feed'}</button></div>
        ) : (
          <ul>
            {rows.map((record) => {
              const checked = chosen.some((item) => item.id === record.id);
              return (
                <li key={record.id}>
                  <label data-checked={checked || undefined}>
                    <input type="checkbox" aria-label={`Include ${record.displayLabel}`} checked={checked} disabled={!checked && chosen.length >= LIMIT} onChange={() => toggle(record)} />
                    <span>
                      <strong>{record.displayLabel}</strong>
                      <small>
                        {memoryRecordLabel(record)} · {savedDay(record.updatedAt)}
                        {record.subtype === 'application_snapshot' && ' · A summary of activity. Choose the articles themselves for the full text.'}
                      </small>
                    </span>
                  </label>
                </li>
              );
            })}
            {shown.hasMore && page.scope === scope && <li><button type="button" className="ge-btn" disabled={adding} onClick={showMore}>{adding ? 'Reading…' : moreError ? 'Try again' : 'Show more'}</button>{moreError && <span role="alert"> {moreError}</span>}</li>}
          </ul>
        )}
      </section>
    </section>
  );
}
